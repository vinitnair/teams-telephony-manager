<#
.SYNOPSIS
  Unassign Teams Phone license, PSTN number, and Teams policies.
  Uses Managed Identity + Graph REST + MicrosoftTeams.
  Emits ONLY a JSON array with status + error per action.
#>

#Requires -Modules MicrosoftTeams

param(
    [Parameter(Mandatory = $true)]
    [string] $UserId
)

$ErrorActionPreference = "Stop"
$TeamsPhoneSkuPart = "MCOEV"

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

################################################
# REMOVE PHONE NUMBER
################################################

try {

    Remove-CsPhoneNumberAssignment `
        -Identity $UserId `
        -RemoveAll | Out-Null

    $results += [PSCustomObject]@{
        assignmenttype     = "Phone Number Removal"
        assignmentidentity = ""
        assignmentstatus   = $true
        assignmenterrormsg = ""
    }

}
catch {

    $results += [PSCustomObject]@{
        assignmenttype     = "Phone Number Removal"
        assignmentidentity = ""
        assignmentstatus   = $false
        assignmenterrormsg = $_.Exception.Message
    }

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

    $targetLicense = $licenseDetails.value | Where-Object {
        $_.skuPartNumber -eq $TeamsPhoneSkuPart
    }

    if (-not $targetLicense) {

        $licenseStatus = $true

    }
    else {

        $skuId = $targetLicense.skuId

        $body = @{
            addLicenses    = @()
            removeLicenses = @($skuId)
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
    assignmentidentity = $TeamsPhoneSkuPart
    assignmentstatus   = $licenseStatus
    assignmenterrormsg = $licenseErr
}

}
catch {

    $fatalMsg = Get-GraphError $_.Exception
    if (-not $fatalMsg) { $fatalMsg = $_.Exception.Message }

    $results += [PSCustomObject]@{
        assignmenttype     = "Provisioning"
        assignmentidentity = $UserId
        assignmentstatus   = $false
        assignmenterrormsg = "Unassignment failed before completion: $fatalMsg"
    }

}
finally {

Write-Output ($results | ConvertTo-Json -Compress)

}