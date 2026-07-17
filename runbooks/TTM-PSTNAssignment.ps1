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

$LicenseSkuIds = @(
    '18a4bd3f-0b5b-4887-b04f-61dd0ee15f5e',
    'e43b5b99-8dfb-405f-9987-dc307f34bcbd'
)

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
    $graphUri = "https://graph.microsoft.com/v1.0/users/$UserId`?`$select=id,mail,usageLocation,assignedLicenses"
    $user = Invoke-RestMethod -Method GET -Uri $graphUri -Headers $headers -ErrorAction Stop
    $ObjectId = $user.id
    Write-Log "Resolved user ObjectId: $ObjectId"

    # UsageLocation is often required for license assignment in many tenants
    if (-not $user.usageLocation) {
        Write-Log "WARNING: usageLocation is empty. License assignment may fail depending on tenant policy."
    }

    Write-Log "Assigning licenses if missing..."
    $assignedSkuIds = @($user.assignedLicenses | ForEach-Object { $_.skuId })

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
    if ($OnlineVoiceRoutingPolicy) {
        Write-Log "Granting OnlineVoiceRoutingPolicy: $OnlineVoiceRoutingPolicy"
        Grant-CsOnlineVoiceRoutingPolicy -Identity $UserId -PolicyName $OnlineVoiceRoutingPolicy -ErrorAction Stop
    }
    if ($TenantDialPlan) {
        Write-Log "Granting TenantDialPlan: $TenantDialPlan"
        Grant-CsTenantDialPlan -Identity $UserId -PolicyName $TenantDialPlan -ErrorAction Stop
    }
    if ($TeamsCallingPolicy) {
        Write-Log "Granting TeamsCallingPolicy: $TeamsCallingPolicy"
        Grant-CsTeamsCallingPolicy -Identity $UserId -PolicyName $TeamsCallingPolicy -ErrorAction Stop
    }

    # --- Phone assignment with retries (provisioning can lag) ---
    Write-Log "Assigning phone number: $PhoneNumber ($PhoneNumberType)"
    $maxAttempts = 3           # retry the phone assignment at most 3 times
    $sleepSeconds = 60

    $assigned = $false
    for ($attempt=1; $attempt -le $maxAttempts; $attempt++) {
        try {
            Write-Log "Attempt $($attempt) / $($maxAttempts): Set-CsPhoneNumberAssignment"
            Set-CsPhoneNumberAssignment -Identity $UserId -PhoneNumber $PhoneNumber -PhoneNumberType $PhoneNumberType -ErrorAction Stop | Out-Null
            Write-Log "Phone assignment succeeded."
            $assigned = $true
            break
        }
        catch {
            $msg = Get-ExceptionText $_
            Write-Log "Phone assignment failed (attempt $attempt).`n$msg"

            # Helpful probe: does Teams see the user yet?
            try {
                $cu = Get-CsOnlineUser -Identity $UserId -ErrorAction Stop
                Write-Log "Teams user found. UsageLocation=$($cu.UsageLocation) EnterpriseVoiceEnabled=$($cu.EnterpriseVoiceEnabled)"
            } catch {
                Write-Log "Get-CsOnlineUser probe failed: $($_.Exception.Message)"
            }

            if ($attempt -lt $maxAttempts) {
                Write-Log "Waiting $sleepSeconds seconds before retry..."
                Start-Sleep -Seconds $sleepSeconds
            }
        }
    }

    $results += [PSCustomObject]@{
        assignmenttype="Phone Number"
        assignmentidentity=$PhoneNumber
        assignmentstatus=$assigned
        assignmenterrormsg= if ($assigned) { "" } else { "Failed after $maxAttempts attempts. Check logs above for the most recent error details." }
    }
}
catch {
    $msg = Get-ExceptionText $_
    Write-Log "FATAL ERROR`n$msg"
    $results += [PSCustomObject]@{
        assignmenttype="Provisioning"
        assignmentidentity=$UserId
        assignmentstatus=$false
        assignmenterrormsg=$msg
    }
}
finally {
    Write-Log "Run complete. Summary JSON:"
    Write-Output ($results | ConvertTo-Json -Compress -Depth 6)
}
