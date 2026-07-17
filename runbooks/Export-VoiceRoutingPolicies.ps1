param(
    [Parameter(Mandatory = $true)]
    [string] $SharePointSiteURL,

    [Parameter(Mandatory = $true)]
    [string] $DocLib
)

try {

    # ================================
    # Preferences
    # ================================
    $ErrorActionPreference = "Stop"
    $ProgressPreference    = "SilentlyContinue"
    $WarningPreference     = "SilentlyContinue"

    # ================================
    # Settings
    # ================================
    $FolderName = "TeamsTelephonyManagerFiles"
    $fileName   = "VoiceRoutingPolicies.csv"
    $tempPath   = Join-Path $env:TEMP $fileName

    # ================================
    # Authentication
    # ================================
    Connect-AzAccount      -Identity | Out-Null
    Connect-MicrosoftTeams -Identity | Out-Null    

    # ================================
    # Build records
    # ================================
    $records = @(
        Get-CsOnlineVoiceRoutingPolicy |
            Select-Object @{Name='Identity'; Expression={$_.Identity -replace '^tag:', ''}}, Description
    )
    $BaseName = "VoiceRoutingPolicies"
    Write-Output "Records to export: $($records.Count)"

    # ================================
    # Sanitize free-text columns (strip comma / quote / CR / LF so the
    # importer's naive CSV split stays column-aligned)
    # ================================
    foreach ($rec in $records) {
        foreach ($prop in $rec.PSObject.Properties) {
            if ($null -eq $prop.Value) { $prop.Value = ''; continue }
            $prop.Value = (("$($prop.Value)") -replace '[\r\n,"]', ' ').Trim()
        }
    }

    # ================================
    # Acquire Graph Token + resolve SharePoint drive
    # ================================
    $token = (Get-AzAccessToken -ResourceUrl "https://graph.microsoft.com").Token
    if (-not $token) { throw "Failed to acquire Microsoft Graph token." }

    $headers = @{ Authorization = "Bearer $token"; "Content-Type" = "application/json" }

    $spSiteUri = [System.Uri]$SharePointSiteURL
    $siteIdUri = "https://graph.microsoft.com/v1.0/sites/$($spSiteUri.Host):$($spSiteUri.AbsolutePath)?`$select=id"
    $siteId    = (Invoke-RestMethod -Method GET -Uri $siteIdUri -Headers $headers -ErrorAction Stop).id
    if (-not $siteId) { throw "Unable to resolve SharePoint Site ID." }

    $docLibDrives  = Invoke-RestMethod -Method GET -Uri "https://graph.microsoft.com/v1.0/sites/$siteId/drives?`$select=id,name" -Headers $headers -ErrorAction Stop
    $docLibDriveId = ($docLibDrives.value | Where-Object { $_.name -eq $DocLib }).id
    if (-not $docLibDriveId) { throw "Document library '$DocLib' not found." }

    $folderEsc     = [Uri]::EscapeDataString($FolderName)
    $uploadHeaders = @{ Authorization = "Bearer $token"; "Content-Type" = "application/octet-stream" }

    function Send-FileToSharePoint {
        param([string]$Name, [string]$Path)
        $fileEsc = [Uri]::EscapeDataString($Name)
        $uri   = "https://graph.microsoft.com/v1.0/drives/$docLibDriveId/root:/$folderEsc/${fileEsc}:/content?@microsoft.graph.conflictBehavior=replace"
        $bytes = [System.IO.File]::ReadAllBytes($Path)
        Invoke-RestMethod -Method PUT -Uri $uri -Headers $uploadHeaders -Body $bytes -ErrorAction Stop | Out-Null
        Write-Output "Uploaded $Name"
    }

    # ================================
    # Write paged CSV (<= 5000 rows/page) + manifest, then upload
    # ================================
    $pageSize  = 5000
    $pageFiles = @()
    for ($i = 0; $i -lt $records.Count; $i += $pageSize) {
        $end      = [Math]::Min($i + $pageSize - 1, $records.Count - 1)
        $chunk    = @($records[$i..$end])
        $idx      = [int]($i / $pageSize) + 1
        $pageName = "{0}_{1:D4}.csv" -f $BaseName, $idx
        $pagePath = Join-Path $env:TEMP $pageName
        $chunk | Export-Csv -Path $pagePath -NoTypeInformation -Encoding UTF8
        Send-FileToSharePoint -Name $pageName -Path $pagePath
        $pageFiles += $pageName
    }

    $manifestName  = "{0}_manifest.csv" -f $BaseName
    $manifestPath  = Join-Path $env:TEMP $manifestName
    $manifestLines = @('FileName') + $pageFiles
    Set-Content -Path $manifestPath -Value $manifestLines -Encoding UTF8
    Send-FileToSharePoint -Name $manifestName -Path $manifestPath

    Write-Output "Manifest $manifestName written with $($pageFiles.Count) page file(s)."
    Write-Output "Success"
}
catch {

    Write-Output "Failed"
    Write-Output $_.Exception.Message

    if ($_.ErrorDetails.Message) {
        Write-Output $_.ErrorDetails.Message
    }

    throw
}