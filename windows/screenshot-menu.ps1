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
try {
  $capture = $menu.Items.Add("截图并复制（区域、窗口或全屏）")
  $capture.add_Click({ Open-ScreenshotTool })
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
    if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne "STA" -or $menu.Items.Count -ne 1 -or -not $tray.Icon) {
      throw "Screenshot tray setup did not succeed."
    }
    [pscustomobject]@{ ok = $true; menuItems = $menu.Items.Count; captureInvoked = $false } | ConvertTo-Json -Compress
    return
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
  $tray.Visible = $false
  $timer.Dispose()
  $tray.Dispose()
  $menu.Dispose()
}
