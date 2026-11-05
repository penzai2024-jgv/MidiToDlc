/// Archivo de texto con los datos que pide el formulario de CustomsForge. Lo lee el script de Tampermonkey.
module MidiToDlc.CustomsForgeInfo

open System
open System.IO
open MidiToDlc.Tuning

type Info =
    { Artist: string
      Title: string
      Album: string
      AlbumArtUrl: string
      Year: string
      Version: string
      DurationMs: float option
      /// Nombre de la pista en el formulario y afinación, en el orden del paquete.
      Arrangements: (Instrument * int16 array) list }

/// Afinaciones por semitonos de cada cuerda, con el nombre exacto de la lista de CustomsForge.
let private tuningNames =
    [ [| 0s; 0s; 0s; 0s; 0s; 0s |], "E Standard"
      [| -2s; 0s; 0s; 0s; 0s; 0s |], "Drop D"
      [| 1s; 1s; 1s; 1s; 1s; 1s |], "F Standard (High)"
      [| 2s; 2s; 2s; 2s; 2s; 2s |], "F# Standard (Gb Standard) (High)"
      [| -1s; -1s; -1s; -1s; -1s; -1s |], "Eb Standard (D# Standard)"
      [| -3s; -1s; -1s; -1s; -1s; -1s |], "Eb Drop Db (D# Drop C#)"
      [| -2s; -2s; -2s; -2s; -2s; -2s |], "D Standard"
      [| -4s; -2s; -2s; -2s; -2s; -2s |], "D Drop C"
      [| -3s; -3s; -3s; -3s; -3s; -3s |], "C# Standard (Db Standard)"
      [| -5s; -3s; -3s; -3s; -3s; -3s |], "C# Drop B (Db Drop B)"
      [| -4s; -4s; -4s; -4s; -4s; -4s |], "C Standard"
      [| -6s; -4s; -4s; -4s; -4s; -4s |], "C Drop Bb (C Drop A#)"
      [| -5s; -5s; -5s; -5s; -5s; -5s |], "B Standard"
      [| -7s; -5s; -5s; -5s; -5s; -5s |], "B Drop A"
      [| -6s; -6s; -6s; -6s; -6s; -6s |], "Bb Standard (A# Standard)"
      [| -8s; -6s; -6s; -6s; -6s; -6s |], "Bb Drop Ab (A# Drop G#)"
      [| -7s; -7s; -7s; -7s; -7s; -7s |], "A Standard"
      [| -9s; -7s; -7s; -7s; -7s; -7s |], "A Drop G" ]

let private tuningName (instrument: Instrument) (tuning: int16 array) =
    let strings (t: int16 array) = Array.truncate (stringCount instrument) t
    tuningNames
    |> List.tryFind (fun (t, _) -> strings t = strings tuning)
    |> Option.map snd
    |> Option.defaultValue "Custom Tuning"

let private cleanName (s: string) =
    String.Join("", s.Split(Path.GetInvalidFileNameChars())).Trim()

/// Artista - Canción - Versión, sin extensión.
let fileBaseName (artist: string) (title: string) (version: string) =
    $"%s{cleanName artist} - %s{cleanName title} - %s{cleanName version}"

let private durationText (ms: float) =
    let total = TimeSpan.FromMilliseconds ms
    $"%d{int total.TotalMinutes}:%02d{total.Seconds}"

let private arrangementLines (arrangements: (Instrument * int16 array) list) =
    [ for instrument, label in [ Lead, "Lead"; Rhythm, "Rhythm"; Bass, "Bass" ] do
          let same = arrangements |> List.filter (fun (i, _) -> i = instrument)
          $"%s{label}: %s{same |> List.tryHead |> Option.map (snd >> tuningName instrument) |> Option.defaultValue String.Empty}"
          match same with
          | _ :: (_, alt) :: _ -> $"Alt %s{label}: %s{tuningName instrument alt}"
          | _ -> () ]

let text (info: Info) =
    let album = if info.Album = "Custom" then "" else info.Album
    [ "# Datos para CustomsForge, creados por MidiToDlc. Completa lo que esté vacío."
      $"Artist: %s{info.Artist}"
      $"Song title: %s{info.Title}"
      $"Album: %s{album}"
      $"Album art URL: %s{info.AlbumArtUrl}"
      $"Year: %s{info.Year}"
      $"Version: %s{info.Version}"
      $"""Duration: %s{info.DurationMs |> Option.map durationText |> Option.defaultValue ""}"""
      "Music video URL:"
      "Playthrough video URL:"
      "Spotify URL:"
      "Audio type: Normal (MP3/WAV/OGG)"
      "Windows download:"
      "Mac download:"
      yield! arrangementLines info.Arrangements
      "Lyrics: No"
      "Notes:"
      $"v%s{info.Version} Initial release" ]
    |> String.concat "\n"

/// Guarda el archivo en la carpeta y devuelve su ruta.
let write (folder: string) (info: Info) =
    let path = Path.Combine(folder, fileBaseName info.Artist info.Title info.Version + ".txt")
    File.WriteAllText(path, text info + "\n")
    path
