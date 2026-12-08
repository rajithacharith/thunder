#!/usr/bin/env pwsh
# Copyright 2025-2026 The ThunderID Authors
# SPDX-License-Identifier: Apache-2.0

# Quickstart setup: the one-time setup for two deployments that run together, already wired to
# each other: a Control Plane, and the Data Plane it manages (pushes applications/connections/roles/
# flows to). The Data Plane also signs operators into the Control Plane's console: the Control
# Plane trusts it as the issuer of its operators' tokens, so one deployment backs both.
#
# Run this once, then use start.ps1 to start both. It creates the certs, key material and default
# resources for both, and registers the managed Data Plane as a gateway on the Control Plane.
# Running it again is safe (it skips what already exists and upserts what doesn't need to change),
# but it also resets any setting changed since, so start.ps1 does not run it.
#
# The managed Data Plane and the Control Plane share one generated TLS certificate rather than each
# minting its own, which is what lets the Control Plane's bootstrap gateway resource name a fixed
# caCertificate (the Data Plane's own), and lets the Control Plane fetch the Data Plane's signing
# keys over a connection it trusts. It also keeps this to one self-signed certificate for an
# operator's browser to trust instead of two.
#
# The PowerShell counterpart of setup.sh.

$ErrorActionPreference = "Stop"

if ($PSVersionTable.PSVersion.Major -lt 7) {
    Write-Host "[ERROR] The quickstart requires PowerShell 7 (Core) or later." -ForegroundColor Red
    Write-Host "        Install it from https://github.com/PowerShell/PowerShell" -ForegroundColor Yellow
    exit 1
}

$SCRIPT_DIR = $PSScriptRoot
Set-Location $SCRIPT_DIR

foreach ($plane in @("dp", "cp")) {
    if (-not (Test-Path -LiteralPath $plane -PathType Container)) {
        Write-Host "[ERROR] Expected a dp/ and a cp/ directory next to this script (this is meant to" -ForegroundColor Red
        Write-Host "        be run from inside the unzipped quickstart distribution)." -ForegroundColor Red
        exit 1
    }
}

. (Join-Path $SCRIPT_DIR "quickstart-bootstrap.ps1")

# Defensive: a prior run that didn't exit cleanly (e.g. the terminal was closed) can leave any of
# binary still running. Clear both ports before setup starts, so this run doesn't fail on a port
# conflict the operator never caused themselves.
Stop-PortListener -Port $CP_PORT
Stop-PortListener -Port $DP_PORT

# A marker from an earlier run must not let start.ps1 proceed if this run fails part-way.
Remove-Item -LiteralPath ".quickstart-setup-done" -Force -ErrorAction SilentlyContinue

Write-Host "========================================="
Write-Host "   ThunderID Quickstart Setup"
Write-Host "========================================="
Write-Host ""

# ============================================================================
# Account credentials: requested once, here, for one account.
#
#   Admin (ADMIN_USERNAME / ADMIN_PASSWORD): the default administrator, created on the managed Data
#   Plane. It signs into the Control Plane console, through the Data Plane's Gate, and into the Data
#   Plane's Admin Console. The Control Plane holds no users.
#
# Left to each setup script, an operator would be prompted several times. This mirrors setup.ps1's
# own prompt (a generated password offered as the default, interactive only when stdin is a
# terminal) and exports the result so none of the nested scripts prompts again or generates a
# password of its own.
# ============================================================================

# New-RandomPassword returns a 12-character password mixing letters, digits, and special
# characters, the same way setup.ps1 does: the value flows through environment variables and a
# YAML bootstrap template, so the special set stays limited to shell- and YAML-safe punctuation.
function New-RandomPassword {
    $charset = ([char[]]'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@#%+=_.?-')
    $special = [char[]]'@#%+=_.?-'
    while ($true) {
        $bytes = New-Object 'System.Byte[]' 12
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $candidate = -join ($bytes | ForEach-Object { $charset[$_ % $charset.Length] })
        if ($candidate -match '[0-9]' -and ($candidate.IndexOfAny($special) -ge 0)) { return $candidate }
    }
}

# Get-AccountCredentials fills an account's username and password from the environment, the
# prompt, or a default, in that order. Non-interactive with nothing supplied (e.g. CI): falls back
# to a generated password rather than leaving it empty, the same as setup.ps1 does on its own.
function Get-AccountCredentials {
    param([string]$Label, [string]$DefaultUser, [string]$UserVar, [string]$PassVar)

    $username = [Environment]::GetEnvironmentVariable($UserVar)
    $password = [Environment]::GetEnvironmentVariable($PassVar)
    $generated = $false
    $interactive = ([Console]::In -and -not [Console]::IsInputRedirected)

    if ($interactive -and (-not $username -or -not $password)) {
        Write-Host "Configure the $Label (press Enter to accept defaults):"
        Write-Host ""
        if (-not $username) {
            $answer = Read-Host "  Username [$DefaultUser]"
            $username = if ($answer) { $answer } else { $DefaultUser }
        }
        if (-not $password) {
            # Generated up front so it can be shown as the prompt default; a typed value overrides it.
            $password = New-RandomPassword
            $generated = $true
            $secure = Read-Host "  Password [$password]" -AsSecureString
            $typed = [System.Net.NetworkCredential]::new("", $secure).Password
            if ($typed) {
                $password = $typed
                $generated = $false
            }
        }
        Write-Host ""
    }
    if (-not $username) { $username = $DefaultUser }
    if (-not $password) {
        $password = New-RandomPassword
        $generated = $true
    }
    [Environment]::SetEnvironmentVariable($UserVar, $username)
    [Environment]::SetEnvironmentVariable($PassVar, $password)
    return $generated
}

$adminPasswordGenerated = Get-AccountCredentials -Label "admin who signs into the Control Plane console and the Data Plane's Admin Console" `
    -DefaultUser "admin" -UserVar "ADMIN_USERNAME" -PassVar "ADMIN_PASSWORD"
$ADMIN_USERNAME = $env:ADMIN_USERNAME
$ADMIN_PASSWORD = $env:ADMIN_PASSWORD

Set-ConsoleUrls

# Invoke-PlaneSetup runs one plane's own setup script from that plane's directory with the given
# account. Each of those scripts removes ADMIN_USERNAME and ADMIN_PASSWORD from the environment
# when it finishes, so they are set again before every call rather than once above.
function Invoke-PlaneSetup {
    param([string]$Directory, [string]$Script, [string]$Username, [string]$Password)

    $env:ADMIN_USERNAME = $Username
    $env:ADMIN_PASSWORD = $Password
    Push-Location (Join-Path $SCRIPT_DIR $Directory)
    try {
        & (Join-Path (Get-Location) $Script)
        if ($LASTEXITCODE -ne 0) { throw "$Directory/$Script failed with exit code $LASTEXITCODE" }
    }
    finally {
        Pop-Location
    }
}

# The Control Plane registers the managed Data Plane as a gateway with a key generated here, and the
# Data Plane trusts that key's digest, so the link needs no key committed to the repository.
New-GatewayKey
Set-GatewayKeyTrust

Write-Host ""
Write-Host "Setting up the managed Data Plane..."
Invoke-PlaneSetup -Directory "dp" -Script "setup.ps1" -Username $ADMIN_USERNAME -Password $ADMIN_PASSWORD

# Share the Data Plane's TLS certificate with the Control Plane before its setup runs, so the setup
# finds it already present and generates none of its own: both then present the identical
# certificate. The Control Plane's own signing keys stay its own, since it trusts the Data Plane's
# keys through its JWKS endpoint rather than signing in their place.
Write-Host ""
Write-Host "Sharing the Data Plane's TLS certificate with the Control Plane..."
$cpCerts = Join-Path "cp" "config/certs"
New-Item -ItemType Directory -Force -Path $cpCerts | Out-Null
foreach ($file in @("server.cert", "server.key")) {
    Copy-Item -LiteralPath (Join-Path "dp/config/certs" $file) -Destination $cpCerts -Force
}
Set-DpCaCertificate

Write-Host ""
Write-Host "Setting up the Control Plane, and registering the managed Data Plane as its gateway..."
# The Control Plane's bootstrap creates the default project and registers the managed Data Plane.
Invoke-PlaneSetup -Directory "cp" -Script "setup-cp.ps1" -Username $ADMIN_USERNAME -Password $ADMIN_PASSWORD

New-Item -ItemType File -Force -Path ".quickstart-setup-done" | Out-Null

Write-Host ""
Write-Host "[OK] Setup complete. Run .\start.ps1 to start the quickstart." -ForegroundColor Green
Write-Host ""
Write-Host "  Accounts:"
Write-Host "    admin (signs into the Control Plane console and the Data Plane's Admin Console)"
Write-Host "      Username: $ADMIN_USERNAME"
if ($adminPasswordGenerated) { Write-Host "      Password: $ADMIN_PASSWORD (generated)" }
