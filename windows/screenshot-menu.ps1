[CmdletBinding()]
param([int]$OwnerProcessId, [switch]$SelfTest, [switch]$ShortcutStatus, [switch]$ConfigureShortcut,
      [switch]$CaptureRegion, [string]$NodePath)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Import-ScreenshotShortcut {
  Add-Type -Path (Join-Path $PSScriptRoot "ScreenshotShortcut.cs") -ReferencedAssemblies @("System.dll", "System.Windows.Forms.dll", "System.Drawing.dll")
}

if ($ShortcutStatus -or $ConfigureShortcut -or $CaptureRegion) {
  if (($ShortcutStatus -and $ConfigureShortcut) -or ($CaptureRegion -and ($ShortcutStatus -or $ConfigureShortcut))) {
    throw "Specify one screenshot operation."
  }
  Import-ScreenshotShortcut
  if ($CaptureRegion) {
    $state = [Aiyou.ScreenshotShortcut]::CaptureRegion($PSScriptRoot)
  } else {
    $state = [Aiyou.ScreenshotShortcut]::Query($PSScriptRoot, $ConfigureShortcut.IsPresent)
  }
  $bytes = [Text.Encoding]::UTF8.GetBytes(($state | ConvertTo-Json -Compress) + "`n")
  [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
  return
}

function Open-SystemScreenshotTool {
  try {
    Start-Process -FilePath "ms-screenclip:" -ErrorAction Stop
  } catch {
    try {
      Start-Process -FilePath (Join-Path $env:SystemRoot "System32\SnippingTool.exe") -ErrorAction Stop
    } catch {
      [Windows.Forms.MessageBox]::Show("请从开始菜单打开 Windows 截图工具，或按 Win+Shift+S。", "AIYOUcodex 截图") | Out-Null
    }
  }
}

# Keep the system picker usable even if an older install lacks editor assets.
$editorReady = $false
try {
  Add-Type -Path (Join-Path $PSScriptRoot "ScreenshotEditor.cs") -ReferencedAssemblies @(
    "System.dll", "System.Core.dll", "System.Windows.Forms.dll", "System.Drawing.dll", "System.Web.Extensions.dll")
  [Aiyou.ScreenshotEditor]::EnableDpiAwareness()
  $editorReady = $true
} catch {
  if ($SelfTest) { throw }
  Write-Warning "AIYOUcodex screenshot editor unavailable: $($_.Exception.Message)"
}

function Open-ScreenshotTool {
  if ($editorReady) {
    try {
      [Aiyou.ScreenshotEditor]::Open($PSScriptRoot, $NodePath)
      return
    } catch {
      Write-Warning "AIYOUcodex screenshot editor could not start."
    }
  }
  Open-SystemScreenshotTool
}

$menu = New-Object Windows.Forms.ContextMenuStrip
$tray = New-Object Windows.Forms.NotifyIcon
$timer = New-Object Windows.Forms.Timer
$shortcut = $null
try {
  $capture = $menu.Items.Add("区域截图与标注")
  $capture.add_Click({ Open-ScreenshotTool })
  $system = $menu.Items.Add("系统截图工具（区域、窗口或全屏）")
  $system.add_Click({ Open-SystemScreenshotTool })
  $configure = $menu.Items.Add("配置截图快捷键…")
  $tray.add_MouseClick({
    param($sender, $eventArgs)
    if ($eventArgs.Button -eq [Windows.Forms.MouseButtons]::Left) { Open-ScreenshotTool }
  })
  $tray.ContextMenuStrip = $menu
  $tray.Text = "AIYOUcodex 截图"
  $tray.Icon = [Drawing.SystemIcons]::Application
  try {
    $snippingIcon = [Drawing.Icon]::ExtractAssociatedIcon((Join-Path $env:SystemRoot "System32\SnippingTool.exe"))
    if ($snippingIcon) { $tray.Icon = $snippingIcon }
  } catch {}

  if ($SelfTest) {
    Import-ScreenshotShortcut
    [Aiyou.ScreenshotEditor]::SelfTest()
    $null = [scriptblock]::Create([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ScreenshotOcr.ps1')))
    $validShortcut = [Aiyou.ScreenshotShortcut]::IsSupported("Control, Shift, S")
    $reservedShortcut = [Aiyou.ScreenshotShortcut]::IsSupported("Control, F12")
    if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne "STA" -or $menu.Items.Count -ne 3 -or -not $tray.Icon -or -not $validShortcut -or $reservedShortcut) {
      throw "Screenshot tray setup did not succeed."
    }
    [pscustomobject]@{ ok = $true; menuItems = $menu.Items.Count; captureInvoked = $false } | ConvertTo-Json -Compress
    return
  }

  try {
    Import-ScreenshotShortcut
    $shortcut = [Aiyou.ScreenshotShortcut]::new($PSScriptRoot)
    $configure.Text = $shortcut.MenuText
    $shortcut.add_Pressed({ Open-ScreenshotTool })
    $shortcut.add_Configured({ $configure.Text = $shortcut.MenuText })
    $configure.add_Click({ $shortcut.Configure() })
  } catch {
    $configure.Enabled = $false
    Write-Warning "AIYOUcodex screenshot shortcut registration could not start: $($_.Exception.Message)"
  }

  $owner = [Diagnostics.Process]::GetProcessById($OwnerProcessId)
  if (-not $NodePath) {
    try { $NodePath = $owner.MainModule.FileName } catch { $NodePath = "" }
  }
  $inputStream = [Console]::OpenStandardInput()
  $shutdown = $inputStream.ReadAsync((New-Object byte[] 1), 0, 1)
  $timer.Interval = 1000
  $timer.add_Tick({
    if ($owner.HasExited -or $shutdown.IsCompleted) { [Windows.Forms.Application]::ExitThread() }
  })
  if (-not $owner.HasExited) {
    $tray.Visible = $true
    $timer.Start()
    [Windows.Forms.Application]::Run()
  }
} finally {
  if ($shortcut) { $shortcut.Dispose() }
  $tray.Visible = $false
  $timer.Dispose()
  $tray.Dispose()
  $menu.Dispose()
}
