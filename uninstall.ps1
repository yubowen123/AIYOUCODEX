[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Get-Setting([string]$Name, [string]$DefaultValue) {
  $value = [Environment]::GetEnvironmentVariable($Name)
  if ([string]::IsNullOrWhiteSpace($value)) { return $DefaultValue }
  return $value
}

# Resolve explicit paths before consulting shell folders. An isolated or new
# profile may not have a Start Menu or AppData directory on disk yet.
function Get-ProfileDirectory([string]$Setting, [string]$Folder, [string]$Child = "") {
  $configured = Get-Setting $Setting ""
  if ($configured) { return $configured }
  $baseDirectory = [Environment]::GetFolderPath($Folder, [Environment+SpecialFolderOption]::DoNotVerify)
  if ([string]::IsNullOrWhiteSpace($baseDirectory)) { throw "Cannot resolve $Folder. Set $Setting explicitly." }
  if ($Child) { return Join-Path $baseDirectory $Child }
  return $baseDirectory
}

$localAppData = [Environment]::GetFolderPath("LocalApplicationData", [Environment+SpecialFolderOption]::DoNotVerify)
if ([string]::IsNullOrWhiteSpace($localAppData)) { $localAppData = $env:LOCALAPPDATA }
if ([string]::IsNullOrWhiteSpace($localAppData)) { throw "Cannot resolve LocalApplicationData safely." }
$installDir = Get-Setting "CODEX_SIDEBAR_INSTALL_DIR" (Join-Path $localAppData "Codex Sidebar Enhancer")
$logsDir = Get-Setting "CODEX_SIDEBAR_LOGS_DIR" (Join-Path $localAppData "CodexSidebarEnhancer\Logs")
$startupDir = Get-ProfileDirectory "CODEX_SIDEBAR_STARTUP_DIR" "Startup"
$startMenuDir = Get-ProfileDirectory "CODEX_SIDEBAR_START_MENU_DIR" "Programs" "AIYOUcodex"
$legacyStartMenuDir = Get-ProfileDirectory "CODEX_SIDEBAR_LEGACY_START_MENU_DIR" "Programs" "Codex Sidebar Enhancer"
$fullInstallDir = [IO.Path]::GetFullPath($installDir)
$root = [IO.Path]::GetPathRoot($fullInstallDir)
if ($fullInstallDir -eq $root -or $fullInstallDir -eq [IO.Path]::GetFullPath($localAppData)) {
  throw "Unsafe install directory: $fullInstallDir"
}

$injectorPath = Join-Path $fullInstallDir "scripts\runtime.mjs"
$legacyMarker = Join-Path $fullInstallDir ".legacy-taskboard-disabled.json"
try {
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($injectorPath, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
} catch {}

if (Test-Path -LiteralPath $legacyMarker -PathType Leaf) {
  try {
    $entries = @(Get-Content -LiteralPath $legacyMarker -Raw -Encoding UTF8 | ConvertFrom-Json)
    foreach ($entry in $entries) {
      if ($entry.original -and $entry.disabled -and (Test-Path -LiteralPath $entry.disabled -PathType Leaf)) {
        Move-Item -LiteralPath $entry.disabled -Destination $entry.original -Force
      }
    }
  } catch {}
}

$hookSetup = Join-Path $fullInstallDir "scripts\setup-efficiency-hooks.mjs"
if (Test-Path -LiteralPath $hookSetup -PathType Leaf) {
  try {
    $runtimeConfig = Get-Content -LiteralPath (Join-Path $fullInstallDir "windows\config.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    $conversationCodexHome = Get-ProfileDirectory "CODEX_HOME" "UserProfile" ".codex"
    & $runtimeConfig.nodePath $hookSetup --remove --apply --config (Join-Path $conversationCodexHome "hooks.json")
    if ($LASTEXITCODE -ne 0) { Write-Warning "Review AIYOUCODEX handlers in native /hooks." }
    $pluginSetup = Join-Path $fullInstallDir "scripts\install-bundled-plugins.mjs"
    if (Test-Path -LiteralPath $pluginSetup -PathType Leaf) {
      & $runtimeConfig.nodePath $pluginSetup --remove
      if ($LASTEXITCODE -ne 0) { Write-Warning "Review bundled plugin registration in native Plugins." }
    }
  } catch { Write-Warning "Could not remove AIYOUCODEX hook handlers; review native /hooks." }
}

$skillSetup = Join-Path $fullInstallDir "scripts\install-standard-skills.mjs"
if (Test-Path -LiteralPath $skillSetup -PathType Leaf) {
  try {
    $runtimeConfig = Get-Content -LiteralPath (Join-Path $fullInstallDir "windows\config.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    & $runtimeConfig.nodePath $skillSetup --uninstall
    if ($LASTEXITCODE -ne 0) { Write-Warning "Could not remove the 3D preview skill. Review .agents/skills." }
  } catch { Write-Warning "The 3D preview skill was preserved. Review .agents/skills." }
}

$targets = @(
  (Join-Path $startupDir "AIYOUcodex.lnk"),
  (Join-Path $startMenuDir "AIYOUcodex.lnk"),
  (Join-Path $startupDir "Codex Sidebar Enhancer.lnk"),
  (Join-Path $startMenuDir "Codex Sidebar Enhancer.lnk"),
  (Join-Path $legacyStartMenuDir "Codex Sidebar Enhancer.lnk"),
  $fullInstallDir,
  $logsDir
) | Select-Object -Unique
foreach ($target in $targets) {
  if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
}
if (Test-Path -LiteralPath $startMenuDir -PathType Container) {
  if (-not (Get-ChildItem -LiteralPath $startMenuDir -Force | Select-Object -First 1)) {
    Remove-Item -LiteralPath $startMenuDir -Force
  }
}
if (Test-Path -LiteralPath $legacyStartMenuDir -PathType Container) {
  if (-not (Get-ChildItem -LiteralPath $legacyStartMenuDir -Force | Select-Object -First 1)) {
    Remove-Item -LiteralPath $legacyStartMenuDir -Force
  }
}

Write-Output "AIYOUcodex uninstalled from Windows."
