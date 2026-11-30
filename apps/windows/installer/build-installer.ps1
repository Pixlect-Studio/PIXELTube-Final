# Compiles PIXELTube-Setup.exe with the .NET Framework C# compiler.
# The installer embeds PIXELTube.exe and needs no admin rights.
param(
  [string]$Payload = "",
  [string]$OutFile = ""
)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$apps = Split-Path $root -Parent

if (-not $Payload) { $Payload = Join-Path $apps "build\dist\PIXELTube.exe" }
if (-not $OutFile) { $OutFile = Join-Path (Split-Path $apps -Parent) "dist\PIXELTube-Setup.exe" }
if (-not (Test-Path $Payload)) { throw "Missing launcher: $Payload. Build it with PyInstaller first." }

$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe" }
if (-not (Test-Path $csc)) { throw "csc.exe not found (.NET Framework 4.x is required)." }

New-Item -ItemType Directory -Force (Split-Path $OutFile) | Out-Null
$ico = Join-Path $apps "pixeltube.ico"
$manifest = Join-Path $root "setup.manifest"
& $csc /nologo /target:winexe /platform:anycpu /optimize+ /win32icon:$ico /win32manifest:$manifest /r:System.Windows.Forms.dll /r:System.Drawing.dll /resource:$Payload,PIXELTube.payload /out:$OutFile (Join-Path $root "Setup.cs")
if ($LASTEXITCODE -ne 0) { throw "csc failed" }

$info = Get-Item $OutFile
Write-Host ("Installer ready: {0} ({1:N1} MB)" -f $info.FullName, ($info.Length / 1MB))
