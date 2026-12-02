<#
.SYNOPSIS
  Uploads Direct Routing extension numbers (+base;ext=NNN) to Microsoft Teams.
  Called only by the ProcessExtensionImport flow. Emits ONLY a JSON array with one object per base number.

.DESCRIPTION
  Safety rules, enforced here independently of the flow:
    * Only full international (E.164) base numbers with 1 to 8 digit extensions; at most 1,000 extensions per base
      number and 3,000 per job.
    * Numbers that Teams already lists are never uploaded again and are never changed: their assignment, type and
      tags are left exactly as they are.
    * Only the missing numbers are uploaded, in a single Direct Routing upload order for the whole job.
    * After the order finishes, Teams is asked again: a number counts as uploaded only when Teams lists it.
    * The base number itself is never uploaded. It is only the parent the extensions sit under.
    * A failed base number does not stop the remaining ones.

  Input (Extensions): entries separated by semicolons, each written base~ext,ext,..., for example
  +912012345678~2001,2002,0003;+912012345679~7001
  Extensions keep their leading zeros: "+912012345678;ext=0003" is a different number from "...;ext=3".
  (Plain text on purpose: Azure Automation turns text that looks like JSON into an object before the runbook runs.)

  Output: one object per base number (s and e both hold the base number), in the order they were supplied:
  requested, alreadyInTeams, uploaded, failed, status (AlreadyInTeams, Uploaded, PartiallyUploaded, Failed or
  JobFailed), orderid and errormsg.
#>

#Requires -Modules MicrosoftTeams

param(
    [Parameter(Mandatory = $true)]
    [string] $Extensions
)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"
$WarningPreference     = "SilentlyContinue"

$E164                 = '^\+[1-9]\d{6,14}$'
$MaxExtensionsPerBase = 1000
$MaxTotal             = 3000
$PageSize             = 1000
$PollSeconds          = 15
$MaxPollAttempts      = 240
$TerminalStatuses     = @('Success', 'Succeeded', 'PartialSuccess', 'Complete', 'Completed', 'Failure', 'Failed', 'Error', 'Rejected', 'Cancelled', 'Canceled', 'Expired')

$results = [System.Collections.Generic.List[object]]::new()

function New-BaseResult {
    param([string] $Base, [int] $Requested = 0)
    [PSCustomObject][ordered]@{
        s              = $Base
        e              = $Base
        requested      = $Requested
        alreadyInTeams = 0
        uploaded       = 0
        failed         = 0
        status         = 'Pending'
        orderid        = ''
        errormsg       = ''
    }
}

# Every number Teams lists that starts with a base number: the base itself, when it is a number, and its extensions.
function Get-TeamsNumbersStartingWith {
    param([string] $Prefix)
    $found = [System.Collections.Generic.HashSet[string]]::new()
    $skip = 0
    do {
        $page = @(Get-CsPhoneNumberAssignment -TelephoneNumberStartsWith $Prefix -Top $PageSize -Skip $skip -ErrorAction Stop |
            Where-Object { $_ -isnot [string] })
        foreach ($row in $page) { [void]$found.Add("$($row.TelephoneNumber)") }
        $skip += $PageSize
    } while ($page.Count -eq $PageSize)
    return , $found
}

function ConvertFrom-ExtensionText {
    param([string] $Text)
    foreach ($item in @($Text -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
        $parts = @($item -split '~')
        if ($parts.Count -ne 2) { throw "Entry '$item' must be written base~ext,ext,..." }
        [PSCustomObject]@{ b = $parts[0].Trim(); x = @($parts[1] -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
    }
}

try {

    $entries = @(ConvertFrom-ExtensionText -Text $Extensions)
    if (-not $entries.Count) { throw "No extension numbers were supplied." }

    # Checked before Teams is touched, so a bad request changes nothing.
    $total = 0
    foreach ($entry in $entries) {
        if ($entry.b -notmatch $E164)                 { throw "Not a valid E.164 base number: '$($entry.b)'." }
        if (-not $entry.x.Count)                      { throw "Base number '$($entry.b)' has no extensions." }
        if ($entry.x.Count -gt $MaxExtensionsPerBase) { throw "Base number '$($entry.b)' has $($entry.x.Count) extensions; the limit is $MaxExtensionsPerBase." }
        foreach ($x in $entry.x) { if ($x -notmatch '^\d{1,8}$') { throw "Extension '$x' of '$($entry.b)' must be 1 to 8 digits." } }
        $total += $entry.x.Count
    }
    if ($total -gt $MaxTotal) { throw "At most $MaxTotal extension numbers can be uploaded per job; received $total." }

    Import-Module MicrosoftTeams -ErrorAction Stop | Out-Null
    Connect-MicrosoftTeams -Identity | Out-Null

    # 1. what Teams already has: never uploaded again, never touched
    $pending = [System.Collections.Generic.List[object]]::new()
    foreach ($entry in $entries) {
        $result = New-BaseResult -Base $entry.b -Requested $entry.x.Count
        $results.Add($result)
        try {
            $present = Get-TeamsNumbersStartingWith -Prefix $entry.b
            $missing = @($entry.x | ForEach-Object { "$($entry.b);ext=$_" } | Where-Object { -not $present.Contains($_) })
            $result.alreadyInTeams = $entry.x.Count - $missing.Count
            if (-not $missing.Count) { $result.status = 'AlreadyInTeams' }
            else { $pending.Add([PSCustomObject]@{ Result = $result; Base = $entry.b; Missing = $missing }) }
        }
        catch {
            $result.status = 'Failed'
            $result.errormsg = $_.Exception.Message
        }
    }

    # 2. one Direct Routing upload order for everything that is missing
    if ($pending.Count) {
        $all = @($pending | ForEach-Object { $_.Missing })
        $csv = "TelephoneNumber`r`n" + ($all -join "`r`n") + "`r`n"
        $status = ''
        $orderId = ''
        $orderError = ''
        try {
            $orderId = New-CsOnlineDirectRoutingTelephoneNumberUploadOrder -FileContent ([Text.UTF8Encoding]::new($false).GetBytes($csv))
            for ($attempt = 0; $attempt -lt $MaxPollAttempts; $attempt++) {
                Start-Sleep -Seconds $PollSeconds
                $order = Get-CsOnlineTelephoneNumberOrder -OrderType DirectRoutingNumberCreation -OrderId $orderId -ErrorAction Stop |
                    Where-Object { $_ -isnot [string] } | Select-Object -Last 1
                $status = "$($order.Status)"
                if ($status -in $TerminalStatuses) { break }
            }
            if ($status -notin $TerminalStatuses) { $orderError = "Upload order $orderId did not finish in time (last status '$status')." }
        }
        catch { $orderError = $_.Exception.Message }

        # 3. trust only what Teams reports now
        foreach ($job in $pending) {
            $result = $job.Result
            $result.orderid = "$orderId"
            try {
                $after = Get-TeamsNumbersStartingWith -Prefix $job.Base
                $uploaded = @($job.Missing | Where-Object { $after.Contains($_) }).Count
                $result.uploaded = $uploaded
                $result.failed = $job.Missing.Count - $uploaded
                $result.status = if ($result.failed -eq 0) { 'Uploaded' } elseif ($uploaded -gt 0) { 'PartiallyUploaded' } else { 'Failed' }
                if ($result.failed -gt 0) {
                    $result.errormsg = if ($orderError) { $orderError } else { "$($result.failed) of $($job.Missing.Count) extension numbers are not listed by Teams after the upload order (order status '$status')." }
                }
            }
            catch {
                $result.status = 'Failed'
                $result.errormsg = $_.Exception.Message
            }
        }
    }

}
catch {
    $message = $_.Exception.Message
    $known = @($results | ForEach-Object { "$($_.s)" })
    $fallback = try { @(ConvertFrom-ExtensionText -Text $Extensions) } catch { @() }
    foreach ($entry in $fallback) {
        if ($known -notcontains "$($entry.b)") {
            $failed = New-BaseResult -Base "$($entry.b)"
            $failed.status = 'JobFailed'
            $failed.errormsg = $message
            $results.Add($failed)
        }
    }
    if (-not $results.Count) {
        $failed = New-BaseResult -Base ''
        $failed.status = 'JobFailed'
        $failed.errormsg = $message
        $results.Add($failed)
    }
}

Write-Output (ConvertTo-Json -InputObject @($results) -Compress -Depth 4)
