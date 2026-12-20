# Arma la app de práctica para el celular (MidiToDlc Práctica) sin Android Studio ni Gradle:
# javac + d8 + aapt2 + zipalign + apksigner, con el JDK y el SDK en %LOCALAPPDATA%\MidiToDlc-android.
#   .\android\build.ps1            deja el APK en android\build\MidiToDlc-Practica.apk
#   .\android\build.ps1 -Install   además lo instala en el celular conectado por USB
#   .\android\build.ps1 -Debug     versión de prueba, que se puede inspeccionar desde el PC
# Cada versión que se reparte sube -VersionCode: Android solo actualiza encima si el número es mayor.
param([switch]$Install, [switch]$Debug, [string]$VersionName = "1.1.0-beta.1", [int]$VersionCode = 2)
$ErrorActionPreference = "Stop"

$here = $PSScriptRoot
$repo = Split-Path $here
$tools = Join-Path $env:LOCALAPPDATA "MidiToDlc-android"
$jdk = Get-ChildItem $tools -Directory -Filter "jdk-*" | Sort-Object Name -Descending | Select-Object -First 1
if (-not $jdk) { throw "Falta el JDK en $tools" }
$sdk = Join-Path $tools "sdk"
$bt = Join-Path $sdk "build-tools\35.0.0"
$androidJar = Join-Path $sdk "platforms\android-35\android.jar"
$env:JAVA_HOME = $jdk.FullName
$env:PATH = "$($jdk.FullName)\bin;$env:PATH"

$out = Join-Path $here "build"
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force "$out\assets\www", "$out\classes", "$out\dex" | Out-Null

function Invoke-Tool([string]$exe, [string[]]$arguments) {
    # Varias herramientas avisan por stderr aunque todo salga bien: manda el código de salida
    $ErrorActionPreference = "Continue"
    & $exe @arguments 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { throw "Falló: $exe $($arguments -join ' ')" }
}

Write-Host "1/7 Página y estado de las afinaciones"
$www = Join-Path $repo "src\MidiToDlc\wwwroot"
Copy-Item "$www\*" "$out\assets\www" -Recurse
Remove-Item "$out\assets\www\customsforge.user.js", "$out\assets\www\lan.html", "$out\assets\www\phone-link.js" -ErrorAction SilentlyContinue
$dotnet = Join-Path $env:LOCALAPPDATA "Microsoft\dotnet\dotnet.exe"
if (-not (Test-Path $dotnet)) { $dotnet = (Get-Command dotnet -ErrorAction Stop).Source }
$dll = Join-Path $repo "src\MidiToDlc\bin\Release\net10.0\win-x64\MidiToDlc.dll"
if (-not (Test-Path $dll)) { throw "Compila primero MidiToDlc (dotnet build -c Release -r win-x64)" }
$status = & $dotnet $dll estado-celular
if ($LASTEXITCODE -ne 0) { throw "No se pudo leer el estado de MidiToDlc" }
[IO.File]::WriteAllText("$out\assets\www\status.json", ($status -join "`n"), (New-Object Text.UTF8Encoding $false))

Write-Host "2/7 Recursos"
Invoke-Tool "$bt\aapt2.exe" @("compile", "--dir", "$here\res", "-o", "$out\res.zip")
$debugArgs = if ($Debug) { @("--debug-mode") } else { @() }
Invoke-Tool "$bt\aapt2.exe" (@("link", "-o", "$out\base.apk", "-I", $androidJar, "--manifest", "$here\AndroidManifest.xml",
    "--min-sdk-version", "26", "--target-sdk-version", "35", "--version-code", "$VersionCode", "--version-name", $VersionName,
    "$out\res.zip") + $debugArgs)

Write-Host "3/7 Java"
$sources = Get-ChildItem "$here\src" -Recurse -Filter *.java | ForEach-Object FullName
Invoke-Tool "javac" (@("-encoding", "UTF-8", "-source", "11", "-target", "11", "-Xlint:-options", "-classpath", $androidJar, "-d", "$out\classes") + $sources)

Write-Host "4/7 Dex"
$classes = Get-ChildItem "$out\classes" -Recurse -Filter *.class | ForEach-Object FullName
Invoke-Tool "$bt\d8.bat" (@("--release", "--min-api", "26", "--lib", $androidJar, "--output", "$out\dex") + $classes)

Write-Host "5/7 Empaquetar"
# Con .NET y no con aapt2 -A: en Windows aapt2 guarda las rutas con "\" y Android no encuentra los archivos
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open("$out\base.apk", "Update")
try {
    $root = (Resolve-Path "$out\assets").Path.TrimEnd("\") + "\"
    foreach ($f in Get-ChildItem "$out\assets" -Recurse -File) {
        $name = "assets/" + $f.FullName.Substring($root.Length).Replace("\", "/")
        # El banco de sonidos y las imágenes ya vienen comprimidos
        $level = if ($f.Extension -in ".sf3", ".mp3", ".ogg", ".png", ".jpg") { "NoCompression" } else { "Optimal" }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $name, $level) | Out-Null
    }
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$out\dex\classes.dex", "classes.dex", "Optimal") | Out-Null
} finally { $zip.Dispose() }
Invoke-Tool "$bt\zipalign.exe" @("-p", "-f", "4", "$out\base.apk", "$out\aligned.apk")

Write-Host "6/7 Firma"
# La llave queda fuera del repo; sin ella el celular no acepta actualizar la app instalada
$keystore = Join-Path $tools "practica.keystore"
$passFile = Join-Path $tools "practica.pass"
if (-not (Test-Path $keystore)) {
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    [IO.File]::WriteAllText($passFile, ([BitConverter]::ToString($bytes) -replace "-", ""))
    Invoke-Tool "keytool" @("-genkeypair", "-keystore", $keystore, "-alias", "practica", "-keyalg", "RSA", "-keysize", "2048",
        "-validity", "10000", "-storepass:file", $passFile, "-keypass:file", $passFile, "-dname", "CN=MidiToDlc Practica")
}
$apk = Join-Path $out "MidiToDlc-Practica.apk"
Invoke-Tool "$bt\apksigner.bat" @("sign", "--ks", $keystore, "--ks-key-alias", "practica", "--ks-pass", "file:$passFile", "--out", $apk, "$out\aligned.apk")
Remove-Item "$out\base.apk", "$out\aligned.apk", "$out\res.zip", "$out\classes", "$out\dex", "$out\assets" -Recurse -Force
Write-Host ("APK listo: {0} ({1:N1} MB)" -f $apk, ((Get-Item $apk).Length / 1MB))

if ($Install) {
    Write-Host "7/7 Instalar en el celular"
    $winget = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
    $adb = Get-ChildItem $winget -Directory -Filter "Genymobile.scrcpy*" -ErrorAction SilentlyContinue |
        ForEach-Object { Get-ChildItem $_.FullName -Recurse -Filter adb.exe } | Select-Object -First 1
    if (-not $adb) { throw "Falta adb (viene con scrcpy: winget install Genymobile.scrcpy)" }
    Invoke-Tool $adb.FullName @("install", "-r", $apk)
}
