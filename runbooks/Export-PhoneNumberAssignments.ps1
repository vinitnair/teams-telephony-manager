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
    $fileName   = "AvailablePhoneNumbers.csv"
    $tempPath   = Join-Path $env:TEMP $fileName
    $BatchSize  = 1000

    # ================================
    # Authentication
    # ================================
    Connect-AzAccount       -Identity | Out-Null
    Connect-MicrosoftTeams  -Identity | Out-Null

    # ================================
    # Helper: flatten Tags to a CSV-safe string
    # ================================
    # Get-CsPhoneNumberAssignment may surface tags under different property
    # names depending on module version (Tags / PhoneNumberTag / Tag). The
    # value may be $null, an empty array, a single string, or an array of
    # strings or PSObjects with a Name/Tag/Value property. Normalize all of
    # those shapes to a "; "-joined string. Empty/null -> "".
    function Format-PhoneNumberTags {
        param($obj)

        $candidates = @('Tags', 'PhoneNumberTag', 'PhoneNumberTags', 'Tag')
        $raw = $null
        foreach ($name in $candidates) {
            $p = $obj.PSObject.Properties[$name]
            if ($p -and $null -ne $p.Value) {
                $raw = $p.Value
                break
            }
        }

        if ($null -eq $raw) { return "" }
        if ($raw -is [string]) { return $raw }

        $items = foreach ($t in @($raw)) {
            if ($null -eq $t) { continue }
            if ($t -is [string]) {
                $t
            }
            elseif ($t.PSObject.Properties['Name'])  { "$($t.Name)" }
            elseif ($t.PSObject.Properties['Tag'])   { "$($t.Tag)" }
            elseif ($t.PSObject.Properties['Value']) { "$($t.Value)" }
            else { "$t" }
        }

        $clean = @($items | Where-Object { $_ -and "$_".Trim() -ne "" } | ForEach-Object { "$_".Trim() })
        return ($clean -join '; ')
    }

    # ================================
    # Retrieve All Direct Routing Numbers
    # ================================
    $allNumbers = @()
    $skip       = 0

    while ($true) {

        Write-Output "Fetching batch Skip=$skip Top=$BatchSize"

        $batch = Get-CsPhoneNumberAssignment -Skip $skip -Top $BatchSize -ErrorAction Stop

        if (-not $batch -or $batch.Count -eq 0) {
            Write-Output "No more records returned from Teams."
            break
        }

        # ================================
        # Filter Direct Routing Numbers
        # ================================
        $directRoutingBatch = $batch |
            Where-Object { $_.NumberType -eq "DirectRouting" } |
            Select-Object `
                TelephoneNumber,
                OperatorId,
                PstnAssignmentStatus,
                ActivationState,
                City,
                IsoCountryCode,
                IsoSubdivision,
                NumberType,
                AssignedPstnTargetId,
                @{
                    Name       = "Tags"
                    Expression = { Format-PhoneNumberTags $_ }
                }

        if ($directRoutingBatch.Count -gt 0) {
            $allNumbers += $directRoutingBatch
            Write-Output "Direct Routing Numbers Added: $($directRoutingBatch.Count)"
        }

        Write-Output "Total Records Retrieved From Teams: $($batch.Count)"

        # ================================
        # Increment Pagination
        # ================================
        $skip += $BatchSize
    }

    Write-Output "Final Direct Routing Number Count: $($allNumbers.Count)"

    # ================================
    # Build records
    # ================================
    $records  = @($allNumbers)
    $BaseName = "AvailablePhoneNumbers"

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