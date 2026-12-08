# Copyright 2025-2026 The ThunderID Authors
# SPDX-License-Identifier: Apache-2.0

# Dot-sourced by setup.ps1 and start.ps1. Holds what the quickstart pack's bootstrap resources (the
# *.yaml files under quickstart/bootstrap/, layered onto each plane by build.ps1's
# Package-Quickstart) need from the environment, and the helpers both scripts share, so neither
# carries them. The PowerShell counterpart of bootstrap.sh.

$DP_PORT = 8090
$CP_PORT = 8095

# New-GatewayKey generates the management key the managed Data Plane trusts and the Control Plane's
# gateway resource (quickstart/bootstrap/cp/00-quickstart-gateway.yaml) registers it with, so no key
# is committed to the repository. A key already in $env:QUICKSTART_GATEWAY_KEY is kept, which is how
# a test pipeline learns the key it later imports deployment-wide resources with. It sets
# $QUICKSTART_GATEWAY_KEY and its SHA-256 hex digest $QUICKSTART_GATEWAY_KEY_HASH, and exports the
# key for the bootstrap template.
function New-GatewayKey {
    if ($env:QUICKSTART_GATEWAY_KEY) {
        $script:QUICKSTART_GATEWAY_KEY = $env:QUICKSTART_GATEWAY_KEY
    }
    else {
        $bytes = New-Object 'System.Byte[]' 32
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $script:QUICKSTART_GATEWAY_KEY = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    }
    $digest = [System.Security.Cryptography.SHA256]::Create().ComputeHash(
        [System.Text.Encoding]::UTF8.GetBytes($script:QUICKSTART_GATEWAY_KEY))
    $script:QUICKSTART_GATEWAY_KEY_HASH = -join ($digest | ForEach-Object { $_.ToString('x2') })
    $env:QUICKSTART_GATEWAY_KEY = $script:QUICKSTART_GATEWAY_KEY
}

# Set-GatewayKeyTrust makes the managed Data Plane trust the generated key, by writing its digest
# into dp/deployment.yaml as server.security.management_api_key_hash right after the "  security:"
# line. A digest from an earlier setup is replaced, so running setup again re-keys the link.
function Set-GatewayKeyTrust {
    $path = (Resolve-Path -LiteralPath (Join-Path "dp" "deployment.yaml")).Path
    $lines = ([System.IO.File]::ReadAllText($path) -replace "`r`n", "`n") -split "`n"
    $out = foreach ($line in $lines) {
        if ($line -match '^    management_api_key_hash:') { continue }
        $line
        if ($line -match '^  security:') { "    management_api_key_hash: `"$script:QUICKSTART_GATEWAY_KEY_HASH`"" }
    }
    [System.IO.File]::WriteAllText($path, ($out -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
    if (-not ([System.IO.File]::ReadAllText($path)).Contains("management_api_key_hash: `"$script:QUICKSTART_GATEWAY_KEY_HASH`"")) {
        throw "Could not set the Data Plane's management key in dp/deployment.yaml."
    }
}

# Set-ConsoleUrls exports the console redirect URIs the bootstrap resources are templated with:
# CP_CONSOLE_URL for the CP_CONSOLE application on the Data Plane, and ADMIN_CONSOLE_URL for the
# ADMIN_CONSOLE application on the Data Plane and the Control Plane. Call it before the first
# plane's setup runs, since the Data Plane's bootstrap already needs CP_CONSOLE_URL.
function Set-ConsoleUrls {
    $env:CP_CONSOLE_URL = "https://localhost:$CP_PORT/console"
    $env:ADMIN_CONSOLE_URL = "https://localhost:$DP_PORT/console"
}

# Set-DpCaCertificate exports DP_CA_CERTIFICATE, the managed Data Plane's certificate, which the
# Control Plane's gateway resource trusts it by. Real newlines are escaped to a literal
# two-character "\n" so the multi-line PEM survives as one line of bootstrap-template text; the
# YAML parser turns them back into real newlines once the file is templated and decoded (a plain
# double-quoted YAML scalar interprets \n as a line break). Needs dp/config/certs/server.cert, so
# call it once the key material has been shared.
function Set-DpCaCertificate {
    $dpCert = (Get-Content -Raw -LiteralPath (Join-Path "dp" "config/certs/server.cert")).TrimEnd()
    $env:DP_CA_CERTIFICATE = $dpCert -replace "`r?`n", '\n'
}

# Stop-PortListener kills whatever is bound to the port, not the PowerShell process that launched
# it: start.ps1 starts the actual server binary itself and waits on it, so stopping only the outer
# process would orphan that binary, which keeps holding the port. Killing the listener is correct
# regardless of how many process layers are in between.
function Stop-PortListener {
    param([int]$Port)

    try {
        $pids = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop |
            Select-Object -ExpandProperty OwningProcess -Unique
    }
    catch {
        $pids = @()
        $netstat = & netstat -ano 2>$null | Select-String ":$Port\s.*LISTENING"
        foreach ($line in $netstat) {
            $procId = (($line -split '\s+') | Where-Object { $_ -ne '' })[-1]
            if ([int]::TryParse($procId, [ref]$null)) { $pids += [int]$procId }
        }
    }

    foreach ($procId in ($pids | Where-Object { $_ -and ($_ -ne 0) } | Select-Object -Unique)) {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    }
}

# Start-Plane starts one plane's start script in the background, from that plane's own directory,
# and returns the process.
function Start-Plane {
    param([string]$Directory, [string]$Script)

    $shell = (Get-Process -Id $PID).Path
    return Start-Process -FilePath $shell -ArgumentList @("-NoProfile", "-File", $Script) `
        -WorkingDirectory (Join-Path $PSScriptRoot $Directory) -NoNewWindow -PassThru
}
