param(
    [Parameter(Mandatory = $true)][string]$Org,
    [string]$RoleName = "Telephony Team User",
    [Parameter(Mandatory = $true)][string]$UserMatch,
    [switch]$Apply
)

$ErrorActionPreference = "Stop"
$token = az account get-access-token --resource $Org --query accessToken -o tsv
$h = @{ Authorization = "Bearer $token"; "OData-Version" = "4.0"; Accept = "application/json"; "Content-Type" = "application/json" }
$api = "$Org/api/data/v9.2"

# 1. Find the user
$flt = "contains(fullname,'$UserMatch') or contains(internalemailaddress,'$UserMatch')"
$u = Invoke-RestMethod -Method Get -Headers $h -Uri "$api/systemusers?`$select=systemuserid,fullname,internalemailaddress&`$filter=$flt"
if ($u.value.Count -eq 0) { throw "No user matched '$UserMatch'." }
if ($u.value.Count -gt 1) {
    Write-Host "Multiple users matched:"; $u.value | Select-Object fullname, internalemailaddress, systemuserid | Format-Table -AutoSize
    throw "Refine -UserMatch to a single user."
}
$user = $u.value[0]
Write-Host "User: $($user.fullname) <$($user.internalemailaddress)>  id=$($user.systemuserid)"

# 2. Role to assign
$r = Invoke-RestMethod -Method Get -Headers $h -Uri "$api/roles?`$select=roleid,name&`$filter=name eq '$RoleName'"
if ($r.value.Count -eq 0) { throw "Role '$RoleName' not found." }
$role = $r.value[0]
Write-Host "Target role: $($role.name)  id=$($role.roleid)"

# 3. Current roles
$cur = Invoke-RestMethod -Method Get -Headers $h -Uri "$api/systemusers($($user.systemuserid))/systemuserroles_association?`$select=roleid,name"
Write-Host "`nCurrent roles ($($cur.value.Count)):"
$cur.value | Select-Object name, roleid | Format-Table -AutoSize

if (-not $Apply) {
    Write-Host "`n[DRY RUN] Would REMOVE all roles above except '$RoleName', then ensure '$RoleName' is assigned."
    Write-Host "Re-run with -Apply to make changes."
    return
}

# 4. Remove all roles except the target
foreach ($cr in $cur.value) {
    if ($cr.roleid -eq $role.roleid) { continue }
    Write-Host "Removing role: $($cr.name)"
    Invoke-RestMethod -Method Delete -Headers $h -Uri "$api/systemusers($($user.systemuserid))/systemuserroles_association/`$ref?`$id=$api/roles($($cr.roleid))"
}

# 5. Ensure target role assigned
$already = $cur.value | Where-Object { $_.roleid -eq $role.roleid }
if ($already) {
    Write-Host "Target role already assigned."
} else {
    Write-Host "Assigning role: $($role.name)"
    $body = @{ "@odata.id" = "$api/roles($($role.roleid))" } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Headers $h -Uri "$api/systemusers($($user.systemuserid))/systemuserroles_association/`$ref" -Body $body
}

# 6. Verify
$after = Invoke-RestMethod -Method Get -Headers $h -Uri "$api/systemusers($($user.systemuserid))/systemuserroles_association?`$select=roleid,name"
Write-Host "`nFinal roles ($($after.value.Count)):"
$after.value | Select-Object name, roleid | Format-Table -AutoSize
