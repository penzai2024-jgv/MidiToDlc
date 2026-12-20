# Arma la versión web de MidiToDlc Práctica (para iPhone y cualquier navegador) en web\build\site:
# la misma página que la app Android, con web-app.js y sw.js haciendo lo que allá hace MainActivity.java.
#   .\web\build.ps1            arma el sitio
#   .\web\build.ps1 -Publish   además lo sube a la rama gh-pages (GitHub Pages)
# El botón de reporte usa el correo de la variable de entorno MIDITODLC_FEEDBACK_EMAIL; sin ella no aparece.
param([switch]$Publish, [string]$Version = "1.1.0-beta.1")
$ErrorActionPreference = "Stop"

$here = $PSScriptRoot
$repo = Split-Path $here
$www = Join-Path $repo "src\MidiToDlc\wwwroot"
$out = Join-Path $here "build\site"
$utf8 = New-Object Text.UTF8Encoding $false
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null

Write-Host "1/4 Página"
Copy-Item "$www\*" $out -Recurse
# Lo que solo sirve en el PC
Remove-Item "$out\customsforge.user.js", "$out\lan.html", "$out\phone-link.js", "$out\editor.html", "$out\editor.js" -ErrorAction SilentlyContinue

Write-Host "2/4 Estado de las afinaciones"
$dotnet = Join-Path $env:LOCALAPPDATA "Microsoft\dotnet\dotnet.exe"
if (-not (Test-Path $dotnet)) { $dotnet = (Get-Command dotnet -ErrorAction Stop).Source }
$dll = Join-Path $repo "src\MidiToDlc\bin\Release\net10.0\win-x64\MidiToDlc.dll"
if (-not (Test-Path $dll)) { throw "Compila primero MidiToDlc (dotnet build -c Release -r win-x64)" }
$status = & $dotnet $dll estado-celular
if ($LASTEXITCODE -ne 0) { throw "No se pudo leer el estado de MidiToDlc" }
[IO.File]::WriteAllText("$out\status.json", ($status -join "`n"), $utf8)

Write-Host "3/4 Archivos de la versión web"
$email = "$env:MIDITODLC_FEEDBACK_EMAIL".Trim()
if (-not $email) { Write-Warning "Sin MIDITODLC_FEEDBACK_EMAIL: el sitio sale sin el botón de reporte." }
foreach ($name in "web-app.js", "sw.js") {
    $text = [IO.File]::ReadAllText((Join-Path $here $name)).Replace("__VERSION__", $Version).Replace("__FEEDBACK_EMAIL__", $email)
    [IO.File]::WriteAllText((Join-Path $out $name), $text, $utf8)
}
Copy-Item "$here\icon-180.png", "$here\icon-512.png" $out
$index = [IO.File]::ReadAllText("$out\index.html")
$index = $index.Replace('<link rel="manifest" href="manifest.webmanifest">',
    '<link rel="manifest" href="manifest.webmanifest">' + "`n" +
    '<link rel="apple-touch-icon" href="icon-180.png">' + "`n" +
    '<meta name="apple-mobile-web-app-capable" content="yes">' + "`n" +
    '<meta name="mobile-web-app-capable" content="yes">' + "`n" +
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">' + "`n" +
    '<meta name="apple-mobile-web-app-title" content="MidiToDlc">')
$index = $index.Replace('<script src="offline.js"></script>', '<script src="web-app.js"></script>' + "`n" + '<script src="offline.js"></script>')
if ($index -notmatch 'web-app\.js' -or $index -notmatch 'apple-touch-icon') { throw "No se pudo preparar index.html (¿cambió su cabecera?)" }
[IO.File]::WriteAllText("$out\index.html", $index, $utf8)
$manifest = Get-Content "$out\manifest.webmanifest" -Raw | ConvertFrom-Json
$manifest.start_url = "./"
$manifest.scope = "./"
$manifest.description = "Practica bajo, guitarra y guitarra acústica con tus canciones de MidiToDlc"
$manifest.icons = @(
    @{ src = "icon-512.png"; sizes = "512x512"; type = "image/png"; purpose = "any" },
    @{ src = "icon.svg"; sizes = "any"; type = "image/svg+xml"; purpose = "any" })
[IO.File]::WriteAllText("$out\manifest.webmanifest", ($manifest | ConvertTo-Json -Depth 5), $utf8)
New-Item -ItemType File "$out\.nojekyll" | Out-Null   # GitHub Pages: servir los archivos tal cual

$size = (Get-ChildItem $out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("Sitio listo: {0} ({1:N1} MB)" -f $out, $size)

if ($Publish) {
    Write-Host "4/4 Subir a gh-pages"
    $pages = Join-Path $here "build\gh-pages"
    # git avisa cosas por stderr aunque todo salga bien: aquí manda el código de salida
    $ErrorActionPreference = "Continue"
    function Invoke-Git([string[]]$arguments) {
        git @arguments 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -notmatch "^warning: .*(LF|CRLF)" }
        if ($LASTEXITCODE -ne 0) { throw "Falló: git $($arguments -join ' ')" }
    }
    if (Test-Path $pages) { git -C $repo worktree remove --force $pages 2>&1 | Out-Null; Remove-Item $pages -Recurse -Force -ErrorAction SilentlyContinue }
    git -C $repo worktree prune 2>&1 | Out-Null
    # La primera vez la rama gh-pages no existe y se crea vacía
    if (git -C $repo ls-remote --heads origin gh-pages) {
        Invoke-Git @("-C", $repo, "fetch", "-q", "origin", "gh-pages")
        Invoke-Git @("-C", $repo, "worktree", "add", "-q", "-B", "gh-pages", $pages, "origin/gh-pages")
    } else {
        git -C $repo branch -D gh-pages 2>&1 | Out-Null
        Invoke-Git @("-C", $repo, "worktree", "add", "-q", "--orphan", "-b", "gh-pages", $pages)
    }
    Get-ChildItem $pages -Force | Where-Object Name -ne ".git" | Remove-Item -Recurse -Force
    Copy-Item "$out\*" $pages -Recurse -Force
    Copy-Item "$out\.nojekyll" $pages -Force
    Invoke-Git @("-C", $pages, "add", "-A")
    Invoke-Git @("-C", $pages, "commit", "-q", "-m", "Versión web $Version")
    Invoke-Git @("-C", $pages, "push", "-q", "origin", "gh-pages")
    Invoke-Git @("-C", $repo, "worktree", "remove", "--force", $pages)
    Write-Host "Publicado en gh-pages"
}
