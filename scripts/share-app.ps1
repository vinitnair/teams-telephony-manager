param(
    [Parameter(Mandatory = $true)][string]$AppId,
    [Parameter(Mandatory = $true)][string]$EnvId,
    [Parameter(Mandatory = $true)][string]$PrincipalObjectId,
    [string]$RoleName = "CanView"
)

$ErrorActionPreference = "Stop"
$token = az account get-access-token --resource "https://service.powerapps.com/" --query accessToken -o tsv
$h = @{ Authorization = "Bearer $token"; "Content-Type" = "application/json" }
$base = "https://api.powerapps.com/providers/Microsoft.PowerApps"

# Current permissions (admin scope, environment-aware)
$permUri = "$base/scopes/admin/environments/$EnvId/apps/$AppId/permissions?api-version=2021-02-01"
try {
    $perms = Invoke-RestMethod -Method Get -Headers $h -Uri $permUri
    Write-Host "Current permissions:"
    $perms.value | ForEach-Object { "  {0,-8} {1} ({2})" -f $_.properties.roleName, $_.properties.principal.displayName, $_.properties.principal.email }
} catch {
    Write-Host "Could not read current permissions: $($_.Exception.Message)"
}

# Share
$shareUri = "$base/scopes/admin/environments/$EnvId/apps/$AppId/modifyPermissions?api-version=2021-02-01"
$body = @{
    put = @(
        @{
            properties = @{
                roleName  = $RoleName
                principal = @{
                    id    = $PrincipalObjectId
                    type  = "User"
                    tenantId = $null
                }
                NotifyShareTargetOption = "DoNotNotify"
            }
        }
    )
} | ConvertTo-Json -Depth 6

Write-Host "`nSharing app $AppId with $PrincipalObjectId as $RoleName ..."
$resp = Invoke-RestMethod -Method Post -Headers $h -Uri $shareUri -Body $body
Write-Host "Share call completed."

# Verify
Start-Sleep -Seconds 2
$perms2 = Invoke-RestMethod -Method Get -Headers $h -Uri $permUri
Write-Host "`nPermissions after sharing:"
$perms2.value | ForEach-Object { "  {0,-8} {1} ({2})" -f $_.properties.roleName, $_.properties.principal.displayName, $_.properties.principal.email }
