# Builds PIXELTube.apk without Gradle (aapt2 + javac + d8 + apksigner).
# Requires: JDK 17 (JAVA_HOME) and Android SDK platform 34 + build-tools 34.0.0.
param(
  [string]$SdkRoot = $env:ANDROID_SDK_ROOT,
  [string]$JdkHome = $env:JAVA_HOME,
  [string]$OutFile = ""
)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

if (-not $SdkRoot) { $SdkRoot = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
if (-not $JdkHome) {
  $JdkHome = (Get-ChildItem "C:\Program Files\Microsoft" -Directory -Filter "jdk-17*" -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
}
if (-not $JdkHome -or -not (Test-Path (Join-Path $JdkHome "bin\javac.exe"))) { throw "Set JAVA_HOME to a JDK 17 install." }
$env:JAVA_HOME = $JdkHome

$androidJar = Join-Path $SdkRoot "platforms\android-34\android.jar"
$buildTools = Join-Path $SdkRoot "build-tools\34.0.0"
if (-not (Test-Path $androidJar)) { throw "Missing $androidJar. Install platforms;android-34 with sdkmanager." }
if (-not (Test-Path (Join-Path $buildTools "aapt2.exe"))) { throw "Missing build-tools;34.0.0." }

$build = Join-Path $root "build"
Remove-Item $build -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $build | Out-Null
$resZip = Join-Path $build "res.zip"
$base = Join-Path $build "base.apk"
$obj = Join-Path $build "obj"
$dex = Join-Path $build "dex"
New-Item -ItemType Directory -Force $obj, $dex | Out-Null

Write-Host "Compiling resources..."
& (Join-Path $buildTools "aapt2.exe") compile --dir (Join-Path $root "res") -o $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "Linking resources..."
& (Join-Path $buildTools "aapt2.exe") link -o $base -I $androidJar --manifest (Join-Path $root "AndroidManifest.xml") -R $resZip --auto-add-overlay --min-sdk-version 24 --target-sdk-version 34
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "Compiling Java..."
$sources = Get-ChildItem (Join-Path $root "src") -Recurse -Filter *.java | ForEach-Object { $_.FullName }
& (Join-Path $JdkHome "bin\javac.exe") -source 8 -target 8 -encoding UTF-8 -classpath $androidJar -d $obj $sources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "Dexing..."
$classes = Get-ChildItem $obj -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& (Join-Path $buildTools "d8.bat") --lib $androidJar --min-api 24 --output $dex $classes
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "Adding classes.dex..."
& python -c "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1], 'a', zipfile.ZIP_DEFLATED); z.write(sys.argv[2], 'classes.dex'); z.close()" $base (Join-Path $dex "classes.dex")
if ($LASTEXITCODE -ne 0) { throw "adding classes.dex failed" }

$aligned = Join-Path $build "aligned.apk"
& (Join-Path $buildTools "zipalign.exe") -f 4 $base $aligned
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

$keystore = Join-Path $root "signing\pixeltube.keystore"
if (-not (Test-Path $keystore)) {
  New-Item -ItemType Directory -Force (Split-Path $keystore) | Out-Null
  & (Join-Path $JdkHome "bin\keytool.exe") -genkeypair -keystore $keystore -alias pixeltube -keyalg RSA -keysize 2048 -validity 10000 -storepass pixeltube -keypass pixeltube -dname "CN=PIXELTube, OU=PIXLECT Studios, O=PIXLECT, L=Internet, C=US"
  if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

$apk = Join-Path $build "PIXELTube.apk"
Write-Host "Signing..."
& (Join-Path $buildTools "apksigner.bat") sign --ks $keystore --ks-key-alias pixeltube --ks-pass pass:pixeltube --key-pass pass:pixeltube --out $apk $aligned
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }
& (Join-Path $buildTools "apksigner.bat") verify --print-certs $apk | Select-Object -First 6
if ($LASTEXITCODE -ne 0) { throw "apk verification failed" }

if (-not $OutFile) { $OutFile = Join-Path (Split-Path $root -Parent) "dist\PIXELTube.apk" }
New-Item -ItemType Directory -Force (Split-Path $OutFile) | Out-Null
Copy-Item $apk $OutFile -Force
$info = Get-Item $OutFile
Write-Host ("APK ready: {0} ({1:N1} MB)" -f $info.FullName, ($info.Length / 1MB))