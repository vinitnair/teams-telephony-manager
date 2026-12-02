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
    $BaseName   = "AvailablePhoneNumbers"
    $BatchSize  = 1000
    $pageSize   = 5000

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
    # Resolve SharePoint drive up front
    # ================================
    # Pages are uploaded as soon as they fill, so memory stays flat whatever
    # the inventory size. Holding every number first ran out of memory in the
    # Azure sandbox at 169,257 numbers.
    function Get-GraphToken {
        $t = (Get-AzAccessToken -ResourceUrl "https://graph.microsoft.com").Token
        if (-not $t) { throw "Failed to acquire Microsoft Graph token." }
        $t
    }

    $headers = @{ Authorization = "Bearer $(Get-GraphToken)"; "Content-Type" = "application/json" }

    $spSiteUri = [System.Uri]$SharePointSiteURL
    $siteIdUri = "https://graph.microsoft.com/v1.0/sites/$($spSiteUri.Host):$($spSiteUri.AbsolutePath)?`$select=id"
    $siteId    = (Invoke-RestMethod -Method GET -Uri $siteIdUri -Headers $headers -ErrorAction Stop).id
    if (-not $siteId) { throw "Unable to resolve SharePoint Site ID." }

    $docLibDrives  = Invoke-RestMethod -Method GET -Uri "https://graph.microsoft.com/v1.0/sites/$siteId/drives?`$select=id,name" -Headers $headers -ErrorAction Stop
    $docLibDriveId = ($docLibDrives.value | Where-Object { $_.name -eq $DocLib }).id
    if (-not $docLibDriveId) { throw "Document library '$DocLib' not found." }

    $folderEsc = [Uri]::EscapeDataString($FolderName)

    function Send-FileToSharePoint {
        param([string]$Name, [string]$Path)
        # token re-read per upload: a large export can outlast a single token
        $uploadHeaders = @{ Authorization = "Bearer $(Get-GraphToken)"; "Content-Type" = "application/octet-stream" }
        $fileEsc = [Uri]::EscapeDataString($Name)
        $uri   = "https://graph.microsoft.com/v1.0/drives/$docLibDriveId/root:/$folderEsc/${fileEsc}:/content?@microsoft.graph.conflictBehavior=replace"
        $bytes = [System.IO.File]::ReadAllBytes($Path)
        Invoke-RestMethod -Method PUT -Uri $uri -Headers $uploadHeaders -Body $bytes -ErrorAction Stop | Out-Null
        Write-Output "Uploaded $Name"
    }

    # A run that dies part-way must not leave the previous manifest pointing at
    # a mix of old and newly overwritten pages.
    $manifestName = "{0}_manifest.csv" -f $BaseName
    $manifestPath = Join-Path $env:TEMP $manifestName
    Set-Content -Path $manifestPath -Value @('FileName') -Encoding UTF8
    Send-FileToSharePoint -Name $manifestName -Path $manifestPath

    $page      = [System.Collections.Generic.List[object]]::new()
    $pageFiles = [System.Collections.Generic.List[string]]::new()
    $total     = 0

    function Write-Page {
        $pageName = "{0}_{1:D4}.csv" -f $BaseName, ($pageFiles.Count + 1)
        $pagePath = Join-Path $env:TEMP $pageName
        $page | Export-Csv -Path $pagePath -NoTypeInformation -Encoding UTF8
        Send-FileToSharePoint -Name $pageName -Path $pagePath
        Remove-Item -LiteralPath $pagePath -Force
        $pageFiles.Add($pageName)
        $page.Clear()
    }

    # ================================
    # Retrieve Direct Routing numbers, writing each page as it fills
    # ================================
    # Teams returns numbers in ascending order, so each request asks for the numbers after the last one
    # seen instead of skipping ahead. A skip gets slower the deeper it goes (about 3 seconds at the start
    # and 13 seconds at 190,000 numbers); "numbers after X" stays at about 1.3 seconds however far in
    # it is, so a full export takes minutes instead of most of an hour. The result is the same set.
    $last = $null

    while ($true) {

        Write-Output "Fetching batch after $(if ($last) { $last } else { 'the start' }) Top=$BatchSize"

        $batch = @(
            if ($last) { Get-CsPhoneNumberAssignment -TelephoneNumberGreaterThan $last -Top $BatchSize -ErrorAction Stop }
            else       { Get-CsPhoneNumberAssignment -Top $BatchSize -ErrorAction Stop }
        )

        if ($batch.Count -eq 0) {
            Write-Output "No more records returned from Teams."
            break
        }

        $newLast = "$($batch[-1].TelephoneNumber)"
        if (-not $newLast -or ($last -and $newLast -ceq $last)) {
            throw "Teams did not advance past '$last'; stopping instead of repeating the same page."
        }
        $last = $newLast

        $directRoutingBatch = @($batch |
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
                })

        # Sanitize free-text columns (strip comma / quote / CR / LF so the
        # importer's naive CSV split stays column-aligned)
        foreach ($rec in $directRoutingBatch) {
            foreach ($prop in $rec.PSObject.Properties) {
                if ($null -eq $prop.Value) { $prop.Value = ''; continue }
                $prop.Value = (("$($prop.Value)") -replace '[\r\n,"]', ' ').Trim()
            }
            $page.Add($rec)
            $total++
            if ($page.Count -eq $pageSize) { Write-Page }
        }

        if ($directRoutingBatch.Count -gt 0) {
            Write-Output "Direct Routing Numbers Added: $($directRoutingBatch.Count)"
        }

        Write-Output "Total Records Retrieved From Teams: $($batch.Count)"
    }

    if ($page.Count -gt 0) { Write-Page }

    Write-Output "Final Direct Routing Number Count: $total"

    # ================================
    # Manifest last: it is the signal that every page listed in it is complete
    # ================================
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
