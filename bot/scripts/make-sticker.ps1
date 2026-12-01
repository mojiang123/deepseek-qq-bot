param(
  [Parameter(Mandatory=$true)][string]$In,
  [Parameter(Mandatory=$true)][string]$Out,
  [int]$Size = 420,
  [double]$CutBottom = 0.12
)

$ErrorActionPreference = 'Stop'

# PowerShell 调 GDI+ 的重载解析经常选错，干脆用 C# 写死
$code = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

public static class StickerTool
{
    public static void Make(string srcPath, string dstPath, int size, double cutBottom)
    {
        using (var img = Image.FromFile(srcPath))
        {
            int w = img.Width;
            int h = img.Height;
            int keepH = (int)Math.Round(h * (1 - cutBottom));
            int side = Math.Min(w, keepH);
            int sx = (w - side) / 2;
            int sy = (keepH - side) / 2;

            using (var bmp = new Bitmap(size, size))
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.SmoothingMode = SmoothingMode.HighQuality;
                    g.Clear(Color.White);
                    g.DrawImage(img,
                        new Rectangle(0, 0, size, size),
                        new Rectangle(sx, sy, side, side),
                        GraphicsUnit.Pixel);
                }
                bmp.Save(dstPath, ImageFormat.Png);
            }
        }
    }
}
'@

Add-Type -TypeDefinition $code -ReferencedAssemblies 'System.Drawing' -Language CSharp

[StickerTool]::Make($In, $Out, $Size, $CutBottom)

$f = Get-Item $Out
"OK {0}x{0} {1:N0}KB" -f $Size, ($f.Length / 1KB)
