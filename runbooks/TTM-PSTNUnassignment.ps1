<#
.SYNOPSIS
  Unassign Teams Phone license, PSTN number, and Teams policies.
  Uses Managed Identity + Graph REST + MicrosoftTeams.
  Emits ONLY a JSON array with status + error per action.
#>

#Requires -Modules MicrosoftTeams

param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$')]
    [string] $UserId,

    # The number being removed. The runbook refuses to touch anything unless this user holds exactly this number.
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\+[1-9]\d{6,14}(;ext=\d{1,8})?$')]
    [string] $PhoneNumber
)

$ErrorActionPreference = "Stop"
# Same setting as TTM-PSTNAssignment: SKU part numbers the solution manages (default MCOEV). Empty = remove no licence.
$TeamsPhoneSkuParts = @('MCOEV')
try {
    $configured = Get-AutomationVariable -Name 'TTM-TeamsPhoneLicenseSkus' -ErrorAction Stop
    if ($null -ne $configured) {
        $TeamsPhoneSkuParts = @(([string]$configured).Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    }
} catch { }

function Get-GraphError {
    param($Exception)

    try {
        $response = $Exception.Response
        if ($response) {
            $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
            return $reader.ReadToEnd()
        }
    }
    catch {}

    return $Exception.Message
}

$results = @()
$who = $UserId

try {

################################################
# CONNECT TO MICROSOFT TEAMS
################################################

Import-Module MicrosoftTeams -ErrorAction Stop | Out-Null
Connect-MicrosoftTeams -Identity | Out-Null

################################################
# GET GRAPH TOKEN (MANAGED IDENTITY VIA REST)
# Az.Accounts is intentionally NOT imported: it conflicts
# with MicrosoftTeams assemblies in reused Automation
# sandboxes ("Assembly with same name is already loaded").
################################################

$tokenResponse = Invoke-RestMethod `
    -Method GET `
    -Uri "$($env:IDENTITY_ENDPOINT)?resource=https://graph.microsoft.com&api-version=2019-08-01" `
    -Headers @{ "X-IDENTITY-HEADER" = $env:IDENTITY_HEADER }

$token = $tokenResponse.access_token

$headers = @{
    Authorization  = "Bearer $token"
    "Content-Type" = "application/json"
}

# Messages name the person, never the bare object id.
try {
    $person = Invoke-RestMethod -Method GET -Headers $headers `
        -Uri "https://graph.microsoft.com/v1.0/users/$UserId`?`$select=displayName,mail,userPrincipalName"
    $personMail = if ($person.mail) { $person.mail } else { $person.userPrincipalName }
    $who = if ($person.displayName) { "$($person.displayName) ($personMail)" } else { "$personMail" }
} catch { }

################################################
# CHECK THE USER REALLY HOLDS THIS NUMBER
################################################

$current = Get-CsPhoneNumberAssignment -TelephoneNumber $PhoneNumber -ErrorAction Stop
$digits = $PhoneNumber.TrimStart('+')
# Exactly one row for exactly this number, held by exactly this user.
$rows = @($current | Where-Object { "$($_.TelephoneNumber)".TrimStart('+') -eq $digits })
$holder = if ($rows.Count -eq 1) { [string]$rows[0].AssignedPstnTargetId } else { '' }
if (-not $holder -or $holder.ToLower() -ne $UserId.ToLower()) {
    throw "Refused: $PhoneNumber is not assigned to $who in Teams. Nothing was changed."
}

################################################
# REMOVE PHONE NUMBER
################################################

try {

    Remove-CsPhoneNumberAssignment `
        -Identity $UserId `
        -PhoneNumber $PhoneNumber `
        -PhoneNumberType DirectRouting | Out-Null

    $results += [PSCustomObject]@{
        assignmenttype     = "Phone Number Removal"
        assignmentidentity = $PhoneNumber
        assignmentstatus   = $true
        assignmenterrormsg = ""
    }

}
catch {

    $results += [PSCustomObject]@{
        assignmenttype     = "Phone Number Removal"
        assignmentidentity = $PhoneNumber
        assignmentstatus   = $false
        assignmenterrormsg = $_.Exception.Message
    }
    # Do not strip the user's policies and licence while the number is still assigned.
    throw "Phone number removal failed: $($_.Exception.Message)"

}

################################################
# REMOVE ONLINE VOICE ROUTING POLICY
################################################

try {

    Grant-CsOnlineVoiceRoutingPolicy `
        -Identity $UserId `
        -PolicyName $null | Out-Null

    $results += [PSCustomObject]@{
        assignmenttype     = "Online Voice Routing Policy Removal"
        assignmentidentity = ""
        assignmentstatus   = $true
        assignmenterrormsg = ""
    }

}
catch {

    $results += [PSCustomObject]@{
        assignmenttype     = "Online Voice Routing Policy Removal"
        assignmentidentity = ""
        assignmentstatus   = $false
        assignmenterrormsg = $_.Exception.Message
    }

}

################################################
# REMOVE TENANT DIAL PLAN
################################################

try {

    Grant-CsTenantDialPlan `
        -Identity $UserId `
        -PolicyName $null | Out-Null

    $results += [PSCustomObject]@{
        assignmenttype     = "Tenant Dial Plan Removal"
        assignmentidentity = ""
        assignmentstatus   = $true
        assignmenterrormsg = ""
    }

}
catch {

    $results += [PSCustomObject]@{
        assignmenttype     = "Tenant Dial Plan Removal"
        assignmentidentity = ""
        assignmentstatus   = $false
        assignmenterrormsg = $_.Exception.Message
    }

}

################################################
# REMOVE TEAMS CALLING POLICY
################################################

try {

    Grant-CsTeamsCallingPolicy `
        -Identity $UserId `
        -PolicyName $null | Out-Null

    $results += [PSCustomObject]@{
        assignmenttype     = "Teams Calling Policy Removal"
        assignmentidentity = ""
        assignmentstatus   = $true
        assignmenterrormsg = ""
    }

}
catch {

    $results += [PSCustomObject]@{
        assignmenttype     = "Teams Calling Policy Removal"
        assignmentidentity = ""
        assignmentstatus   = $false
        assignmenterrormsg = $_.Exception.Message
    }

}

################################################
# REMOVE TEAMS PHONE LICENSE
################################################

$licenseStatus = $false
$licenseErr = ""

try {

    # Get user license details
    $licenseDetails = Invoke-RestMethod `
        -Method GET `
        -Uri "https://graph.microsoft.com/v1.0/users/$UserId/licenseDetails" `
        -Headers $headers

    $targetLicenses = @($licenseDetails.value | Where-Object {
        $TeamsPhoneSkuParts -contains $_.skuPartNumber
    })

    if ($targetLicenses.Count -eq 0) {

        $licenseStatus = $true

    }
    else {

        $body = @{
            addLicenses    = @()
            removeLicenses = @($targetLicenses | ForEach-Object { $_.skuId })
        } | ConvertTo-Json -Depth 5

        Invoke-RestMethod `
            -Method POST `
            -Uri "https://graph.microsoft.com/v1.0/users/$UserId/assignLicense" `
            -Headers $headers `
            -Body $body | Out-Null

        $licenseStatus = $true
    }

}
catch {

    $licenseErr = Get-GraphError $_.Exception

}

$results += [PSCustomObject]@{
    assignmenttype     = "Teams Phone License Removal"
    assignmentidentity = ($TeamsPhoneSkuParts -join ',')
    assignmentstatus   = $licenseStatus
    assignmenterrormsg = $licenseErr
}

}
catch {

    $fatalMsg = Get-GraphError $_.Exception
    if (-not $fatalMsg) { $fatalMsg = $_.Exception.Message }

    $results += [PSCustomObject]@{
        assignmenttype     = "Provisioning"
        assignmentidentity = $who
        assignmentstatus   = $false
        assignmenterrormsg = "Unassignment failed before completion: $fatalMsg"
    }

}
finally {

Write-Output (ConvertTo-Json -InputObject @($results) -Compress)

}