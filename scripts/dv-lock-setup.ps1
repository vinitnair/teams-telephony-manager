#requires -Version 5.1
<#
  Creates the record-lock table (vn_recordlock) with an alternate key in the
  Telephony Manager solution, used for cross-user concurrency control.

  Usage:
    pwsh ./scripts/dv-lock-setup.ps1 -Step info        # show solution/publisher
    pwsh ./scripts/dv-lock-setup.ps1 -Step create      # create table + columns + key
    pwsh ./scripts/dv-lock-setup.ps1 -Step status      # check alternate-key status
    pwsh ./scripts/dv-lock-setup.ps1 -Step publish     # publish all customizations

  Reuse in another environment:
    Override -Org (Dataverse environment URL) and -SolutionUniqueName, or set the
    DATAVERSE_ORG_URL / DATAVERSE_SOLUTION_NAME environment variables. The
    defaults below target the environment this asset was originally built in.
#>
param(
  [ValidateSet('info', 'create', 'status', 'publish')]
  [string]$Step = 'info',

  # Dataverse environment (organization) URL. Falls back to the
  # DATAVERSE_ORG_URL environment variable, then the build-time default.
  [string]$Org = $(if ($env:DATAVERSE_ORG_URL) { $env:DATAVERSE_ORG_URL } else { 'https://<your-org>.crm<region>.dynamics.com' }),

  # Unique (schema) name of the target solution. Falls back to the
  # DATAVERSE_SOLUTION_NAME environment variable, then the build-time default.
  [string]$SolutionUniqueName = $(if ($env:DATAVERSE_SOLUTION_NAME) { $env:DATAVERSE_SOLUTION_NAME } else { 'TeamsTelephonyManagerSolution' })
)

$ErrorActionPreference = 'Stop'

function Get-Headers {
  $token = (az account get-access-token --resource $Org --query accessToken -o tsv)
  if (-not $token) { throw 'Could not acquire an access token via az.' }
  return @{
    Authorization          = "Bearer $token"
    'OData-Version'        = '4.0'
    'OData-MaxVersion'     = '4.0'
    Accept                 = 'application/json'
    'Content-Type'         = 'application/json; charset=utf-8'
  }
}

function Get-Prefix($headers) {
  $uri = "$Org/api/data/v9.2/solutions?`$filter=uniquename eq '$SolutionUniqueName'&`$expand=publisherid(`$select=customizationprefix,friendlyname)"
  $sol = Invoke-RestMethod -Method Get -Headers $headers -Uri $uri
  if (-not $sol.value) { throw "Solution '$SolutionUniqueName' not found." }
  return $sol.value[0].publisherid.customizationprefix
}

$headers = Get-Headers

switch ($Step) {
  'info' {
    $prefix = Get-Prefix $headers
    Write-Host "Solution    : $SolutionUniqueName"
    Write-Host "Prefix      : $prefix"
  }

  'create' {
    $prefix = Get-Prefix $headers
    $logical = "${prefix}_recordlock"
    $schema = "${prefix}_RecordLock"
    Write-Host "Creating table $logical (schema $schema) in $SolutionUniqueName ..."

    $createHeaders = $headers.Clone()
    $createHeaders['MSCRM.SolutionUniqueName'] = $SolutionUniqueName

    # Primary name attribute holds the resource key (phone record id) and carries the alternate key.
    $body = @{
      '@odata.type'         = 'Microsoft.Dynamics.CRM.EntityMetadata'
      SchemaName            = $schema
      DisplayName           = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = 'Record Lock'; LanguageCode = 1033 }) }
      DisplayCollectionName = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = 'Record Locks'; LanguageCode = 1033 }) }
      OwnershipType         = 'UserOwned'
      IsActivity            = $false
      HasNotes              = $false
      HasActivities         = $false
      Attributes            = @(
        @{
          '@odata.type' = 'Microsoft.Dynamics.CRM.StringAttributeMetadata'
          SchemaName    = "${prefix}_ResourceId"
          MaxLength     = 100
          FormatName    = @{ Value = 'Text' }
          RequiredLevel = @{ Value = 'ApplicationRequired' }
          IsPrimaryName = $true
          DisplayName   = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = 'Resource Id'; LanguageCode = 1033 }) }
        }
      )
    } | ConvertTo-Json -Depth 12

    Invoke-RestMethod -Method Post -Headers $createHeaders -Uri "$Org/api/data/v9.2/EntityDefinitions" -Body $body | Out-Null
    Write-Host "Table created."

    # Additional columns.
    $cols = @(
      @{ name = "${prefix}_LockedBy";     label = 'Locked By';      len = 100 },
      @{ name = "${prefix}_LockedByName"; label = 'Locked By Name'; len = 200 },
      @{ name = "${prefix}_Operation";    label = 'Operation';      len = 50 }
    )
    foreach ($c in $cols) {
      $cb = @{
        '@odata.type' = 'Microsoft.Dynamics.CRM.StringAttributeMetadata'
        SchemaName    = $c.name
        MaxLength     = $c.len
        FormatName    = @{ Value = 'Text' }
        RequiredLevel = @{ Value = 'None' }
        DisplayName   = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = $c.label; LanguageCode = 1033 }) }
      } | ConvertTo-Json -Depth 12
      Invoke-RestMethod -Method Post -Headers $createHeaders -Uri "$Org/api/data/v9.2/EntityDefinitions(LogicalName='$logical')/Attributes" -Body $cb | Out-Null
      Write-Host "  + column $($c.name)"
    }

    # DateTime column for lock acquisition time (expiry).
    $dt = @{
      '@odata.type' = 'Microsoft.Dynamics.CRM.DateTimeAttributeMetadata'
      SchemaName    = "${prefix}_LockedOn"
      Format        = 'DateAndTime'
      DateTimeBehavior = @{ Value = 'UserLocal' }
      RequiredLevel = @{ Value = 'None' }
      DisplayName   = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = 'Locked On'; LanguageCode = 1033 }) }
    } | ConvertTo-Json -Depth 12
    Invoke-RestMethod -Method Post -Headers $createHeaders -Uri "$Org/api/data/v9.2/EntityDefinitions(LogicalName='$logical')/Attributes" -Body $dt | Out-Null
    Write-Host "  + column ${prefix}_LockedOn"

    # Alternate key on the resource id => atomic uniqueness (the real guarantee).
    $keyBody = @{
      '@odata.type'  = 'Microsoft.Dynamics.CRM.EntityKeyMetadata'
      SchemaName     = "${prefix}_recordlock_resourceid_key"
      DisplayName    = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = 'Resource Id Key'; LanguageCode = 1033 }) }
      KeyAttributes  = @("${prefix}_resourceid")
    } | ConvertTo-Json -Depth 12
    Invoke-RestMethod -Method Post -Headers $createHeaders -Uri "$Org/api/data/v9.2/EntityDefinitions(LogicalName='$logical')/Keys" -Body $keyBody | Out-Null
    Write-Host "Alternate key requested (activation is async; run -Step status to check)."
  }

  'status' {
    $prefix = Get-Prefix $headers
    $logical = "${prefix}_recordlock"
    $uri = "$Org/api/data/v9.2/EntityDefinitions(LogicalName='$logical')/Keys?`$select=SchemaName,EntityKeyIndexStatus"
    $keys = Invoke-RestMethod -Method Get -Headers $headers -Uri $uri
    foreach ($k in $keys.value) {
      Write-Host "Key $($k.SchemaName) => $($k.EntityKeyIndexStatus)"
    }
  }

  'publish' {
    Invoke-RestMethod -Method Post -Headers $headers -Uri "$Org/api/data/v9.2/PublishAllXml" -Body '{}' | Out-Null
    Write-Host "Published all customizations."
  }
}
