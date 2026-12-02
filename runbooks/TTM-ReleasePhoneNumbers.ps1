<#
.SYNOPSIS
  Releases unassigned Direct Routing telephone numbers from Microsoft Teams (offboarding).
  Called only by the ProcessInventoryOffboarding flow, after the approver has approved a fixed number set.
  Emits ONLY a JSON array with one object per requested number.

.DESCRIPTION
  Safety rules, enforced here independently of the flow:
    * A number is released only if Teams shows it as a Direct Routing number that is Unassigned.
    * Assigned numbers, and numbers of any other type, are refused and left untouched.
    * A number that is already absent from Teams is reported as released (AlreadyAbsent) so that the
      flow can finish cleaning up its own records.
    * Every number is looked up again after the release order finishes; a number is only reported
      as released when Teams no longer lists it.
#>

#Requires -Modules MicrosoftTeams

param(
    [Parameter(Mandatory = $true)]
    [string] $TelephoneNumbers
)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"
$WarningPreference     = "SilentlyContinue"

$E164               = '^\+[1-9]\d{6,14}(;ext=\d{1,8})?$'
$MaxNumbers         = 500
$PollSeconds        = 15
$MaxPollAttempts    = 240
$TerminalStatuses   = @('Success', 'Succeeded', 'PartialSuccess', 'Complete', 'Completed', 'Failure', 'Failed', 'Error', 'Rejected', 'Cancelled', 'Canceled', 'Expired')

$results = [ordered]@{}

function Set-NumberResult {
    param([string] $Number, [bool] $Released, [string] $Outcome, [string] $ErrorMessage = "", [string] $OrderId = "")
    $results[$Number] = [PSCustomObject]@{
        telephonenumber = $Number
        released        = $Released
        outcome         = $Outcome
        errormsg        = $ErrorMessage
        orderid         = $OrderId
    }
}

function Get-TeamsNumber {
    param([string] $Number)
    $found = @(Get-CsPhoneNumberAssignment -TelephoneNumber $Number -ErrorAction Stop |
        Where-Object { $_ -isnot [string] -and "$($_.TelephoneNumber)" -eq $Number })
    if ($found.Count) { return $found[0] }
    return $null
}

try {

    $numbers = @($TelephoneNumbers -split '[,\s]+' |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ } |
        Select-Object -Unique)

    if (-not $numbers.Count)            { throw "No telephone numbers were supplied." }
    if ($numbers.Count -gt $MaxNumbers) { throw "At most $MaxNumbers numbers can be released per job; received $($numbers.Count)." }
    $invalid = @($numbers | Where-Object { $_ -notmatch $E164 })
    if ($invalid.Count) { throw "Not valid E.164 numbers: $($invalid[0..([Math]::Min(4, $invalid.Count - 1))] -join ', ')" }

    Import-Module MicrosoftTeams -ErrorAction Stop | Out-Null
    Connect-MicrosoftTeams -Identity | Out-Null

    # ---------------------------------------------------------------- 1. what Teams has right now
    $candidates = [System.Collections.Generic.List[string]]::new()
    foreach ($number in $numbers) {
        try {
            $current = Get-TeamsNumber -Number $number
        }
        catch {
            Set-NumberResult $number $false 'LookupFailed' $_.Exception.Message
            continue
        }

        if (-not $current) {
            Set-NumberResult $number $true 'AlreadyAbsent'
        }
        elseif ("$($current.NumberType)" -ne 'DirectRouting') {
            Set-NumberResult $number $false 'Refused' "Number type is '$($current.NumberType)', not DirectRouting."
        }
        elseif ("$($current.PstnAssignmentStatus)" -ne 'Unassigned') {
            Set-NumberResult $number $false 'Refused' "Number is assigned (status '$($current.PstnAssignmentStatus)'); unassign it first."
        }
        else {
            $candidates.Add($number)
        }
    }

    # ---------------------------------------------------------------- 2. release the eligible numbers
    $orderId = ""
    $orderError = ""
    if ($candidates.Count) {
        try {
            $order = New-CsOnlineTelephoneNumberReleaseOrder -TelephoneNumber ($candidates -join ',')
            $orderId = if ($order.Id) { "$($order.Id)" } else { "$order" }

            $status = ""
            for ($attempt = 0; $attempt -lt $MaxPollAttempts; $attempt++) {
                Start-Sleep -Seconds $PollSeconds
                $state = Get-CsOnlineTelephoneNumberOrder -OrderType Release -OrderId $orderId |
                    Where-Object { $_ -isnot [string] } | Select-Object -Last 1
                $status = "$($state.Status)"
                if ($status -in $TerminalStatuses) { break }
            }
            if ($status -notin $TerminalStatuses) { $orderError = "Release order $orderId did not finish in time (last status '$status')." }
            elseif ($status -notin @('Success', 'Succeeded', 'Complete', 'Completed')) { $orderError = "Release order $orderId ended with status '$status'." }
        }
        catch {
            $orderError = $_.Exception.Message
        }

        # ------------------------------------------------------------ 3. trust only what Teams reports now
        foreach ($number in $candidates) {
            try {
                if (Get-TeamsNumber -Number $number) {
                    $message = if ($orderError) { $orderError } else { "Teams still lists the number after the release order." }
                    Set-NumberResult $number $false 'StillPresent' $message $orderId
                }
                else {
                    Set-NumberResult $number $true 'Released' "" $orderId
                }
            }
            catch {
                Set-NumberResult $number $false 'VerificationFailed' $_.Exception.Message $orderId
            }
        }
    }

}
catch {
    foreach ($number in @($TelephoneNumbers -split '[,\s]+' | Where-Object { $_ } | Select-Object -Unique)) {
        if (-not $results.Contains($number)) {
            Set-NumberResult $number $false 'JobFailed' $_.Exception.Message
        }
    }
}

Write-Output (ConvertTo-Json -InputObject @($results.Values) -Compress)