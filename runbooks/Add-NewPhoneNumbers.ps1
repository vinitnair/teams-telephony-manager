<#
.SYNOPSIS
    Adds a contiguous range of Direct Routing numbers to the Teams inventory,
    waits for the upload order to complete, enriches the result with geographic
    info for the start number, applies a range tag ("#<startSuffix> - #<endSuffix>")
    to every freshly uploaded number, then exports the in-range numbers to
    NewlyAddedPhoneNumbers.csv in the configured SharePoint document library.

    The CSV columns are TelephoneNumber, OperatorId, PstnAssignmentStatus,
    ActivationState, City, IsoCountryCode, IsoSubdivision, NumberType,
    AssignedPstnTargetId, Tags. The file is uploaded in replace mode -
    never appended.

    Tagging and per-number lookups run sequentially against the single existing
    Teams session for reliability and low API load.

.PARAMETER StartNumber
    First number in the range, E.164 (e.g. +14255550100).
.PARAMETER EndNumber
    Last number in the range, E.164. Must be >= StartNumber. Max 10,000 per order.
.PARAMETER SharePointSiteURL
    Full SharePoint site URL hosting the document library (e.g.
    https://contoso.sharepoint.com/sites/TeamsTelephony).
.PARAMETER DocLib
    Display name of the SharePoint document library that holds
    AvailablePhoneNumbers.csv inside the TeamsTelephonyManagerFiles folder.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $StartNumber,
    [Parameter(Mandatory)] [string] $EndNumber,
    [Parameter(Mandatory)] [string] $SharePointSiteURL,
    [Parameter(Mandatory)] [string] $DocLib
)

$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'
$WarningPreference     = 'SilentlyContinue'

$PollIntervalSeconds = 30
$MaxPollAttempts     = 60

# CSV target for the in-range export.
$FolderName = "TeamsTelephonyManagerFiles"
$fileName   = "NewlyAddedPhoneNumbers.csv"
$tempPath   = Join-Path $env:TEMP $fileName

function Out-Json($obj) { $obj | ConvertTo-Json -Depth 6 -Compress }

function Fail([string]$code, [string]$message, [string]$orderId = $null, [int]$count = 0) {
    Out-Json ([ordered]@{
        orderId      = $orderId
        status       = 'Failed'
        startNumber  = $StartNumber
        endNumber    = $EndNumber
        count        = $count
        errorCode    = $code
        errorMessage = $message
    })
}

# ================================
# Helper: flatten Tags to a CSV-safe string
# ================================
# Mirrors Format-PhoneNumberTags from Export-AvailablePhoneNumbers.ps1 so the
# Tags column is normalized identically across both scripts. Handles $null,
# empty arrays, single strings, arrays of strings, and arrays of PSObjects
# with Name/Tag/Value properties.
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
# Input validation
# ================================
if ($StartNumber -notmatch '^\+[1-9]\d{6,14}$' -or $EndNumber -notmatch '^\+[1-9]\d{6,14}$') {
    Fail 'InvalidFormat' "StartNumber or EndNumber is not valid E.164."
    return
}

$count = ([int64]$EndNumber.TrimStart('+') - [int64]$StartNumber.TrimStart('+')) + 1
if ($count -lt 1 -or $count -gt 10000) {
    Fail 'InvalidRange' "Range count is $count. Must be between 1 and 10000." $null $count
    return
}

# ================================
# Authentication
# ================================
try {
    Connect-AzAccount      -Identity | Out-Null
    Connect-MicrosoftTeams -Identity | Out-Null
}
catch {
    Fail 'AuthFailed' "Authentication failed: $($_.Exception.Message)" $null $count
    return
}

# ================================
# Submit upload order
# ================================
try {
    $orderId = New-CsOnlineDirectRoutingTelephoneNumberUploadOrder -StartingNumber $StartNumber -EndingNumber $EndNumber
}
catch {
    Fail 'UploadOrderFailed' $_.Exception.Message $null $count
    return
}

# ================================
# Poll until terminal status
# ================================
$order       = $null
$finalStatus = $null
$attempt     = 0

while ($attempt -lt $MaxPollAttempts) {
    $attempt++
    Start-Sleep -Seconds $PollIntervalSeconds

    try {
        $order = Get-CsOnlineTelephoneNumberOrder -OrderType DirectRoutingNumberCreation -OrderId $orderId
    }
    catch {
        Fail 'LookupFailed' $_.Exception.Message "$orderId" $count
        return
    }

    $finalStatus = "$($order.Status)"
    if ($finalStatus -notin @('Pending', 'InProgress', 'Processing')) { break }
}

if ($finalStatus -in @('Pending', 'InProgress', 'Processing')) {
    Fail 'PollTimeout' "Order did not reach a terminal status within $($MaxPollAttempts * $PollIntervalSeconds) seconds. Last status: $finalStatus." "$orderId" $count
    return
}

$failureCount = [int]$order.FailureCount
$warningCount = [int]$order.WarningCount
$successCount = [int]$order.SuccessCount
$totalCount   = [int]$order.TotalCount

if ($finalStatus -ne 'Success' -or $failureCount -gt 0 -or $successCount -lt $totalCount) {
    $failed = @($order.FailedPhoneNumbers) -join ', '
    $msg    = "Order status '$finalStatus'. Success=$successCount, Failure=$failureCount, Warning=$warningCount, Total=$totalCount."
    if ($failed) { $msg += " Failed numbers: $failed." }
    Fail 'OrderNotFullySuccessful' $msg "$orderId" $count
    return
}

# ================================
# Geo enrichment (start number)
# ================================
$city = $null; $isoCountry = $null; $isoSubdivision = $null
try {
    $assignment = Get-CsPhoneNumberAssignment -TelephoneNumber $StartNumber -NumberType DirectRouting -ErrorAction Stop | Select-Object -First 1
    if ($assignment) {
        $city           = "$($assignment.City)"
        $isoCountry     = "$($assignment.IsoCountryCode)"
        $isoSubdivision = "$($assignment.IsoSubdivision)"
    }
}
catch {
    Fail 'AssignmentLookupFailed' "Get-CsPhoneNumberAssignment failed for ${StartNumber}: $($_.Exception.Message)" "$orderId" $count
    return
}

# ---------------- Tagging (sequential, single session) ----------------
# Reuses the Connect-MicrosoftTeams session established above. Sequential
# calls avoid the connect-storms and OAuth contention that parallel runspaces
# caused, and are naturally throttled by the API's response time.

$startInt    = [int64]$StartNumber.TrimStart('+')
$endInt      = [int64]$EndNumber.TrimStart('+')
$startSuffix = ([string]$startInt).Substring(([string]$startInt).Length - 4)
$endSuffix   = ([string]$endInt).Substring(([string]$endInt).Length - 4)
[string]$tagName = "#{0} - #{1}" -f $startSuffix, $endSuffix

$taggingFailures = New-Object System.Collections.Generic.List[object]

for ($i = 0; $i -lt $count; $i++) {
    $num = "+{0}" -f ($startInt + $i)
    try {
        Set-CsPhoneNumberTag -PhoneNumber $num -Tag ([string]$tagName) -ErrorAction Stop | Out-Null
    }
    catch {
        $taggingFailures.Add([PSCustomObject]@{ Number = $num; Error = $_.Exception.Message })
    }
}

$taggingFailedCount    = $taggingFailures.Count
$taggingSucceededCount = $count - $taggingFailedCount

# ================================
# Fetch in-range assignments for CSV
# ================================
# Per-number lookup so the export is strictly scoped to the input range.
# Runs after tagging so the Tags column reflects the freshly applied tag.
$allNumbers          = @()
$assignmentFailures  = New-Object System.Collections.Generic.List[object]

for ($i = 0; $i -lt $count; $i++) {

    $num = "+{0}" -f ($startInt + $i)

    try {
        $a = Get-CsPhoneNumberAssignment -TelephoneNumber $num -ErrorAction Stop | Select-Object -First 1

        if ($a) {
            $allNumbers += [PSCustomObject][ordered]@{
                TelephoneNumber      = "$($a.TelephoneNumber)"
                OperatorId           = "$($a.OperatorId)"
                PstnAssignmentStatus = "$($a.PstnAssignmentStatus)"
                ActivationState      = "$($a.ActivationState)"
                City                 = "$($a.City)"
                IsoCountryCode       = "$($a.IsoCountryCode)"
                IsoSubdivision       = "$($a.IsoSubdivision)"
                NumberType           = "$($a.NumberType)"
                AssignedPstnTargetId = "$($a.AssignedPstnTargetId)"
                Tags                 = Format-PhoneNumberTags $a
            }
        }
    }
    catch {
        $assignmentFailures.Add([PSCustomObject]@{ Number = $num; Error = $_.Exception.Message })
    }
}

# ================================
# Export CSV (replace, never append)
# ================================
# Delete any stale temp file from a prior run before writing so the new CSV
# is a clean, fully-replaced file - never appended to.
try {
    if (Test-Path -LiteralPath $tempPath) {
        Remove-Item -LiteralPath $tempPath -Force
    }

    # Sanitize free-text columns (strip comma / quote / CR / LF) so the
    # importer's naive CSV split stays column-aligned.
    foreach ($rec in $allNumbers) {
        foreach ($prop in $rec.PSObject.Properties) {
            if ($null -eq $prop.Value) { $prop.Value = ''; continue }
            $prop.Value = (("$($prop.Value)") -replace '[\r\n,"]', ' ').Trim()
        }
    }

    $allNumbers | Export-Csv -Path $tempPath -NoTypeInformation -Encoding UTF8 -Force
}
catch {
    Fail 'CsvWriteFailed' "Export-Csv failed: $($_.Exception.Message)" "$orderId" $count
    return
}

# ================================
# Acquire Graph token
# ================================
try {
    $token = (Get-AzAccessToken -ResourceUrl "https://graph.microsoft.com").Token
    if (-not $token) { throw "Empty token returned." }
}
catch {
    Fail 'GraphTokenFailed' "Failed to acquire Microsoft Graph token: $($_.Exception.Message)" "$orderId" $count
    return
}

$headers = @{
    Authorization  = "Bearer $token"
    "Content-Type" = "application/json"
}

# ================================
# Resolve SharePoint site + drive
# ================================
try {
    $spSiteUri      = [System.Uri]$SharePointSiteURL
    $siteIdUri      = "https://graph.microsoft.com/v1.0/sites/$($spSiteUri.Host):$($spSiteUri.AbsolutePath)?`$select=id"
    $siteIdResponse = Invoke-RestMethod -Method GET -Uri $siteIdUri -Headers $headers -ErrorAction Stop
    $siteId         = $siteIdResponse.id

    if (-not $siteId) { throw "Unable to resolve SharePoint Site ID." }

    $docLibDriveUri = "https://graph.microsoft.com/v1.0/sites/$siteId/drives?`$select=id,name"
    $docLibDrives   = Invoke-RestMethod -Method GET -Uri $docLibDriveUri -Headers $headers -ErrorAction Stop
    $docLibDriveId  = ($docLibDrives.value | Where-Object { $_.name -eq $DocLib }).id

    if (-not $docLibDriveId) { throw "Document library '$DocLib' not found." }
}
catch {
    Fail 'SharePointResolveFailed' "SharePoint resolution failed: $($_.Exception.Message)" "$orderId" $count
    return
}

# ================================
# Upload CSV to SharePoint (replace)
# ================================
try {
    $folderEsc = [Uri]::EscapeDataString($FolderName)
    $fileEsc   = [Uri]::EscapeDataString($fileName)

    $uploadUri = "https://graph.microsoft.com/v1.0/drives/$docLibDriveId/root:/$folderEsc/${fileEsc}:/content?@microsoft.graph.conflictBehavior=replace"
    $bytes     = [System.IO.File]::ReadAllBytes($tempPath)

    $uploadHeaders = @{
        Authorization  = "Bearer $token"
        "Content-Type" = "application/octet-stream"
    }

    Invoke-RestMethod -Method PUT -Uri $uploadUri -Headers $uploadHeaders -Body $bytes -ErrorAction Stop | Out-Null
}
catch {
    Fail 'SharePointUploadFailed' "CSV upload to SharePoint failed: $($_.Exception.Message)" "$orderId" $count
    return
}

# ================================
# Final status + JSON output
# ================================
$assignmentFailedCount    = $assignmentFailures.Count
$assignmentSucceededCount = $count - $assignmentFailedCount

$finalStatus = if ($taggingFailedCount -eq 0 -and $assignmentFailedCount -eq 0) {
    'Success'
}
elseif (($taggingSucceededCount + $assignmentSucceededCount) -gt 0) {
    'PartialSuccess'
}
else {
    'Failed'
}

Out-Json ([ordered]@{
    orderId                   = "$orderId"
    status                    = $finalStatus
    startNumber               = $StartNumber
    endNumber                 = $EndNumber
    count                     = $count
    city                      = $city
    isoCountryCode            = $isoCountry
    isoSubdivision            = $isoSubdivision
    tag                       = $tagName
    taggingSucceededCount     = $taggingSucceededCount
    taggingFailedCount        = $taggingFailedCount
    taggingFailures           = $taggingFailures
    assignmentSucceededCount  = $assignmentSucceededCount
    assignmentFailedCount     = $assignmentFailedCount
    assignmentFailures        = $assignmentFailures
    csvFile                   = $fileName
    csvRowCount               = $allNumbers.Count
})