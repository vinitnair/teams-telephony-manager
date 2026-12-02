param(
    [Parameter(Mandatory = $true)]
    [string] $SharePointSiteURL,

    [Parameter(Mandatory = $true)]
    [string] $DocLib
)

try {

    # ============================================================
    # Preferences
    # ============================================================
    $ErrorActionPreference = "Stop"
    $ProgressPreference    = "SilentlyContinue"
    $WarningPreference     = "SilentlyContinue"

    # ============================================================
    # Settings
    # ============================================================
    $FolderName = "TeamsTelephonyManagerFiles"
    $BaseName   = "AppliedPolicies"

    $MaxUsers      = 100000
    $PhonePageSize = 1000
    $CsvPageSize   = 5000

    # ============================================================
    # Authentication
    # ============================================================
    Write-Output "Connecting to Azure..."
    Connect-AzAccount -Identity | Out-Null

    Write-Output "Connecting to Microsoft Teams..."
    Connect-MicrosoftTeams -Identity | Out-Null

    # ============================================================
    # STEP 1
    # Retrieve Direct Routing phone assignments in bulk
    # ============================================================
    Write-Output "Fetching Direct Routing phone assignments..."

    $phoneLookup = @{}
    $lastNumber = $null
    $totalPhoneAssignments = 0

    # Numbers come back in ascending order, so each request asks for the numbers after the last one seen
    # instead of skipping ahead: a skip gets slower the deeper it goes, "numbers after X" does not.
    do {

        Write-Output "Fetching phone assignments after $(if ($lastNumber) { $lastNumber } else { 'the start' }) Top=$PhonePageSize"

        $phonePage = @(
            if ($lastNumber) {
                Get-CsPhoneNumberAssignment `
                    -NumberType DirectRouting `
                    -PstnAssignmentStatus UserAssigned `
                    -TelephoneNumberGreaterThan $lastNumber `
                    -Top $PhonePageSize `
                    -ErrorAction Stop
            }
            else {
                Get-CsPhoneNumberAssignment `
                    -NumberType DirectRouting `
                    -PstnAssignmentStatus UserAssigned `
                    -Top $PhonePageSize `
                    -ErrorAction Stop
            }
        )

        if ($phonePage.Count -gt 0) {
            $newLast = "$($phonePage[-1].TelephoneNumber)"
            if (-not $newLast -or ($lastNumber -and $newLast -ceq $lastNumber)) {
                throw "Teams did not advance past '$lastNumber'; stopping instead of repeating the same page."
            }
            $lastNumber = $newLast
        }
        foreach ($phone in $phonePage) {

            if (
                [string]::IsNullOrWhiteSpace("$($phone.AssignedPstnTargetId)") -or
                [string]::IsNullOrWhiteSpace("$($phone.TelephoneNumber)")
            ) {
                continue
            }

            $targetId = "$($phone.AssignedPstnTargetId)".ToLowerInvariant()

            # Prefer Primary assignment if multiple numbers exist
            if (
                -not $phoneLookup.ContainsKey($targetId) -or
                "$($phone.AssignmentCategory)" -eq "Primary"
            ) {

                $tn = "$($phone.TelephoneNumber)"

                # Normalize phone number. An extension stays part of the number, so each extension keeps its own policies.
                $tn = $tn -replace '^tel:', ''

                if ($tn -and -not $tn.StartsWith('+')) {
                    $tn = "+$tn"
                }

                $phoneLookup[$targetId] = $tn
            }
        }

        $totalPhoneAssignments += $phonePage.Count

        Write-Output "Phone assignments retrieved so far: $totalPhoneAssignments"

    }
    while ($phonePage.Count -eq $PhonePageSize)

    $phonePage = $null

    Write-Output "Total Direct Routing phone assignments: $totalPhoneAssignments"
    Write-Output "Phone lookup entries: $($phoneLookup.Count)"

    # ============================================================
    # STEP 2
    # Retrieve the Teams accounts that can hold a number
    # ============================================================
    # Ordinary users are limited to Enterprise Voice users. Meeting-room and resource accounts are read without
    # that limit, and disabled accounts that still hold a number are kept, because the Teams admin center shows
    # their policies too. The join below keeps only accounts that really hold a Direct Routing number.
    Write-Output "Fetching Teams accounts..."

    $usersById = @{}
    $typeCounts = [ordered]@{}
    $sources = @(
        @{ Type = 'User';            Required = $true;  Read = { Get-CsOnlineUser -Filter { AccountType -eq 'User' -and EnterpriseVoiceEnabled -eq $true } -ResultSize $MaxUsers -ErrorAction Stop } },
        @{ Type = 'MeetingRoom';     Required = $false; Read = { Get-CsOnlineUser -Filter { AccountType -eq 'MeetingRoom' } -ResultSize $MaxUsers -ErrorAction Stop } },
        @{ Type = 'ResourceAccount'; Required = $false; Read = { Get-CsOnlineUser -Filter { AccountType -eq 'ResourceAccount' } -ResultSize $MaxUsers -ErrorAction Stop } }
    )
    foreach ($source in $sources) {
        try {
            $found = @(& $source.Read)
        }
        catch {
            if ($source.Required) { throw }
            Write-Output "  Account type $($source.Type) could not be read and is skipped: $($_.Exception.Message)"
            continue
        }
        if ($found.Count -ge $MaxUsers) {
            throw "Result set for account type $($source.Type) reached the ResultSize cap ($MaxUsers). Increase `$MaxUsers."
        }
        $typeCounts[$source.Type] = $found.Count
        foreach ($account in $found) {
            $key = "$($account.Identity)".ToLowerInvariant()
            if ($key -and -not $usersById.ContainsKey($key)) { $usersById[$key] = $account }
        }
    }
    $users = @($usersById.Values)

    Write-Output ("Teams accounts retrieved: {0} ({1})" -f $users.Count, (($typeCounts.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ', '))

    # ============================================================
    # STEP 3
    # Join Teams users with phone assignments in memory
    # ============================================================
    Write-Output "Building records..."

    $records = [System.Collections.Generic.List[object]]::new()
    $matchedTargets = [System.Collections.Generic.HashSet[string]]::new()

    foreach ($u in $users) {

        # Identity must remain GUID
        $userId = "$($u.Identity)"

        if ([string]::IsNullOrWhiteSpace($userId)) {
            continue
        }

        $lookupKey = $userId.ToLowerInvariant()

        # Only include users with Direct Routing assignment
        if (-not $phoneLookup.ContainsKey($lookupKey)) {
            continue
        }

        $telephoneNumber = $phoneLookup[$lookupKey]
        [void]$matchedTargets.Add($lookupKey)
        # ========================================================
        # Policy values
        # These are returned directly as strings
        # ========================================================
        $tenantDialPlan = if ($null -ne $u.TenantDialPlan) {
            "$($u.TenantDialPlan)"
        }
        else {
            ""
        }

        $voiceRoutingPolicy = if ($null -ne $u.OnlineVoiceRoutingPolicy) {
            "$($u.OnlineVoiceRoutingPolicy)"
        }
        else {
            ""
        }

        $teamsCallingPolicy = if ($null -ne $u.TeamsCallingPolicy) {
            "$($u.TeamsCallingPolicy)"
        }
        else {
            ""
        }

        # ========================================================
        # Preserve original Identity GUID
        # ========================================================
        $identity = "$($u.Identity)"

        # ========================================================
        # Sanitize values for CSV
        # ========================================================
        $identity = (
            $identity -replace '[\r\n,"]', ' '
        ).Trim()

        $telephoneNumber = (
            $telephoneNumber -replace '[\r\n,"]', ' '
        ).Trim()

        $tenantDialPlan = (
            $tenantDialPlan -replace '[\r\n,"]', ' '
        ).Trim()

        $voiceRoutingPolicy = (
            $voiceRoutingPolicy -replace '[\r\n,"]', ' '
        ).Trim()

        $teamsCallingPolicy = (
            $teamsCallingPolicy -replace '[\r\n,"]', ' '
        ).Trim()

        $records.Add(
            [PSCustomObject][ordered]@{
                Identity                 = $identity
                TelephoneNumber          = $telephoneNumber
                TenantDialPlan           = $tenantDialPlan
                OnlineVoiceRoutingPolicy = $voiceRoutingPolicy
                TeamsCallingPolicy       = $teamsCallingPolicy
            }
        )
    }

    Write-Output "Total Direct Routing records created: $($records.Count)"

    # Numbers whose holder was not found among the accounts above. Their policies cannot be exported, so they are
    # named here instead of being dropped silently.
    $unmatched = @($phoneLookup.Keys | Where-Object { -not $matchedTargets.Contains($_) })
    Write-Output "Numbers held by an account that was not read: $($unmatched.Count)"
    if ($unmatched.Count) {
        Write-Output ("  first holders: " + (($unmatched | Select-Object -First 10) -join ', '))
    }

    # Free memory
    $users = $null

    # ============================================================
    # Optional sorting
    # Uncomment only if downstream processing requires sorted data
    # ============================================================
    # $records = [System.Collections.Generic.List[object]](
    #     $records | Sort-Object Identity
    # )

    # ============================================================
    # STEP 4
    # Acquire Microsoft Graph token
    # ============================================================
    Write-Output "Acquiring Microsoft Graph token..."

    $tokenResponse = Get-AzAccessToken `
        -ResourceUrl "https://graph.microsoft.com"

    $token = $tokenResponse.Token

    if (-not $token) {
        throw "Failed to acquire Microsoft Graph token."
    }

    $headers = @{
        Authorization  = "Bearer $token"
        "Content-Type" = "application/json"
    }

    # ============================================================
    # Resolve SharePoint site
    # ============================================================
    Write-Output "Resolving SharePoint site..."

    $spSiteUri = [System.Uri]$SharePointSiteURL
    $sitePath  = $spSiteUri.AbsolutePath.TrimEnd('/')

    $siteIdUri =
        "https://graph.microsoft.com/v1.0/sites/" +
        "$($spSiteUri.Host):$sitePath" +
        "?`$select=id"

    $siteResponse = Invoke-RestMethod `
        -Method GET `
        -Uri $siteIdUri `
        -Headers $headers `
        -ErrorAction Stop

    $siteId = $siteResponse.id

    if (-not $siteId) {
        throw "Unable to resolve SharePoint Site ID."
    }

    Write-Output "SharePoint Site ID resolved."

    # ============================================================
    # Resolve document library
    # ============================================================
    Write-Output "Resolving document library '$DocLib'..."

    $docLibDrives = Invoke-RestMethod `
        -Method GET `
        -Uri "https://graph.microsoft.com/v1.0/sites/$siteId/drives?`$select=id,name" `
        -Headers $headers `
        -ErrorAction Stop

    $docLibDriveId = (
        $docLibDrives.value |
            Where-Object { $_.name -eq $DocLib } |
            Select-Object -First 1
    ).id

    if (-not $docLibDriveId) {
        throw "Document library '$DocLib' not found."
    }

    Write-Output "Document library resolved."

    # ============================================================
    # Upload helper
    # ============================================================
    $folderEsc = [Uri]::EscapeDataString($FolderName)

    $uploadHeaders = @{
        Authorization  = "Bearer $token"
        "Content-Type" = "application/octet-stream"
    }

    function Send-FileToSharePoint {

        param(
            [Parameter(Mandatory = $true)]
            [string] $Name,

            [Parameter(Mandatory = $true)]
            [string] $Path
        )

        $fileEsc = [Uri]::EscapeDataString($Name)

        $uri =
            "https://graph.microsoft.com/v1.0/drives/" +
            "$docLibDriveId/root:/$folderEsc/${fileEsc}:" +
            "/content?@microsoft.graph.conflictBehavior=replace"

        Invoke-RestMethod `
            -Method PUT `
            -Uri $uri `
            -Headers $uploadHeaders `
            -InFile $Path `
            -ErrorAction Stop |
            Out-Null

        Write-Output "Uploaded $Name"
    }

    # ============================================================
    # STEP 5
    # Generate CSV pages
    # ============================================================
    Write-Output "Generating CSV page files..."

    $pageFiles = [System.Collections.Generic.List[string]]::new()

    for (
        $start = 0;
        $start -lt $records.Count;
        $start += $CsvPageSize
    ) {

        $count = [Math]::Min(
            $CsvPageSize,
            $records.Count - $start
        )

        $pageIndex = [int]($start / $CsvPageSize) + 1

        $pageName = "{0}_{1:D4}.csv" -f `
            $BaseName,
            $pageIndex

        $pagePath = Join-Path $env:TEMP $pageName

        Write-Output "Creating $pageName with $count records..."

        $chunk = $records.GetRange(
            $start,
            $count
        )

        $chunk |
            Export-Csv `
                -Path $pagePath `
                -NoTypeInformation `
                -Encoding UTF8

        Send-FileToSharePoint `
            -Name $pageName `
            -Path $pagePath

        $pageFiles.Add($pageName)

        Remove-Item `
            -Path $pagePath `
            -Force `
            -ErrorAction SilentlyContinue

        $chunk = $null
    }

    # ============================================================
    # STEP 6
    # Create manifest
    # ============================================================
    $manifestName = "${BaseName}_manifest.csv"
    $manifestPath = Join-Path $env:TEMP $manifestName

    $manifestLines = @("FileName") + $pageFiles

    Set-Content `
        -Path $manifestPath `
        -Value $manifestLines `
        -Encoding UTF8

    Send-FileToSharePoint `
        -Name $manifestName `
        -Path $manifestPath

    Remove-Item `
        -Path $manifestPath `
        -Force `
        -ErrorAction SilentlyContinue

    # ============================================================
    # Completed
    # ============================================================
    Write-Output "--------------------------------------------"
    Write-Output "Direct Routing assignments : $totalPhoneAssignments"
    Write-Output "Records exported           : $($records.Count)"
    Write-Output "CSV pages                  : $($pageFiles.Count)"
    Write-Output "Manifest                   : $manifestName"
    Write-Output "--------------------------------------------"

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