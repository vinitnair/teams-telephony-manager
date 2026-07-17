#requires -Version 5.1
<#
  Repeatable export/import helper for the Teams Telephony Manager Dataverse
  solution. Wraps the Power Platform CLI so the package -> import loop used during
  development is reproducible for a handover or a redeploy to a new environment.

  Steps:
    export  - Export the unmanaged solution from the source environment to a zip.
    import  - Import a solution zip into the (currently authenticated) environment.
    deploy  - export, then import into a second environment (-TargetOrg).

  Examples:
    # Export the working solution to a local zip
    pwsh ./scripts/deploy-solution.ps1 -Step export -SolutionName "TeamsTelephonyManagerSolution"

    # Import an existing zip into the active pac environment
    pwsh ./scripts/deploy-solution.ps1 -Step import -Path .\out\TeamsTelephonyManagerSolution.zip

  Prerequisites:
    - Power Platform CLI (pac) installed and authenticated (`pac auth create`).
    - For -Step deploy, authenticate to the target before running, or pass
      -TargetOrg to switch the active environment.

  NOTE: Bump the <Version> in solution.xml before re-importing an upgrade so the
  platform treats it as a new version rather than a no-op.
#>
param(
  [ValidateSet('export', 'import', 'deploy')]
  [string]$Step = 'export',

  # Unique name of the solution to export (source environment).
  [string]$SolutionName = $(if ($env:DATAVERSE_SOLUTION_NAME) { $env:DATAVERSE_SOLUTION_NAME } else { 'TeamsTelephonyManagerSolution' }),

  # Output/work folder for exported zips.
  [string]$OutDir = (Join-Path $PSScriptRoot '..\out'),

  # Path to the solution zip to import (for -Step import).
  [string]$Path,

  # Target environment URL (for -Step deploy). When set, the script switches the
  # active pac environment before importing.
  [string]$TargetOrg,

  # Publish customizations and activate plug-ins/flows on import.
  [switch]$NoPublish
)

$ErrorActionPreference = 'Stop'

function Assert-Pac {
  if (-not (Get-Command pac -ErrorAction SilentlyContinue)) {
    throw 'Power Platform CLI (pac) is not installed or not on PATH. See https://aka.ms/PowerPlatformCLI.'
  }
}

function Invoke-Export {
  if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
  $zip = Join-Path (Resolve-Path $OutDir) "$SolutionName.zip"
  Write-Host "Exporting solution '$SolutionName' -> $zip"
  pac solution export --name $SolutionName --path $zip --overwrite --managed false
  if ($LASTEXITCODE -ne 0) { throw "pac solution export failed ($LASTEXITCODE)." }
  return $zip
}

function Invoke-Import([string]$zipPath) {
  if (-not (Test-Path $zipPath)) { throw "Solution zip not found: $zipPath" }
  $pacArgs = @('solution', 'import', '--path', $zipPath)
  if (-not $NoPublish) { $pacArgs += @('--publish-changes', '--activate-plugins') }
  Write-Host "Importing $zipPath ..."
  pac @pacArgs
  if ($LASTEXITCODE -ne 0) { throw "pac solution import failed ($LASTEXITCODE)." }
  Write-Host 'Import complete.'
}

Assert-Pac

switch ($Step) {
  'export' {
    $zip = Invoke-Export
    Write-Host "Done: $zip"
  }
  'import' {
    if (-not $Path) { throw 'Provide -Path to the solution zip for -Step import.' }
    Invoke-Import (Resolve-Path $Path)
  }
  'deploy' {
    $zip = Invoke-Export
    if ($TargetOrg) {
      Write-Host "Switching active environment to $TargetOrg"
      pac auth create --environment $TargetOrg
      if ($LASTEXITCODE -ne 0) { throw "pac auth create failed ($LASTEXITCODE)." }
    }
    Invoke-Import $zip
  }
}
