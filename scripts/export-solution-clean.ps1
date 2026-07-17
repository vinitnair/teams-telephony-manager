param(
    [string]$SolutionUniqueName = "TeamsTelephonyManagerSolution",
    [string]$OutPath = ".\solution\TeamsTelephonyManagerSolution_unmanaged.zip",
    [switch]$SkipExport
)

# Exports the unmanaged solution and strips every environment-variable *value*
# (environmentvariablevalues.json) so the package ships definitions only and never
# carries the source environment's values (Dataverse URL, emails, SharePoint, etc.)
# into a target environment on import.

$ErrorActionPreference = "Stop"

if (-not $SkipExport) {
    Write-Host "Exporting unmanaged solution '$SolutionUniqueName'..."
    pac solution export --name $SolutionUniqueName --path $OutPath --managed false --overwrite
}

$zipPath = (Resolve-Path $OutPath).Path
Add-Type -AssemblyName System.IO.Compression.FileSystem

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Update')
try {
    $valueEntries = @($zip.Entries | Where-Object { $_.FullName -like '*environmentvariablevalues.json' })
    if ($valueEntries.Count -eq 0) {
        Write-Host "No environment-variable value files found (already clean)."
    } else {
        foreach ($e in $valueEntries) {
            Write-Host "  removing $($e.FullName)"
            $e.Delete()
        }
        Write-Host "Removed $($valueEntries.Count) environment-variable value file(s)."
    }
} finally {
    $zip.Dispose()
}

# Verify
$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
    $remaining = @($zip.Entries | Where-Object { $_.FullName -like '*environmentvariablevalues.json' })
    $defs = @($zip.Entries | Where-Object { $_.FullName -like '*environmentvariabledefinition.xml' })
    Write-Host "`nVerification:"
    Write-Host "  definitions retained : $($defs.Count)"
    Write-Host "  values remaining     : $($remaining.Count)"
    if ($remaining.Count -gt 0) { throw "Value files still present in zip." }
} finally {
    $zip.Dispose()
}

Write-Host "`nClean package written to $zipPath"
