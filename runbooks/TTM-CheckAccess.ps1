<#
.SYNOPSIS
  Read-only access check for Teams Telephony Manager. Tells you what this Automation account's managed identity can really do.
  Changes nothing that matters: the licence test sends an EMPTY licence change (no licence is added or removed), and the
  SharePoint test writes and deletes one small file called _ttm-access-check.txt.
  Emits ONLY a JSON array of { check, ok, detail }.
#>

#Requires -Modules MicrosoftTeams

param(
    # Any user's object id: used for the empty licence change (nothing is changed).
    [Parameter()][string] $TestUserId,
    # The SharePoint site and library the export runbooks write to.
    [Parameter()][string] $SharePointSiteUrl,
    [Parameter()][string] $SharePointLibrary
)

$ErrorActionPreference = 'Stop'
$results = @()
function Add-Check([string]$Check, [bool]$Ok, [string]$Detail) {
    $script:results += [PSCustomObject]@{ check = $Check; ok = $Ok; detail = $Detail }
}
function Get-Why($err) {
    $m = $err.Exception.Message
    try { if ($err.ErrorDetails.Message) { $m = $err.ErrorDetails.Message } } catch { }
    if ($m.Length -gt 300) { $m = $m.Substring(0, 300) }
    return $m
}

try {
    # ---- Teams
    try {
        Import-Module MicrosoftTeams -ErrorAction Stop | Out-Null
        Connect-MicrosoftTeams -Identity -ErrorAction Stop | Out-Null
        Add-Check 'Teams sign-in' $true 'Signed in to Microsoft Teams as the managed identity'
        $null = Get-CsPhoneNumberAssignment -TelephoneNumber '+10000000000' -ErrorAction Stop
        Add-Check 'Teams number lookup' $true 'Can read phone number assignments'
    } catch { Add-Check 'Teams' $false (Get-Why $_) }

    # ---- Graph token
    $headers = $null
    try {
        $tr = Invoke-RestMethod -Method GET -Uri "$($env:IDENTITY_ENDPOINT)?resource=https://graph.microsoft.com&api-version=2019-08-01" -Headers @{ 'X-IDENTITY-HEADER' = $env:IDENTITY_HEADER } -ErrorAction Stop
        $headers = @{ Authorization = "Bearer $($tr.access_token)"; 'Content-Type' = 'application/json' }
        Add-Check 'Graph sign-in' $true 'Got a Microsoft Graph token'
    } catch { Add-Check 'Graph sign-in' $false (Get-Why $_) }

    if ($headers) {
        try {
            $u = Invoke-RestMethod -Method GET -Uri 'https://graph.microsoft.com/v1.0/users?$top=1&$select=id' -Headers $headers -ErrorAction Stop
            Add-Check 'Read users' $true 'Can read users'
        } catch { Add-Check 'Read users' $false (Get-Why $_) }
        try {
            $s = Invoke-RestMethod -Method GET -Uri 'https://graph.microsoft.com/v1.0/subscribedSkus?$select=skuId' -Headers $headers -ErrorAction Stop
            Add-Check 'Look up licence SKUs' $true "Can read the tenant's licence SKUs ($(@($s.value).Count) found)"
        } catch { Add-Check 'Look up licence SKUs' $false (Get-Why $_) }
        if ($TestUserId) {
            try {
                $body = @{ addLicenses = @(); removeLicenses = @() } | ConvertTo-Json -Compress
                Invoke-RestMethod -Method POST -Uri "https://graph.microsoft.com/v1.0/users/$TestUserId/assignLicense" -Headers $headers -Body $body -ErrorAction Stop | Out-Null
                Add-Check 'Add / remove licences' $true 'Licence changes are allowed (an empty change was accepted; nothing was changed)'
            } catch {
                $why = Get-Why $_
                # Graph checks permission first and rejects an empty change afterwards (400), so this 400 proves the call is allowed. A missing right is a 403.
                if ($why -match 'No license changes provided') { Add-Check 'Add / remove licences' $true 'Licence changes are allowed (Graph accepted the call and only rejected it for being empty; nothing was changed)' }
                else { Add-Check 'Add / remove licences' $false $why }
            }
        } else { Add-Check 'Add / remove licences' $false 'Not tested: no TestUserId given' }

        if ($SharePointSiteUrl) {
            try {
                $uri = [uri]$SharePointSiteUrl
                $site = Invoke-RestMethod -Method GET -Uri "https://graph.microsoft.com/v1.0/sites/$($uri.Host):$($uri.AbsolutePath.TrimEnd('/'))?`$select=id" -Headers $headers -ErrorAction Stop
                $drives = Invoke-RestMethod -Method GET -Uri "https://graph.microsoft.com/v1.0/sites/$($site.id)/drives?`$select=id,name" -Headers $headers -ErrorAction Stop
                $lib = @($drives.value) | Where-Object { -not $SharePointLibrary -or $_.name -eq $SharePointLibrary } | Select-Object -First 1
                if (-not $lib) { throw "Library '$SharePointLibrary' not found on the site." }
                $put = "https://graph.microsoft.com/v1.0/drives/$($lib.id)/root:/_ttm-access-check.txt:/content"
                Invoke-RestMethod -Method PUT -Uri $put -Headers @{ Authorization = $headers.Authorization; 'Content-Type' = 'text/plain' } -Body 'Teams Telephony Manager access check. Safe to delete.' -ErrorAction Stop | Out-Null
                Invoke-RestMethod -Method DELETE -Uri "https://graph.microsoft.com/v1.0/drives/$($lib.id)/root:/_ttm-access-check.txt" -Headers $headers -ErrorAction Stop | Out-Null
                Add-Check 'Write export files (SharePoint)' $true "Can write to the '$($lib.name)' library (test file written and removed)"
            } catch { Add-Check 'Write export files (SharePoint)' $false (Get-Why $_) }
        } else { Add-Check 'Write export files (SharePoint)' $false 'Not tested: no SharePointSiteUrl given' }
    }
}
catch { Add-Check 'Unexpected error' $false (Get-Why $_) }
finally { Write-Output (ConvertTo-Json -InputObject @($results) -Compress -Depth 4) }
