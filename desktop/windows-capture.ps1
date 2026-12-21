$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Studio -Name Dpi -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr SetThreadDpiAwarenessContext(System.IntPtr value);
"@
# Only this isolated helper thread switches to physical pixel coordinates.
$prior = [Studio.Dpi]::SetThreadDpiAwarenessContext([IntPtr](-4))
if ($prior -eq [IntPtr]::Zero) { throw 'DPI context unavailable' }
try {
    $target = $env:STUDIO_SCREEN_RECT | ConvertFrom-Json
    $matchesTarget = @([System.Windows.Forms.Screen]::AllScreens | Where-Object {
        $rect = $_.Bounds
        [math]::Abs($rect.X - $target.x) -le 2 -and [math]::Abs($rect.Y - $target.y) -le 2 -and
        [math]::Abs($rect.Width - $target.width) -le 2 -and [math]::Abs($rect.Height - $target.height) -le 2
    })
    if ($matchesTarget.Count -ne 1) { throw 'No unique screen' }
    $bounds = $matchesTarget[0].Bounds
    $left = $bounds.X + [int]$target.left
    $top = $bounds.Y + [int]$target.top
    $width = [Math]::Min([int]$target.cropWidth, [int]($bounds.Right - $left))
    $height = [Math]::Min([int]$target.cropHeight, [int]($bounds.Bottom - $top))
    if ($left -lt $bounds.X -or $top -lt $bounds.Y -or $width -lt 1 -or $height -lt 1) { throw 'Invalid bounds' }
    $bitmap = [System.Drawing.Bitmap]::new($width, $height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try { $graphics.CopyFromScreen($left, $top, 0, 0, $bitmap.Size) }
        finally { $graphics.Dispose() }
        $bitmap.Save($env:STUDIO_SCREEN_FILE, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $bitmap.Dispose() }
} finally { [void][Studio.Dpi]::SetThreadDpiAwarenessContext($prior) }
