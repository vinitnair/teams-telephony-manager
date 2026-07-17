param(
    [string]$Org = "https://<your-org>.crm<region>.dynamics.com",
    [string]$OutDir = ".\.flows"
)
$ErrorActionPreference = "Stop"
$token = az account get-access-token --resource $Org --query accessToken -o tsv
$h = @{ Authorization = "Bearer $token"; Accept = "application/json" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$flows = (Invoke-RestMethod -Method Get -Headers $h -Uri "$Org/api/data/v9.2/workflows?`$select=workflowid,name,category,statecode,clientdata&`$filter=category eq 5").value

foreach ($f in $flows) {
    if (-not $f.clientdata) { continue }
    $safe = ($f.name -replace '[^\w\-]', '_')
    $path = Join-Path $OutDir "$safe.json"
    # clientdata is a JSON string containing properties.definition
    try {
        $cd = $f.clientdata | ConvertFrom-Json
        $def = $cd.properties.definition
        ($def | ConvertTo-Json -Depth 40) | Set-Content -Path $path -Encoding UTF8
    } catch {
        $f.clientdata | Set-Content -Path $path -Encoding UTF8
    }
}

Write-Host "Scanning for email actions...`n"
Get-ChildItem $OutDir -Filter *.json | ForEach-Object {
    $raw = Get-Content $_.FullName -Raw
    if ($raw -match 'SendEmail|Send_an_email|Office 365 Outlook|sendmail|EmailMessage|emailMessage') {
        Write-Host "=== FLOW: $($_.BaseName) ===" -ForegroundColor Cyan
        $json = $raw | ConvertFrom-Json
        # Recurse actions tree
        function Walk($node, $name) {
            if ($null -eq $node) { return }
            if ($node -is [System.Management.Automation.PSCustomObject]) {
                $type = $node.type
                $hostApi = $null
                try { $hostApi = $node.inputs.host.apiId } catch {}
                $opId = $null
                try { $opId = $node.inputs.host.operationId } catch {}
                if ($opId -match 'SendEmail' -or ($node.inputs.parameters -and ($node.inputs.parameters.PSObject.Properties.Name -match 'emailMessage'))) {
                    $params = $node.inputs.parameters
                    $from = $null
                    if ($params) {
                        foreach ($pn in $params.PSObject.Properties.Name) {
                            if ($pn -match '/from$|emailMessage/From') { $from = $params.$pn }
                        }
                    }
                    $hasFrom = $params.PSObject.Properties.Name | Where-Object { $_ -match '[Ff]rom' }
                    Write-Host ("  action '{0}'  op={1}" -f $name, $opId)
                    Write-Host ("     From param present: {0}  value: {1}" -f ([bool]$hasFrom), $from)
                }
                if ($node.actions) {
                    foreach ($p in $node.actions.PSObject.Properties) { Walk $p.Value $p.Name }
                }
                if ($node.else -and $node.else.actions) {
                    foreach ($p in $node.else.actions.PSObject.Properties) { Walk $p.Value $p.Name }
                }
                if ($node.cases) {
                    foreach ($c in $node.cases.PSObject.Properties) {
                        if ($c.Value.actions) { foreach ($p in $c.Value.actions.PSObject.Properties) { Walk $p.Value $p.Name } }
                    }
                }
            }
        }
        if ($json.actions) {
            foreach ($p in $json.actions.PSObject.Properties) { Walk $p.Value $p.Name }
        }
    }
}
