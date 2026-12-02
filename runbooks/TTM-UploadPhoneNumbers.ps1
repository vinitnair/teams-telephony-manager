<#
.SYNOPSIS
  Uploads ranges of Direct Routing telephone numbers to Microsoft Teams, with a range tag on each number.
  Called only by the ProcessRangeImport flow. Emits ONLY a JSON array with one object per requested range.

.DESCRIPTION
  Safety rules, enforced here independently of the flow:
    * Only full international (E.164) numbers; a range holds at most 10,000 numbers and a job at most 30,000.
    * Numbers that Teams already lists are never uploaded again and are never changed: their assignment,
      type and tags are left exactly as they are.
    * Only the missing numbers are uploaded, in one Direct Routing upload order per range.
    * After the order finishes, Teams is asked again: a number counts as uploaded only when Teams lists it.
    * A failed range does not stop the remaining ranges.

  Input (Ranges): ranges separated by semicolons, each written first~last~tag, for example
  +61272270600~+61272270699~#0600 - #0699;+61272271000~+61272271009~#1000 - #1009
  (Plain text on purpose: Azure Automation turns text that looks like JSON into an object before the runbook runs.)
#>

#Requires -Modules MicrosoftTeams

param(
    [Parameter(Mandatory = $true)]
    [string] $Ranges
)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"
$WarningPreference     = "SilentlyContinue"

$E164             = '^\+[1-9]\d{6,14}$'
$TagPattern       = '^#\d{4} - #\d{4}$'
$MaxRanges        = 30
$MaxRangeSize     = 10000
$MaxTotal         = 30000
$PageSize         = 1000
$PollSeconds      = 15
$MaxPollAttempts  = 240
$TerminalStatuses = @('Success', 'Succeeded', 'PartialSuccess', 'Complete', 'Completed', 'Failure', 'Failed', 'Error', 'Rejected', 'Cancelled', 'Canceled', 'Expired')

$results = [System.Collections.Generic.List[object]]::new()

function New-RangeResult {
    param([string] $Start, [string] $End, [int] $Requested = 0)
    [PSCustomObject][ordered]@{
        s              = $Start
        e              = $End
        requested      = $Requested
        alreadyInTeams = 0
        uploaded       = 0
        failed         = 0
        status         = 'Pending'
        orderid        = ''
        errormsg       = ''
    }
}

# Numbers Teams lists strictly between two bounds, paged.
function Get-TeamsNumbersBetween {
    param([int64] $First, [int64] $Last)
    $found = [System.Collections.Generic.HashSet[string]]::new()
    $skip = 0
    do {
        $page = @(Get-CsPhoneNumberAssignment `
                -TelephoneNumberGreaterThan ('+' + ($First - 1)) `
                -TelephoneNumberLessThan ('+' + ($Last + 1)) `
                -Top $PageSize -Skip $skip -ErrorAction Stop |
            Where-Object { $_ -isnot [string] })
        foreach ($row in $page) { [void]$found.Add("$($row.TelephoneNumber)") }
        $skip += $PageSize
    } while ($page.Count -eq $PageSize)
    return , $found
}

function ConvertFrom-RangeText {
    param([string] $Text)
    foreach ($item in @($Text -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
        $parts = @($item -split '~')
        if ($parts.Count -ne 3) { throw "Range '$item' must be written first~last~tag." }
        [PSCustomObject]@{ s = $parts[0].Trim(); e = $parts[1].Trim(); t = $parts[2].Trim() }
    }
}

try {

    $rangeList = @(ConvertFrom-RangeText -Text $Ranges)
    if (-not $rangeList.Count)         { throw "No ranges were supplied." }
    if ($rangeList.Count -gt $MaxRanges) { throw "At most $MaxRanges ranges can be uploaded per job; received $($rangeList.Count)." }

    # Checked before Teams is touched, so a bad request changes nothing.
    $total = 0
    foreach ($range in $rangeList) {
        $s = "$($range.s)"; $e = "$($range.e)"; $t = "$($range.t)"
        if ($s -notmatch $E164 -or $e -notmatch $E164) { throw "Not valid E.164 numbers: '$s' - '$e'." }
        if ($s.Length -ne $e.Length)                   { throw "Range '$s' - '$e' mixes number lengths." }
        if ($t -notmatch $TagPattern)                  { throw "Range tag '$t' must look like '#0600 - #0699'." }
        $size = [int64]$e.TrimStart('+') - [int64]$s.TrimStart('+') + 1
        if ($size -lt 1)                               { throw "Range '$s' - '$e' ends before it starts." }
        if ($size -gt $MaxRangeSize)                   { throw "Range '$s' - '$e' holds $size numbers; the limit is $MaxRangeSize." }
        $total += $size
    }
    if ($total -gt $MaxTotal) { throw "At most $MaxTotal numbers can be uploaded per job; received $total." }

    Import-Module MicrosoftTeams -ErrorAction Stop | Out-Null
    Connect-MicrosoftTeams -Identity | Out-Null

    foreach ($range in $rangeList) {
        $start = "$($range.s)"; $end = "$($range.e)"; $tag = "$($range.t)"
        $first = [int64]$start.TrimStart('+'); $last = [int64]$end.TrimStart('+')
        $result = New-RangeResult -Start $start -End $end -Requested ([int]($last - $first + 1))
        $results.Add($result)

        try {
            # 1. what Teams already has: never uploaded again, never touched
            $present = Get-TeamsNumbersBetween -First $first -Last $last
            $missing = [System.Collections.Generic.List[string]]::new()
            for ($n = $first; $n -le $last; $n++) {
                $number = "+$n"
                if (-not $present.Contains($number)) { $missing.Add($number) }
            }
            $result.alreadyInTeams = $result.requested - $missing.Count

            if (-not $missing.Count) {
                $result.status = 'AlreadyInTeams'
                continue
            }

            # 2. one Direct Routing upload order for the missing numbers, each carrying its range tag
            $csv = "TelephoneNumber,Tags`r`n" + (($missing | ForEach-Object { "$_,$tag" }) -join "`r`n") + "`r`n"
            $bytes = [Text.UTF8Encoding]::new($false).GetBytes($csv)
            $orderId = New-CsOnlineDirectRoutingTelephoneNumberUploadOrder -FileContent $bytes
            $result.orderid = "$orderId"

            $status = ""
            for ($attempt = 0; $attempt -lt $MaxPollAttempts; $attempt++) {
                Start-Sleep -Seconds $PollSeconds
                $order = Get-CsOnlineTelephoneNumberOrder -OrderType DirectRoutingNumberCreation -OrderId $orderId -ErrorAction Stop |
                    Where-Object { $_ -isnot [string] } | Select-Object -Last 1
                $status = "$($order.Status)"
                if ($status -in $TerminalStatuses) { break }
            }
            if ($status -notin $TerminalStatuses) { $result.errormsg = "Upload order $orderId did not finish in time (last status '$status')." }

            # 3. trust only what Teams reports now
            $after = Get-TeamsNumbersBetween -First $first -Last $last
            $uploaded = @($missing | Where-Object { $after.Contains($_) }).Count
            $result.uploaded = $uploaded
            $result.failed = $missing.Count - $uploaded
            $result.status = if ($result.failed -eq 0) { 'Uploaded' } elseif ($uploaded -gt 0) { 'PartiallyUploaded' } else { 'Failed' }
            if ($result.failed -gt 0 -and -not $result.errormsg) {
                $result.errormsg = "$($result.failed) of $($missing.Count) numbers are not listed by Teams after the upload order (order status '$status')."
            }
        }
        catch {
            $result.status = 'Failed'
            $result.errormsg = $_.Exception.Message
        }
    }

}
catch {
    $message = $_.Exception.Message
    $known = @($results | ForEach-Object { "$($_.s)|$($_.e)" })
    $fallback = try { @(ConvertFrom-RangeText -Text $Ranges) } catch { @() }
    foreach ($range in $fallback) {
        if ($known -notcontains "$($range.s)|$($range.e)") {
            $failed = New-RangeResult -Start "$($range.s)" -End "$($range.e)"
            $failed.status = 'JobFailed'
            $failed.errormsg = $message
            $results.Add($failed)
        }
    }
    if (-not $results.Count) {
        $failed = New-RangeResult -Start '' -End ''
        $failed.status = 'JobFailed'
        $failed.errormsg = $message
        $results.Add($failed)
    }
}

Write-Output (ConvertTo-Json -InputObject @($results) -Compress -Depth 4)