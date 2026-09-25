param(
  [switch]$RefreshWikimedia,
  [switch]$ArchivesOnly
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$EnvFile = Join-Path $Root '.env'
$Resolver = "import path from 'node:path'; import {pathToFileURL} from 'node:url'; const root=process.argv[1]; const env=await import(pathToFileURL(path.join(root,'build','tools','lib','env.mjs'))); process.stdout.write(env.resolveEnvFile(root) || '');"
$ResolvedEnvFile = & node --input-type=module -e $Resolver $Root
if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the configured environment source through build/tools/lib/env.mjs' }
if (-not [string]::IsNullOrWhiteSpace([string]$ResolvedEnvFile)) { $EnvFile = [string]$ResolvedEnvFile }
if (-not (Test-Path $EnvFile)) { Copy-Item (Join-Path $Root '.env.example') $EnvFile }
$Text = Get-Content $EnvFile -Raw

function Set-EnvValue([string]$Name, [string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return }
  $script:Text = if ($script:Text -match "(?m)^$([regex]::Escape($Name))=") {
    [regex]::Replace($script:Text, "(?m)^$([regex]::Escape($Name))=.*$", "$Name=$Value")
  } else {
    $script:Text.TrimEnd() + "`r`n$Name=$Value`r`n"
  }
}

function Read-Secret([string]$Prompt) {
  $Secure = Read-Host $Prompt -AsSecureString
  $Pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($Pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Pointer) }
}

function Current-EnvValue([string]$Name) {
  $Match = [regex]::Match($script:Text, "(?m)^$([regex]::Escape($Name))=(.*)$")
  if (-not $Match.Success) { return '' }
  $Value = $Match.Groups[1].Value.Trim()
  if ($Value -match '^PENDING') { return '' }
  return $Value
}

function Ensure-Secret([string]$Name, [string]$Prompt, [bool]$Optional = $false, [bool]$Force = $false) {
  if (-not $Force -and (Current-EnvValue $Name)) {
    Write-Host "$Name already configured; value not displayed."
    return
  }
  $Value = Read-Secret "$Prompt$(if ($Optional) {' (optional; press Enter to skip)'} else {''})"
  if (-not $Optional -and [string]::IsNullOrWhiteSpace($Value)) { throw "$Name is required." }
  Set-EnvValue $Name $Value
}

function Ensure-Text([string]$Name, [string]$Prompt, [bool]$Optional = $false, [bool]$Force = $false) {
  if (-not $Force -and (Current-EnvValue $Name)) {
    Write-Host "$Name already configured; value not displayed."
    return
  }
  $Value = Read-Host "$Prompt$(if ($Optional) {' (optional; press Enter to skip)'} else {''})"
  if (-not $Optional -and [string]::IsNullOrWhiteSpace($Value)) { throw "$Name is required." }
  Set-EnvValue $Name $Value
}

if (-not $ArchivesOnly) {
  Ensure-Secret 'AI33_API_KEY' 'AI33 API key'
  Ensure-Text 'AI33_GPT_IMAGE_MODEL_ID' 'Exact GPT Image 2 model id returned by AI33 /v1i/models' $true
  Ensure-Text 'DOCUMENTARY_USER_AGENT' 'Wikimedia User-Agent including a real contact URL, email, or wiki username'
  Ensure-Text 'WIKIMEDIA_CLIENT_ID' 'Wikimedia OAuth client application key' $false $RefreshWikimedia
  Ensure-Secret 'WIKIMEDIA_CLIENT_SECRET' 'Wikimedia OAuth client application secret' $false $RefreshWikimedia
  Ensure-Secret 'WIKIMEDIA_ACCESS_TOKEN' 'Wikimedia OAuth access token' $false $RefreshWikimedia
  Ensure-Secret 'WIKIMEDIA_REFRESH_TOKEN' 'Wikimedia OAuth refresh token' $true $RefreshWikimedia
  Ensure-Secret 'EUROPEANA_API_KEY' 'Europeana API key'
  Ensure-Secret 'DATA_GOV_API_KEY' 'api.data.gov key for Smithsonian Open Access'
}

Ensure-Secret 'DPLA_API_KEY' 'DPLA API key'
Ensure-Secret 'NARA_API_KEY' 'NARA Catalog API key from the NARA Catalog team' $true
Ensure-Secret 'TROVE_API_KEY' 'Trove API v3 key' $true
Set-Content -LiteralPath $EnvFile -Value $Text -NoNewline
Write-Host 'Credentials saved to the resolved environment source. Values were not printed; channel projects read through their engine pointer.'
