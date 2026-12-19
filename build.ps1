# 编译 src\*.cs -> bin\*.exe（使用系统自带 .NET Framework 4 的 csc，无需安装 SDK）
# 用法：pwsh -File build.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$fx = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $fx 'csc.exe'
if (-not (Test-Path $csc)) { throw "csc.exe not found: $csc" }
$wpf = Join-Path $fx 'WPF'
$bin = Join-Path $root 'bin'

$specs = @(
  @{ name = 'virtual-cursor'; refs = @('System.Drawing.dll') },
  @{ name = 'preview-host';   refs = @('System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Core.dll') },
  @{ name = 'winnative';      refs = @('System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Core.dll',
                                       (Join-Path $wpf 'UIAutomationClient.dll'),
                                       (Join-Path $wpf 'UIAutomationTypes.dll'),
                                       (Join-Path $wpf 'WindowsBase.dll')) },
  @{ name = 'winenum';        refs = @('System.Core.dll') },
  @{ name = 'wscall';         refs = @('System.Core.dll') },
  @{ name = 'sandboxd';       refs = @('System.Core.dll') }
)

foreach ($s in $specs) {
  $src = Join-Path $root ('src\{0}.cs' -f $s.name)
  $out = Join-Path $bin ('{0}.exe' -f $s.name)
  $cargs = @('/nologo', '/target:exe', '/optimize+')
  foreach ($r in $s.refs) { $cargs += ('/r:' + $r) }
  $cargs += ('/out:' + $out)
  $cargs += $src
  & $csc @cargs
  if ($LASTEXITCODE -ne 0) { throw "compile failed: $($s.name)" }
  Write-Host "built bin\$($s.name).exe"
}
Write-Host 'BUILD OK'