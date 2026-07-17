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
    $fileName   = "AppliedPolicies.csv"
    $tempPath   = Join-Path $env:TEMP $fileName

    # Get-CsOnlineUser ResultSize cap. Increase if the tenant has more
    # voice-enabled users than this number.
    $MaxUsers = 100000

    # ================================
    # Authentication
    # ================================
    Connect-AzAccount      -Identity | Out-Null
    Connect-MicrosoftTeams -Identity | Out-Null

    # ================================
    # Retrieve voice-enabled users
    # ================================
    # Server-side filter keeps the response small. Only -eq / -ne are
    # supported inside the -Filter script block on Get-CsOnlineUser.
    Write-Output "Fetching voice-enabled Teams users (ResultSize=$MaxUsers)"

    $users = @(
        Get-CsOnlineUser -Filter {
            AccountType            -eq 'User' -and
            AccountEnabled         -eq $true -and
            EnterpriseVoiceEnabled -eq $true
        } -ResultSize $MaxUsers -ErrorAction Stop
    )

    Write-Output "Total Users Retrieved: $($users.Count)"

    # Truncation guard. If the response equals the cap the result was likely
    # truncated. Fail loudly so the operator can bump the cap.
    if ($users.Count -ge $MaxUsers) {
        throw "Result set reached the ResultSize cap ($MaxUsers). Data may be truncated. Increase `$MaxUsers."
    }

    # ================================
    # Project to 4-column CSV shape
    # ================================
    # Policy properties on Get-CsOnlineUser are objects with a .Name property
    # when a custom policy is assigned, and $null when the user inherits the
    # global (Org-wide default) policy. Flatten to plain strings for CSV.
    # Column order MUST be Identity, TelephoneNumber, TenantDialPlan,
    # OnlineVoiceRoutingPolicy, TeamsCallingPolicy - the importer reads these
    # by position. TelephoneNumber is derived from LineURI (tel: prefix and
    # any ;ext= suffix stripped) so it matches the phone-number alternate key.
    # The leading "+" (E.164) is preserved/enforced so it matches the
    # vn_telephonenumber key exactly.
    $rows = foreach ($u in $users) {

        $pna = Get-CsPhoneNumberAssignment -AssignedPstnTargetId $u.Identity | Select-Object TelephoneNumber, NumberType

        if ($pna.NumberType -eq 'DirectRouting' -and (-not [string]::IsNullOrEmpty($pna.TelephoneNumber))) {
            # Normalize to E.164 with a leading "+" so it matches the
            # vn_telephonenumber alternate key in the Phone Numbers table.
            $tn = (("$($pna.TelephoneNumber)") -replace '^tel:', '')
            if ($tn -and -not $tn.StartsWith('+')) { $tn = "+$tn" }

            [PSCustomObject][ordered]@{
                Identity                 = "$($u.Identity)"
                TelephoneNumber          = $tn
                TenantDialPlan           = if ($u.TenantDialPlan)           { "$($u.TenantDialPlan.Name)" }           else { "" }
                OnlineVoiceRoutingPolicy = if ($u.OnlineVoiceRoutingPolicy) { "$($u.OnlineVoiceRoutingPolicy.Name)" } else { "" }
                TeamsCallingPolicy       = if ($u.TeamsCallingPolicy)       { "$($u.TeamsCallingPolicy.Name)" }       else { "" }
            }
        }
    }

    $rows = $rows | Sort-Object Identity

    # ================================
    # Build records
    # ================================
    $records  = @($rows)
    $BaseName = "AppliedPolicies"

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