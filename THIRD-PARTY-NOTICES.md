# Componentes de terceros

MidiToDlc se distribuye bajo la licencia GPLv3 (ver `LICENSE`). Usa los siguientes componentes de terceros, cada uno con su propia licencia. Todas son compatibles con la GPLv3 y permiten el uso comercial, siempre que se conserven sus avisos de copyright y de licencia.

## Incluidos en este repositorio

| Componente | Versión | Licencia | Dónde está | Texto de la licencia |
|---|---|---|---|---|
| [abcjs](https://github.com/paulrosen/abcjs) | — | MIT | `src/MidiToDlc/wwwroot/vendor/abcjs-basic-min.js` | `src/MidiToDlc/wwwroot/vendor/abcjs-LICENSE.md` |
| [SpessaSynth](https://github.com/spessasus/spessasynth_lib) | 4.3.14 | Apache-2.0 | `src/MidiToDlc/wwwroot/vendor/spessasynth_*.min.js` | `src/MidiToDlc/wwwroot/vendor/spessasynth-LICENSE.txt` |
| [MuseScore General](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/) (basado en FluidR3) | 0.2 | MIT | `src/MidiToDlc/wwwroot/vendor/soundfont/MuseScore_General.sf3` | `src/MidiToDlc/wwwroot/vendor/soundfont/MuseScore_General_License.md` |

## Enlazados como submódulo de git

| Componente | Licencia | Dónde está |
|---|---|---|
| [Rocksmith2014.NET](https://github.com/iminashi/Rocksmith2014.NET), de Tapio Malmberg (iminashi) | MIT | `vendor/Rocksmith2014.NET` (con su `LICENSE`). Los tonos por defecto de `src/MidiToDlc/Tones/` vienen de ahí. |

## Paquetes NuGet que se descargan al compilar

| Paquete | Licencia |
|---|---|
| Melanchall.DryWetMidi | MIT |
| Microsoft.Data.Sqlite | MIT |
| NLayer.NAudioSupport | MIT |
| QRCoder | MIT |
| NAudio.Core, NAudio.Vorbis, NVorbis, BunLabs.NAudio.Flac | MIT |
| Magick.NET-Q8-x64 (ImageMagick) | Apache-2.0 / licencia de ImageMagick |
| FSharp.Core, FSharp.SystemTextJson, SimpleSIMD, Microsoft.Extensions.FileProviders.Embedded | MIT |

Las versiones exactas están en `src/MidiToDlc/MidiToDlc.fsproj` y en `vendor/Rocksmith2014.NET/Directory.Packages.props`.

## Paquetes de Python para «Audio a MIDI» (se instalan con `Instalar audio a MIDI.bat`)

| Paquete | Licencia |
|---|---|
| demucs | MIT |
| basic-pitch | Apache-2.0 |
| torch, torchaudio | BSD-3-Clause |
| onnxruntime | MIT |
| librosa | ISC |
| numpy, scipy, scikit-learn | BSD-3-Clause |
| pretty-midi, mido, mir-eval, resampy, soundfile | MIT / ISC |

## Programas externos que NO se incluyen

Estos programas los instala cada usuario por su cuenta. MidiToDlc no los redistribuye:

- **Wwise** (Audiokinetic): software propietario. Su licencia gratuita cubre solo usos no comerciales; quien lo use con fines comerciales debe revisar las condiciones de Audiokinetic.
- **FFmpeg**: licencia LGPL/GPL según la compilación. Se usa como programa aparte (`winget install Gyan.FFmpeg`).
- **DLC Builder**: proyecto aparte de iminashi.
- **adb / scrcpy**: herramientas de Google y Genymobile (Apache-2.0).

## Marcas

Rocksmith es una marca registrada de Ubisoft Entertainment. MidiToDlc es un proyecto independiente: no está afiliado a Ubisoft, ni patrocinado ni aprobado por Ubisoft. El nombre se usa solo para indicar con qué juego es compatible.
