Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$public = Join-Path $root 'public'
New-Item -ItemType Directory -Force -Path $public | Out-Null

function New-RekhaIcon {
    param(
        [Parameter(Mandatory = $true)][int]$Size,
        [Parameter(Mandatory = $true)][string]$Path
    )

    $bitmap = New-Object System.Drawing.Bitmap $Size, $Size
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $scale = $Size / 512.0
    $graphics.ScaleTransform($scale, $scale)

    $bounds = New-Object System.Drawing.Rectangle 0, 0, 512, 512
    $background = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $bounds,
        [System.Drawing.Color]::FromArgb(18, 27, 36),
        [System.Drawing.Color]::FromArgb(6, 10, 14),
        45
    )
    $graphics.FillRectangle($background, $bounds)

    $gridPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(16, 61, 220, 151), 1)
    foreach ($coordinate in @(128, 256, 384)) {
        $graphics.DrawLine($gridPen, 56, $coordinate, 456, $coordinate)
        $graphics.DrawLine($gridPen, $coordinate, 56, $coordinate, 456)
    }

    $up = [System.Drawing.Color]::FromArgb(61, 220, 151)
    $down = [System.Drawing.Color]::FromArgb(248, 113, 113)
    $white = [System.Drawing.Color]::FromArgb(230, 237, 243)

    function Draw-Candle {
        param(
            [int]$X,
            [int]$WickTop,
            [int]$WickBottom,
            [int]$BodyTop,
            [int]$BodyHeight,
            [System.Drawing.Color]$Color
        )
        $wickPen = New-Object System.Drawing.Pen($Color, 9)
        $wickPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $wickPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        $graphics.DrawLine($wickPen, $X + 22, $WickTop, $X + 22, $WickBottom)
        $bodyBrush = New-Object System.Drawing.SolidBrush($Color)
        $graphics.FillRectangle($bodyBrush, $X, $BodyTop, 44, $BodyHeight)
        $wickPen.Dispose()
        $bodyBrush.Dispose()
    }

    Draw-Candle -X 142 -WickTop 300 -WickBottom 420 -BodyTop 342 -BodyHeight 54 -Color $down
    Draw-Candle -X 235 -WickTop 232 -WickBottom 392 -BodyTop 278 -BodyHeight 76 -Color $up
    Draw-Candle -X 328 -WickTop 160 -WickBottom 318 -BodyTop 202 -BodyHeight 82 -Color $up

    $glowPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(46, 61, 220, 151), 22)
    $glowPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $glowPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $graphics.DrawLine($glowPen, 100, 404, 408, 146)
    $glowPen.Dispose()

    $trendPen = New-Object System.Drawing.Pen($white, 8)
    $trendPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $trendPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $graphics.DrawLine($trendPen, 100, 404, 408, 146)

    $arrowPen = New-Object System.Drawing.Pen($white, 8)
    $arrowPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $arrowPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $graphics.DrawLine($arrowPen, 408, 146, 360, 153)
    $graphics.DrawLine($arrowPen, 408, 146, 395, 192)
    $trendPen.Dispose()
    $arrowPen.Dispose()

    $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(240, 61, 220, 151))
    $graphics.FillEllipse($dotBrush, 92, 396, 16, 16)
    $dotBrush.Dispose()

    $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)

    $gridPen.Dispose()
    $background.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
}

New-RekhaIcon -Size 512 -Path (Join-Path $public 'icon-512.png')
New-RekhaIcon -Size 512 -Path (Join-Path $public 'icon-maskable-512.png')
New-RekhaIcon -Size 192 -Path (Join-Path $public 'icon-192.png')
New-RekhaIcon -Size 180 -Path (Join-Path $public 'apple-touch-icon.png')

Write-Host 'Rekha icons written to public/'
