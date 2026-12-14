# Windows PowerShell 5.1. The cropped PNG travels through stdin only.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Wait-WinRT($Operation, [Type]$ResultType) {
    $task = $script:asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    return $task.GetAwaiter().GetResult()
}

$memory = $stream = $bitmap = $null
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    $memory = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsStream($memory)
    [Console]::OpenStandardInput().CopyTo($stream)
    $stream.Flush()
    $memory.Seek(0)
    $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($memory)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Wait-WinRT ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $languages = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
    $candidates = @()
    foreach ($prefix in @('zh', 'en')) {
        $language = $languages | Where-Object { $_.LanguageTag -like "$prefix*" } | Select-Object -First 1
        if ($language) {
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
            if ($null -ne $engine) { $candidates += $engine }
        }
    }
    # Prefer installed CJK recognition for mixed text. For Latin screenshots
    # use English recognition even if the system display language is Chinese.
    $text = ''
    foreach ($engine in $candidates) {
        $result = Wait-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $value = (($result.Lines | ForEach-Object { $_.Text }) -join "`r`n").Trim()
        if (-not $value) { continue }
        $text = $value -replace '(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])', ''
        if ($text -match '[\u3400-\u9fff]') { break }
    }
    if (-not $candidates.Count) { throw 'No available OCR languages.' }
    $response = @{ok=$true; text=$text}
} catch {
    $response = @{ok=$false; error='无法识别。请在 Windows 语言设置中安装中文或英文的文字识别组件，再重试。'}
} finally {
    if ($bitmap) { $bitmap.Dispose() }
    if ($stream) { $stream.Dispose() }
    elseif ($memory) { $memory.Dispose() }
}
$data = [Text.Encoding]::UTF8.GetBytes(($response | ConvertTo-Json -Compress))
[Console]::OpenStandardOutput().Write($data, 0, $data.Length)
