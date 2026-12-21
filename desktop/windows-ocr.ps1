$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 } | Select-Object -First 1
function Await-WinRT($Operation, [Type]$ResultType) {
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    $task.GetAwaiter().GetResult()
}
function Format-StudioOcrLine($line) {
    # Windows inserts a space between every detected word in CJK text.
    # Preserve separators between columns and between distinct numbers.
    if ($line.Text -notmatch '[\u3400-\u9fff]' -or !$line.Words.Count) { return $line.Text }
    $parts = New-Object System.Text.StringBuilder
    $previous = $null
    foreach ($word in $line.Words) {
        if ($previous) {
            $a = $previous.BoundingRect
            $b = $word.BoundingRect
            $gap = $b.X - $a.X - $a.Width
            $height = [Math]::Min($a.Height, $b.Height)
            $digits = $previous.Text -match '^[0-9]+$' -and $word.Text -match '^[0-9]+$'
            $han = $previous.Text -match '[\u3400-\u9fff]$' -and $word.Text -match '^[\u3400-\u9fff]'
            if (!(($digits -or $han) -and $gap -ge -0.25 * $height -and $gap -lt 0.4 * $height)) {
                [void]$parts.Append(' ')
            }
        }
        [void]$parts.Append($word.Text)
        $previous = $word
    }
    return $parts.ToString()
}
$file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:STUDIO_OCR_IMAGE)) ([Windows.Storage.StorageFile])
$stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
    $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
    $limit = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
    $scale = [Math]::Min(1.0, $limit / [Math]::Max($decoder.PixelWidth, $decoder.PixelHeight))
    $transform.ScaledWidth = [Math]::Max(1, [uint32]($decoder.PixelWidth * $scale))
    $transform.ScaledHeight = [Math]::Max(1, [uint32]($decoder.PixelHeight * $scale))
    $bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore, $transform, [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
        $language = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 1
        if (-not $language) { throw 'Windows OCR language pack is unavailable' }
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language) }
        $result = Await-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        @{ text = (($result.Lines | ForEach-Object { Format-StudioOcrLine $_ }) -join "`n"); language = $language.LanguageTag } | ConvertTo-Json -Compress
    } finally { $bitmap.Dispose() }
} finally { $stream.Dispose() }
