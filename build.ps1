$ErrorActionPreference = "Stop"
Push-Location -LiteralPath $PSScriptRoot
try {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
    $compiler = Join-Path $framework 'csc.exe'
    Add-Type -AssemblyName System.Drawing
    $bmp = [Drawing.Bitmap]::new(64,64)
    $canvas = [Drawing.Graphics]::FromImage($bmp)
    $canvas.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $canvas.Clear([Drawing.Color]::FromArgb(16,65,64))
    $pen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(110,230,194),3.5)
    $pen.LineJoin = [Drawing.Drawing2D.LineJoin]::Round
    $canvas.DrawPolygon($pen, [Drawing.Point[]]@([Drawing.Point]::new(7,21),[Drawing.Point]::new(32,10),[Drawing.Point]::new(57,21),[Drawing.Point]::new(32,32)))
    foreach($y in @(31,41)) {
        $canvas.DrawLines($pen, [Drawing.Point[]]@([Drawing.Point]::new(7,$y),[Drawing.Point]::new(32,($y+11)),[Drawing.Point]::new(57,$y)))
    }
    $icon=[Drawing.Icon]::FromHandle($bmp.GetHicon())
    $stream=[IO.File]::Create((Join-Path $PSScriptRoot 'app.ico'))
    $icon.Save($stream)
    $stream.Dispose()
    $icon.Dispose()
    $pen.Dispose()
    $canvas.Dispose()
    $bmp.Dispose()
    $refs = @('WPF\PresentationFramework.dll','WPF\PresentationCore.dll','WPF\WindowsBase.dll','System.Xaml.dll','System.Web.Extensions.dll','System.Drawing.dll','System.Windows.Forms.dll') | ForEach-Object { '/r:'+(Join-Path $framework $_) }
    $output = if (Test-Path -LiteralPath '.\personal.mode') { 'MaterialsDaily.exe' } else { 'LabPapers.exe' }
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /nowarn:0649 /win32icon:app.ico "/out:$output" @refs Desktop.cs Settings.cs Scheduler.cs
    if ($LASTEXITCODE -ne 0) {throw 'Desktop build failed'}
} finally {
    Pop-Location
}
