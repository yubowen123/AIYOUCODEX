[CmdletBinding()]
param([int]$OwnerProcessId, [switch]$SelfTest)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Open-ScreenshotTool {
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

$menu = New-Object Windows.Forms.ContextMenuStrip
$tray = New-Object Windows.Forms.NotifyIcon
$timer = New-Object Windows.Forms.Timer
$shortcut = $null
try {
  $capture = $menu.Items.Add("截图并复制（区域、窗口或全屏）")
  $capture.add_Click({ Open-ScreenshotTool })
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
    Add-Type -Path (Join-Path $PSScriptRoot "ScreenshotShortcut.cs") -ReferencedAssemblies @("System.Windows.Forms.dll", "System.Drawing.dll")
    $validShortcut = [Aiyou.ScreenshotShortcut]::IsSupported("Control, Shift, S")
    $reservedShortcut = [Aiyou.ScreenshotShortcut]::IsSupported("Control, F12")
    if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne "STA" -or $menu.Items.Count -ne 2 -or -not $tray.Icon -or -not $validShortcut -or $reservedShortcut) {
      throw "Screenshot tray setup did not succeed."
    }
    [pscustomobject]@{ ok = $true; menuItems = $menu.Items.Count; captureInvoked = $false } | ConvertTo-Json -Compress
    return
  }

  try {
    Add-Type -Path (Join-Path $PSScriptRoot "ScreenshotShortcut.cs") -ReferencedAssemblies @("System.Windows.Forms.dll", "System.Drawing.dll")
    $shortcut = New-Object Aiyou.ScreenshotShortcut
    $configure.Text = $shortcut.MenuText
    $shortcut.add_Pressed({ Open-ScreenshotTool })
    $configure.add_Click({
      $shortcut.Configure()
      $configure.Text = $shortcut.MenuText
    })
  } catch {
    $configure.Enabled = $false
    Write-Warning "AIYOUcodex screenshot shortcut registration could not start: $($_.Exception.Message)"
  }

  $owner = [Diagnostics.Process]::GetProcessById($OwnerProcessId)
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
