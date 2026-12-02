#Requires -Modules MicrosoftTeams

param(
    [Parameter(Mandatory = $true)][string] $UserId,
    [Parameter(Mandatory = $true)][string] $PhoneNumber,
    # This solution is scoped to Direct Routing numbers only.
    [Parameter()][ValidateSet("DirectRouting")][string] $PhoneNumberType = "DirectRouting",
    [Parameter()][string] $OnlineVoiceRoutingPolicy,
    [Parameter()][string] $TenantDialPlan,
    [Parameter()][string] $TeamsCallingPolicy
)

# --- Preferences: allow visibility in Azure Automation output ---
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'Continue' 
$InformationPreference = 'Continue'
$WarningPreference     = 'Continue'
$VerbosePreference     = 'Continue'

# Teams Phone licence handling. Which licence adds Phone System is a tenant decision, so it is configurable:
#   Automation variable 'TTM-TeamsPhoneLicenseSkus' = comma-separated SKU part numbers (default: MCOEV, "Microsoft Teams Phone Standard").
#   Set it to an empty string if licences are assigned another way (for example by group-based licensing); no licence is then touched.
# A user who already has Phone System enabled through any licence (for example Microsoft 365 E5) is left as is.
$PhoneSystemServicePlanId = '4828c8ec-dc2e-4779-b502-87ac9ce28ab7'
$LicenseSkuParts = @('MCOEV')
try {
    $configured = Get-AutomationVariable -Name 'TTM-TeamsPhoneLicenseSkus' -ErrorAction Stop
    if ($null -ne $configured) {
        $LicenseSkuParts = @(([string]$configured).Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    }
} catch { }

function Write-Log {
    param([string]$Message)
    $ts = (Get-Date).ToString("s")
    Write-Verbose "[$ts] $Message"
}

function Get-ExceptionText {
    param([Parameter(Mandatory=$true)]$err)

    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add("Message: $($err.Exception.Message)")
    if ($err.Exception.InnerException) {
        $lines.Add("Inner: $($err.Exception.InnerException.Message)")
    }

    # Best effort dump (useful for Teams cmdlets too)
    try { $lines.Add("Full: " + ($err | Format-List * -Force | Out-String)) } catch {}

    # Graph/REST detailed body (works for Invoke-RestMethod web exceptions)
    try {
        if ($err.Exception.Response -and $err.Exception.Response.GetResponseStream()) {
            $reader = New-Object System.IO.StreamReader($err.Exception.Response.GetResponseStream())
            $body = $reader.ReadToEnd()
            if ($body) { $lines.Add("HTTP Body: $body") }
        }
    } catch {}

    return ($lines -join "`n")
}

$results = @()
$ObjectId = $null

try {
    Write-Log "Importing modules..."
    Import-Module MicrosoftTeams -ErrorAction Stop | Out-Null

    Write-Log "Connecting Microsoft Teams using Managed Identity..."
    Connect-MicrosoftTeams -Identity -ErrorAction Stop | Out-Null

    Write-Log "Getting Graph token via Managed Identity (REST)..."
    # Az.Accounts is intentionally NOT imported: it conflicts with
    # MicrosoftTeams assemblies in reused Automation sandboxes
    # ("Assembly with same name is already loaded").
    $tokenResponse = Invoke-RestMethod -Method GET `
        -Uri "$($env:IDENTITY_ENDPOINT)?resource=https://graph.microsoft.com&api-version=2019-08-01" `
        -Headers @{ "X-IDENTITY-HEADER" = $env:IDENTITY_HEADER } -ErrorAction Stop
    $token = $tokenResponse.access_token
    $headers = @{ Authorization="Bearer $token"; "Content-Type"="application/json" }

    Write-Log "Resolving user in Graph: $UserId"
    $graphUri = "https://graph.microsoft.com/v1.0/users/$UserId`?`$select=id,mail,userPrincipalName,usageLocation,assignedLicenses,assignedPlans"
    $user = Invoke-RestMethod -Method GET -Uri $graphUri -Headers $headers -ErrorAction Stop
    $ObjectId = $user.id
    Write-Log "Resolved user ObjectId: $ObjectId"

    # UsageLocation is often required for license assignment in many tenants
    if (-not $user.usageLocation) {
        Write-Log "WARNING: usageLocation is empty. License assignment may fail depending on tenant policy."
    }

    Write-Log "Checking the Teams Phone licence..."
    $assignedSkuIds = @($user.assignedLicenses | ForEach-Object { $_.skuId })
    $hasPhoneSystem = [bool](@($user.assignedPlans) | Where-Object { $_.servicePlanId -eq $PhoneSystemServicePlanId -and $_.capabilityStatus -eq 'Enabled' })

    $LicenseSkuIds = @()
    if ($hasPhoneSystem) {
        Write-Log "Phone System is already enabled for this user; no licence change needed."
    }
    elseif ($LicenseSkuParts.Count -eq 0) {
        Write-Log "No licence is configured (TTM-TeamsPhoneLicenseSkus is empty); the licence step is skipped."
    }
    else {
        $skuMap = @{}
        $skus = Invoke-RestMethod -Method GET -Uri 'https://graph.microsoft.com/v1.0/subscribedSkus?$select=skuId,skuPartNumber,prepaidUnits,consumedUnits' -Headers $headers -ErrorAction Stop
        foreach ($s in $skus.value) { $skuMap[$s.skuPartNumber] = $s }
        foreach ($part in $LicenseSkuParts) {
            if ($skuMap.ContainsKey($part)) { $LicenseSkuIds += $skuMap[$part].skuId }
            else {
                $results += [PSCustomObject]@{
                    assignmenttype="License"; assignmentidentity=$part; assignmentstatus=$false
                    assignmenterrormsg="The licence '$part' does not exist in this tenant. Check the Automation variable TTM-TeamsPhoneLicenseSkus."
                }
            }
        }
    }

    foreach ($skuId in $LicenseSkuIds) {
        try {
            if ($assignedSkuIds -notcontains $skuId) {
                Write-Log "Assigning SKU: $skuId"
                $body = @{
                    addLicenses    = @(@{ skuId = $skuId })
                    removeLicenses = @()
                } | ConvertTo-Json -Depth 6

                Invoke-RestMethod -Method POST `
                    -Uri "https://graph.microsoft.com/v1.0/users/$ObjectId/assignLicense" `
                    -Headers $headers -Body $body -ErrorAction Stop | Out-Null

                Write-Log "SKU assigned: $skuId (waiting 30s)"
                Start-Sleep -Seconds 30
            }
            else {
                Write-Log "SKU already present: $skuId"
            }

            $results += [PSCustomObject]@{
                assignmenttype="License"; assignmentidentity=$skuId; assignmentstatus=$true; assignmenterrormsg=""
            }
        }
        catch {
            $msg = Get-ExceptionText $_
            Write-Log "ERROR assigning SKU $skuId`n$msg"

            $results += [PSCustomObject]@{
                assignmenttype="License"; assignmentidentity=$skuId; assignmentstatus=$false; assignmenterrormsg=$msg
            }
        }
    }

    # --- Optional policy assignments (if you pass them) ---
    # These are often required in Direct Routing scenarios; leave if you don't need them.
    # Refuse before changing anything if another user already holds the number (two requests for one number can race).
    $assigned = $false
    $lastError = ""
    $numberTaken = $false

    # A failed licence step stops everything after it: without the licence the user cannot hold the number,
    # and a number or policy granted anyway would leave Teams and the app disagreeing about the user.
    $licenseFailed = @($results | Where-Object { $_.assignmenttype -eq 'License' -and -not $_.assignmentstatus }).Count -gt 0
    if ($licenseFailed) {
        $numberTaken = $true
        $lastError = "The Teams Phone licence could not be assigned, so the number and policies were not assigned. Nothing else was changed for this user."
        Write-Log $lastError
        foreach ($policy in @(
            @('Online Voice Routing Policy', $OnlineVoiceRoutingPolicy),
            @('Tenant Dial Plan', $TenantDialPlan),
            @('Teams Calling Policy', $TeamsCallingPolicy))) {
            if ($policy[1]) {
                $results += [PSCustomObject]@{
                    assignmenttype="$($policy[0])"; assignmentidentity="$($policy[1])"; assignmentstatus=$false
                    assignmenterrormsg="Not applied because the Teams Phone licence could not be assigned."
                }
            }
        }
    }

    try {
        if (-not $numberTaken) {
        $current = @(Get-CsPhoneNumberAssignment -TelephoneNumber $PhoneNumber -ErrorAction Stop |
            Where-Object { $_ -isnot [string] -and "$($_.TelephoneNumber)" -eq $PhoneNumber }) | Select-Object -First 1
        if ($current -and $current.AssignedPstnTargetId -and "$($current.AssignedPstnTargetId)" -ne $ObjectId) {
            $numberTaken = $true
            $lastError = "The number $PhoneNumber is already assigned to another user in Teams. Nothing was changed for this user."
            Write-Log $lastError
        }
        }
    } catch { Write-Log "Number pre-check skipped: $($_.Exception.Message)" }

    # A Teams user holds one number: assigning a second silently replaces the first and leaves the app out of step.
    if (-not $numberTaken) {
        try {
            $other = @(Get-CsPhoneNumberAssignment -AssignedPstnTargetId $ObjectId -ErrorAction Stop |
                Where-Object { $_ -isnot [string] -and $_.TelephoneNumber -and "$($_.TelephoneNumber)" -ne $PhoneNumber }) | Select-Object -First 1
            if ($other) {
                $numberTaken = $true
                $lastError = "This user already holds $($other.TelephoneNumber). Unassign that number first; a Teams user can hold only one. Nothing was changed."
                Write-Log $lastError
            }
        } catch { Write-Log "Held-number pre-check skipped: $($_.Exception.Message)" }
    }

    # Remember the policies the user has now, so a failed assignment can put them back.
    $granted = [ordered]@{}
    $before = $null
    if (-not $numberTaken -and ($OnlineVoiceRoutingPolicy -or $TenantDialPlan -or $TeamsCallingPolicy)) {
        try { $before = Get-CsOnlineUser -Identity $UserId -ErrorAction Stop } catch { Write-Log "Could not read the current policies: $($_.Exception.Message)" }
    }
    function Get-PolicyName($v) { if ($null -eq $v -or "$v" -eq '') { return $null }; return ("$v" -replace '^Tag:', '') }
    function Restore-Policies {
        if (-not $before) { $granted.Clear(); return }
        foreach ($k in @($granted.Keys)) {
            try {
                $old = $granted[$k]
                switch ($k) {
                    'voice'   { Grant-CsOnlineVoiceRoutingPolicy -Identity $UserId -PolicyName $old -ErrorAction Stop }
                    'dialplan'{ Grant-CsTenantDialPlan -Identity $UserId -PolicyName $old -ErrorAction Stop }
                    'calling' { Grant-CsTeamsCallingPolicy -Identity $UserId -PolicyName $old -ErrorAction Stop }
                }
                Write-Log "Restored the previous $k policy."
            } catch { Write-Log "WARNING: could not restore the previous $k policy: $($_.Exception.Message)" }
        }
        $granted.Clear()
    }

    if (-not $numberTaken) {
        try {
            if ($OnlineVoiceRoutingPolicy) {
                Write-Log "Granting OnlineVoiceRoutingPolicy: $OnlineVoiceRoutingPolicy"
                $granted['voice'] = Get-PolicyName $before.OnlineVoiceRoutingPolicy
                Grant-CsOnlineVoiceRoutingPolicy -Identity $UserId -PolicyName $OnlineVoiceRoutingPolicy -ErrorAction Stop
            }
            if ($TenantDialPlan) {
                Write-Log "Granting TenantDialPlan: $TenantDialPlan"
                $granted['dialplan'] = Get-PolicyName $before.TenantDialPlan
                Grant-CsTenantDialPlan -Identity $UserId -PolicyName $TenantDialPlan -ErrorAction Stop
            }
            if ($TeamsCallingPolicy) {
                Write-Log "Granting TeamsCallingPolicy: $TeamsCallingPolicy"
                $granted['calling'] = Get-PolicyName $before.TeamsCallingPolicy
                Grant-CsTeamsCallingPolicy -Identity $UserId -PolicyName $TeamsCallingPolicy -ErrorAction Stop
            }
        } catch {
            Restore-Policies
            throw
        }
    }

    # --- Phone assignment with retries (provisioning can lag) ---
    Write-Log "Assigning phone number: $PhoneNumber ($PhoneNumberType)"
    $maxAttempts = 5           # a newly licensed user can take several minutes to appear in Teams
    $sleepSeconds = 60

    for ($attempt=1; $attempt -le $maxAttempts -and -not $numberTaken; $attempt++) {
        try {
            Write-Log "Attempt $($attempt) / $($maxAttempts): Set-CsPhoneNumberAssignment"
            Set-CsPhoneNumberAssignment -Identity $UserId -PhoneNumber $PhoneNumber -PhoneNumberType $PhoneNumberType -ErrorAction Stop | Out-Null
            Write-Log "Phone assignment succeeded."
            $assigned = $true
            break
        }
        catch {
            $msg = Get-ExceptionText $_
            $lastError = if ($msg.Length -gt 1500) { $msg.Substring(0, 1500) } else { $msg }
            Write-Log "Phone assignment failed (attempt $attempt).`n$msg"

            # Helpful probe: does Teams see the user yet?
            try {
                $cu = Get-CsOnlineUser -Identity $UserId -ErrorAction Stop
                Write-Log "Teams user found. UsageLocation=$($cu.UsageLocation) EnterpriseVoiceEnabled=$($cu.EnterpriseVoiceEnabled)"
            } catch {
                Write-Log "Get-CsOnlineUser probe failed: $($_.Exception.Message)"
            }

            if ($msg -match 'IneligibleUser|does not support assigning numbers online') {
                $lastError = "This user cannot hold a phone number in Teams (no Teams licence or not a Teams user). Assign a Microsoft Teams licence first. Detail: $lastError"
                Write-Log "Permanent error; not retrying."
                break
            }

            if ($attempt -lt $maxAttempts) {
                Write-Log "Waiting $sleepSeconds seconds before retry..."
                Start-Sleep -Seconds $sleepSeconds
            }
        }
    }

    if (-not $assigned) { Restore-Policies }

    $results += [PSCustomObject]@{
        assignmenttype="Phone Number"
        assignmentidentity=$PhoneNumber
        assignmentstatus=$assigned
        assignmenterrormsg= if ($assigned) { "" } else { "Failed. Last error: $lastError" }
    }
}
catch {
    $msg = Get-ExceptionText $_
    Write-Log "FATAL ERROR`n$msg"
    $results += [PSCustomObject]@{
        assignmenttype="Provisioning"
        assignmentidentity= if ($user -and $user.userPrincipalName) { "$($user.userPrincipalName)" } else { $UserId }
        assignmentstatus=$false
        assignmenterrormsg=$msg
    }
}
finally {
    Write-Log "Run complete. Summary JSON:"
    Write-Output (ConvertTo-Json -InputObject @($results) -Compress -Depth 6)
}
