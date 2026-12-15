$ErrorActionPreference = "Continue"
# 手工编译「纲」安卓端（不用 Gradle，只用 aapt2 + javac + d8 + apksigner）

$APP  = $PSScriptRoot
$ROOT = Split-Path -Parent $APP
$OUT  = Join-Path $APP "build"
$WORK = Join-Path $env:TEMP "gang_appbuild"
$SDK  = if ($env:GANG_ANDROID_SDK) { $env:GANG_ANDROID_SDK } else { Join-Path $env:USERPROFILE "gang_android_sdk" }

New-Item -ItemType Directory -Force $OUT, $WORK | Out-Null

$javac     = (Get-ChildItem (Join-Path $SDK "jdk") -Recurse -Filter javac.exe | Select-Object -First 1).FullName
$keytool   = Join-Path (Split-Path $javac) "keytool.exe"
$aapt2     = (Get-ChildItem (Join-Path $SDK "bt") -Recurse -Filter aapt2.exe | Select-Object -First 1).FullName
$d8bat     = (Get-ChildItem (Join-Path $SDK "bt") -Recurse -Filter d8.bat | Select-Object -First 1).FullName
$zipalign  = (Get-ChildItem (Join-Path $SDK "bt") -Recurse -Filter zipalign.exe | Select-Object -First 1).FullName
$apksigner = (Get-ChildItem (Join-Path $SDK "bt") -Recurse -Filter apksigner.bat | Select-Object -First 1).FullName
$androidJar = (Get-ChildItem (Join-Path $SDK "platform") -Recurse -Filter android.jar | Select-Object -First 1).FullName
if (-not $javac -or -not $aapt2 -or -not $androidJar) { throw "SDK 组件不全" }

$env:JAVA_HOME = Split-Path (Split-Path $javac)
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"

Write-Host "[1/6] 同步网页资源"
$www = Join-Path $APP "assets\www"
Remove-Item $www -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $www | Out-Null
Copy-Item "$ROOT\desktop\renderer\index.html" $www -Force
Copy-Item "$ROOT\desktop\renderer\style.css" $www -Force
Copy-Item "$ROOT\desktop\renderer\app.js" $www -Force
Copy-Item "$ROOT\desktop\renderer\merge.js" $www -Force
Copy-Item "$ROOT\desktop\renderer\sync-engine.js" $www -Force

Write-Host "[2/6] 编译资源"
$resZip = Join-Path $WORK "res.zip"
Remove-Item $resZip -ErrorAction SilentlyContinue
& $aapt2 compile --dir (Join-Path $APP "res") -o $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile 失败" }

$gen = Join-Path $WORK "gen"
Remove-Item $gen -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $gen | Out-Null
$baseApk = Join-Path $WORK "base.apk"
Remove-Item $baseApk -ErrorAction SilentlyContinue
& $aapt2 link -o $baseApk --manifest (Join-Path $APP "AndroidManifest.xml") `
    -I $androidJar -R $resZip --auto-add-overlay `
    --java $gen --min-sdk-version 26 --target-sdk-version 33
if ($LASTEXITCODE -ne 0) { throw "aapt2 link 失败" }

Write-Host "[3/6] 编译 Java"
$classes = Join-Path $WORK "classes"
Remove-Item $classes -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $classes | Out-Null
$sources = @(Get-ChildItem (Join-Path $APP "src") -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$sources += @(Get-ChildItem $gen -Recurse -Filter *.java | ForEach-Object { $_.FullName })
& $javac -source 8 -target 8 -encoding UTF-8 -bootclasspath $androidJar -cp $androidJar -d $classes @sources
if ($LASTEXITCODE -ne 0) { throw "javac 失败" }

Write-Host "[4/6] 转 dex"
$dexDir = Join-Path $WORK "dex"
Remove-Item $dexDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $dexDir | Out-Null
$classFiles = Get-ChildItem $classes -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& $d8bat --lib $androidJar --min-api 26 --release --output $dexDir @classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 失败" }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($baseApk, 'Update')
$old = $zip.GetEntry('classes.dex')
if ($old) { $old.Delete() }
$dex = (Get-ChildItem $dexDir -Filter *.dex | Select-Object -First 1).FullName
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $dex, 'classes.dex') | Out-Null

# 网页资源手动塞进 assets/，用正斜杠做条目名（aapt2 在 Windows 上会写成反斜杠）
$assetsRoot = Join-Path $APP "assets"
$prefixLen = $assetsRoot.Length + 1
foreach ($f in Get-ChildItem $assetsRoot -Recurse -File) {
    $rel = $f.FullName.Substring($prefixLen).Replace('\', '/')
    $name = "assets/$rel"
    $e = $zip.GetEntry($name)
    if ($e) { $e.Delete() }
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $name) | Out-Null
}
$zip.Dispose()

Write-Host "[5/6] 对齐签名"
$aligned = Join-Path $WORK "aligned.apk"
Remove-Item $aligned -ErrorAction SilentlyContinue
& $zipalign -f 4 $baseApk $aligned
if ($LASTEXITCODE -ne 0) { throw "zipalign 失败" }

$ks = Join-Path $APP "gang.keystore"
if (-not (Test-Path $ks)) {
    & $keytool -genkeypair -keystore $ks -alias gang -keyalg RSA -keysize 2048 `
        -validity 10000 -storepass gang2026 -keypass gang2026 `
        -dname "CN=Gang" -noprompt 2>&1 | Out-Null
    if (-not (Test-Path $ks)) { throw "keytool 失败" }
}

$final = Join-Path $OUT "gang.apk"
Remove-Item $final -ErrorAction SilentlyContinue
& $apksigner sign --ks $ks --ks-pass pass:gang2026 --key-pass pass:gang2026 --out $final $aligned
if ($LASTEXITCODE -ne 0) { throw "apksigner 失败" }
& $apksigner verify $final | Out-Null

Copy-Item $final (Join-Path $OUT "纲.apk") -Force

Write-Host ""
Write-Host "[6/6] 完成"
Write-Host ("OK -> {0}" -f $final)
Write-Host ("size: {0:N1} KB" -f ((Get-Item $final).Length / 1KB))

