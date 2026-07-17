#requires -Version 5.1
<#
  Creates (or updates) the "Telephony Team User" Dataverse security role for the
  Teams Telephony Manager solution, and grants the least-privilege table
  permissions a telephony-team member needs to assign / unassign numbers and
  policies through the code app.

  This role is for the TELEPHONY TEAM only. The solution owner (admin) owns the
  solution and its components and supplies the connection references used by the
  flows, so no separate admin role is created here.

  What the role grants (Organization-level depth):
    vn_telephonyauditassignments Create, Read, Append            (the request/history table the app submits assign/unassign requests to + binds the user)
    vn_recordlock                Create, Read, Delete            (cross-user concurrency lock - acquired/released by the APP, not the flow)
    vn_phonenumbers              Read                            (display only - the flow updates assignment + status)
    vn_telephonylocations        Read                            (reference data)
    vn_telephonycountrycodes     Read                            (reference data)
    vn_voiceroutingpolicies      Read                            (reference data)
    vn_tenantdialplans           Read                            (reference data)
    vn_teamscallingpolicies      Read                            (reference data)
    aaduser                      Read, AppendTo                  (resolve + bind the assigned user on the audit record)

  Code-app runtime / SharePoint connector framework privileges (required for the
  app to run and for the inventory document library):
    SharePointData               Create, Read, Write
    SharePointDocument           Read
    PluginAssembly               Read
    PluginType                   Read
    SdkMessage                   Read
    SdkMessageProcessingStep     Read
    SdkMessageProcessingStepImage Read

  Decision basis (verified against the code app + flow orchestration):
    - The app's Assign / Edit / Unassign handlers only: acquire a vn_recordlock,
      CREATE a vn_telephonyauditassignments row (binding vn_AssignedTo to a
      user), then release the lock. The backend cloud flow reads that pending
      row and writes vn_phonenumbers + applies Teams policies.
    - Audit rows are immutable history (a reassignment is a NEW row), and the
      app never updates or deletes them -> Create + Read + Append only
      (no Write, no Delete, no AppendTo).
    - The app never writes vn_phonenumbers -> Read only.
    - vn_recordlock Create/Read/Delete is REQUIRED, or lock acquisition fails
      closed and every number looks locked.
    - Append on the audit table + AppendTo on aaduser is what allows setting the
      vn_AssignedTo lookup to a user when the request row is created.
    - This role grants table access only. Users still need to be able to sign in
      to the environment (e.g. a baseline "Basic User"/login role) and have the
      app shared with them, and the relevant connections available. Those are
      handled separately from this role.

  Usage:
    pwsh ./scripts/dv-security-role.ps1 -Step info     # show solution / target BU / existing role
    pwsh ./scripts/dv-security-role.ps1 -Step create   # create role (if missing) + grant privileges (idempotent)
    pwsh ./scripts/dv-security-role.ps1 -Step prune    # remove any privileges NOT in the matrix (least-privilege)
    pwsh ./scripts/dv-security-role.ps1 -Step status   # list the privileges currently on the role
    pwsh ./scripts/dv-security-role.ps1 -Step publish  # publish all customizations

  Reuse in another environment:
    Override -Org and -SolutionUniqueName, or set DATAVERSE_ORG_URL /
    DATAVERSE_SOLUTION_NAME. Re-running -Step create is safe (privileges are
    upserted, depth is refreshed); follow with -Step prune to drop any extras.
#>
param(
  [ValidateSet('info', 'create', 'prune', 'status', 'publish')]
  [string]$Step = 'info',

  [string]$Org = $(if ($env:DATAVERSE_ORG_URL) { $env:DATAVERSE_ORG_URL } else { 'https://<your-org>.crm<region>.dynamics.com' }),

  [string]$SolutionUniqueName = $(if ($env:DATAVERSE_SOLUTION_NAME) { $env:DATAVERSE_SOLUTION_NAME } else { 'TeamsTelephonyManagerSolution' }),

  [string]$RoleName = 'Telephony Team User'
)

$ErrorActionPreference = 'Stop'

# Privilege matrix: logical table name -> the access rights to grant (depth Global).
$PrivilegeMatrix = @(
  @{ table = 'vn_telephonyauditassignments'; actions = @('Create', 'Read', 'Append') },
  @{ table = 'vn_recordlock';                actions = @('Create', 'Read', 'Delete') },
  @{ table = 'vn_phonenumbers';              actions = @('Read') },
  @{ table = 'vn_telephonylocations';        actions = @('Read') },
  @{ table = 'vn_telephonycountrycodes';     actions = @('Read') },
  @{ table = 'vn_voiceroutingpolicies';      actions = @('Read') },
  @{ table = 'vn_tenantdialplans';           actions = @('Read') },
  @{ table = 'vn_teamscallingpolicies';      actions = @('Read') },
  @{ table = 'aaduser';                      actions = @('Read', 'AppendTo') },

  # Code-app runtime / SharePoint connector framework privileges. These are not
  # custom solution tables; they are required for the code app to run and for the
  # SharePoint inventory document library.
  @{ table = 'SharePointData';                actions = @('Create', 'Read', 'Write') },
  @{ table = 'SharePointDocument';            actions = @('Read') },
  @{ table = 'PluginAssembly';                actions = @('Read') },
  @{ table = 'PluginType';                    actions = @('Read') },
  @{ table = 'SdkMessage';                    actions = @('Read') },
  @{ table = 'SdkMessageProcessingStep';      actions = @('Read') },
  @{ table = 'SdkMessageProcessingStepImage'; actions = @('Read') }
)

function Get-Headers {
  $token = (az account get-access-token --resource $Org --query accessToken -o tsv)
  if (-not $token) { throw 'Could not acquire an access token via az.' }
  return @{
    Authorization      = "Bearer $token"
    'OData-Version'    = '4.0'
    'OData-MaxVersion' = '4.0'
    Accept             = 'application/json'
    'Content-Type'     = 'application/json; charset=utf-8'
  }
}

function Get-RootBusinessUnitId($headers) {
  $uri = "$Org/api/data/v9.2/businessunits?`$select=businessunitid&`$filter=parentbusinessunitid eq null"
  $res = Invoke-RestMethod -Method Get -Headers $headers -Uri $uri
  if (-not $res.value) { throw 'Root business unit not found.' }
  return $res.value[0].businessunitid
}

function Get-RoleId($headers) {
  $name = $RoleName.Replace("'", "''")
  $uri = "$Org/api/data/v9.2/roles?`$select=roleid,name&`$filter=name eq '$name'"
  $res = Invoke-RestMethod -Method Get -Headers $headers -Uri $uri
  if ($res.value -and $res.value.Count -gt 0) { return $res.value[0].roleid }
  return $null
}

function New-Role($headers) {
  $buId = Get-RootBusinessUnitId $headers
  $createHeaders = $headers.Clone()
  $createHeaders['MSCRM.SolutionUniqueName'] = $SolutionUniqueName
  $createHeaders['Prefer'] = 'return=representation'
  $body = @{
    name                      = $RoleName
    'businessunitid@odata.bind' = "/businessunits($buId)"
  } | ConvertTo-Json
  $res = Invoke-RestMethod -Method Post -Headers $createHeaders -Uri "$Org/api/data/v9.2/roles" -Body $body
  Write-Host "Created role '$RoleName' ($($res.roleid))."
  return $res.roleid
}

function Get-PrivilegeId($headers, [string]$privName) {
  $uri = "$Org/api/data/v9.2/privileges?`$select=privilegeid,name&`$filter=name eq '$privName'"
  $res = Invoke-RestMethod -Method Get -Headers $headers -Uri $uri
  if ($res.value -and $res.value.Count -gt 0) { return $res.value[0].privilegeid }
  return $null
}

function Add-RolePrivileges($headers, [string]$roleId) {
  $privileges = @()
  foreach ($entry in $PrivilegeMatrix) {
    foreach ($action in $entry.actions) {
      $privName = "prv$action$($entry.table)"
      $privId = Get-PrivilegeId $headers $privName
      if (-not $privId) {
        Write-Warning "Privilege not found, skipping: $privName"
        continue
      }
      $privileges += @{ Depth = 'Global'; PrivilegeId = $privId }
      Write-Host "  + $privName (Global)"
    }
  }
  if ($privileges.Count -eq 0) { throw 'No privileges resolved; nothing to grant.' }
  $body = @{ Privileges = $privileges } | ConvertTo-Json -Depth 5
  Invoke-RestMethod -Method Post -Headers $headers `
    -Uri "$Org/api/data/v9.2/roles($roleId)/Microsoft.Dynamics.CRM.AddPrivilegesRole" -Body $body | Out-Null
  Write-Host "Granted $($privileges.Count) privileges to '$RoleName'."
}

function Get-ExpectedPrivilegeNames {
  # Returns a plain string array. Callers compare with -contains / -notcontains,
  # which are case-INSENSITIVE in PowerShell — important because privilege names
  # carry the PascalCase entity name (e.g. prvCreatevn_TelephonyAuditAssignments)
  # while the matrix uses lowercase logical names.
  $names = @()
  foreach ($entry in $PrivilegeMatrix) {
    foreach ($action in $entry.actions) { $names += "prv$action$($entry.table)" }
  }
  return $names
}

function Remove-ExtraPrivileges($headers, [string]$roleId) {
  $expected = Get-ExpectedPrivilegeNames
  $uri = "$Org/api/data/v9.2/roles($roleId)/roleprivileges_association?`$select=privilegeid,name"
  $current = Invoke-RestMethod -Method Get -Headers $headers -Uri $uri
  $removed = 0
  foreach ($p in $current.value) {
    if ($expected -notcontains $p.name) {
      Invoke-RestMethod -Method Delete -Headers $headers `
        -Uri "$Org/api/data/v9.2/roles($roleId)/roleprivileges_association($($p.privilegeid))/`$ref" | Out-Null
      Write-Host "  - $($p.name)"
      $removed++
    }
  }
  if ($removed -eq 0) { Write-Host "Nothing to prune; role matches the matrix." }
  else { Write-Host "Pruned $removed privilege(s) from '$RoleName'." }
}

$headers = Get-Headers

switch ($Step) {
  'info' {
    $buId = Get-RootBusinessUnitId $headers
    $roleId = Get-RoleId $headers
    Write-Host "Solution    : $SolutionUniqueName"
    Write-Host "Org         : $Org"
    Write-Host "Root BU     : $buId"
    Write-Host "Role name   : $RoleName"
    Write-Host "Role exists : $([bool]$roleId)$(if ($roleId) { " ($roleId)" })"
  }

  'create' {
    $roleId = Get-RoleId $headers
    if (-not $roleId) { $roleId = New-Role $headers }
    else { Write-Host "Role '$RoleName' already exists ($roleId); updating privileges." }
    Add-RolePrivileges $headers $roleId
    Write-Host "Done. Run -Step prune to drop extras, -Step publish, then assign the role to telephony-team users."
  }

  'prune' {
    $roleId = Get-RoleId $headers
    if (-not $roleId) { Write-Host "Role '$RoleName' does not exist."; break }
    Remove-ExtraPrivileges $headers $roleId
  }

  'status' {
    $roleId = Get-RoleId $headers
    if (-not $roleId) { Write-Host "Role '$RoleName' does not exist."; break }
    $uri = "$Org/api/data/v9.2/roles($roleId)/roleprivileges_association?`$select=name"
    $res = Invoke-RestMethod -Method Get -Headers $headers -Uri $uri
    Write-Host "Privileges on '$RoleName': $($res.value.Count)"
    foreach ($p in ($res.value | Sort-Object name)) { Write-Host "  $($p.name)" }
  }

  'publish' {
    Invoke-RestMethod -Method Post -Headers $headers -Uri "$Org/api/data/v9.2/PublishAllXml" -Body '{}' | Out-Null
    Write-Host 'Published all customizations.'
  }
}
