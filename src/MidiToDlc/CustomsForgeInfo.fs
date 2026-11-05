/// Archivo de texto con los datos que pide el formulario de CustomsForge. Lo lee el script de Tampermonkey.
module MidiToDlc.CustomsForgeInfo

open System
open System.Globalization
open System.IO
open System.Net.Http
open System.Text
open System.Text.Json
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
      Arrangements: (Instrument * int16 array) list
      /// Candidatos: el script marca los que existan en la lista de CustomsForge.
      Subgenres: string list
      Tags: string list }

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

let text (windowsDownload: string) (info: Info) =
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
      $"Windows download: %s{windowsDownload}"
      "Mac download:"
      yield! arrangementLines info.Arrangements
      "Lyrics: No"
      "Subgenres: " + String.Join("; ", info.Subgenres)
      "Tags: " + String.Join("; ", info.Tags)
      "Instruments:"
      "Notes:"
      $"v%s{info.Version} Initial release" ]
    |> String.concat "\n"

// Búsquedas sin clave: iTunes para la canción, MusicBrainz para el estilo y el país del artista
let private client =
    let http = new HttpClient(Timeout = TimeSpan.FromSeconds 10.0)
    http.DefaultRequestHeaders.UserAgent.ParseAdd "MidiToDlc/1.1"
    http

let private spanishSpeaking =
    set [ "AR"; "BO"; "CL"; "CO"; "CR"; "CU"; "DO"; "EC"; "ES"; "GT"; "HN"; "MX"; "NI"; "PA"; "PE"; "PR"; "PY"; "SV"; "UY"; "VE" ]

/// Solo letras y números, sin tildes ni mayúsculas: cada fuente escribe los nombres a su manera (a-ha, a‐ha).
let private plain (s: string) =
    let letters =
        s.Normalize(NormalizationForm.FormD)
        |> Seq.filter Char.IsLetterOrDigit
        |> Seq.toArray
    String(letters).ToLowerInvariant()

let private textOf (item: JsonElement) (name: string) =
    match item.TryGetProperty name with
    | true, v when v.ValueKind = JsonValueKind.String -> v.GetString()
    | _ -> ""

/// Álbum, año y dirección de la portada, si hay una coincidencia de ese artista y esa canción.
let private searchSong (artist: string) (title: string) =
    async {
        let term = Uri.EscapeDataString(artist + " " + title)
        let! body = client.GetStringAsync("https://itunes.apple.com/search?entity=song&limit=8&term=" + term) |> Async.AwaitTask
        use doc = JsonDocument.Parse body
        return
            doc.RootElement.GetProperty("results").EnumerateArray()
            |> Seq.tryFind (fun item ->
                plain (textOf item "artistName") = plain artist && plain (textOf item "trackName") = plain title)
            |> Option.map (fun item ->
                textOf item "collectionName",
                (textOf item "releaseDate" |> fun d -> if d.Length >= 4 then d.Substring(0, 4) else ""),
                (textOf item "artworkUrl100").Replace("100x100bb", "600x600bb"))
    }

/// Estilos del artista, de más a menos votados, y su país.
let private searchArtist (artist: string) =
    async {
        let term = Uri.EscapeDataString("artist:\"" + artist + "\"")
        let! body = client.GetStringAsync("https://musicbrainz.org/ws/2/artist/?fmt=json&limit=1&query=" + term) |> Async.AwaitTask
        use doc = JsonDocument.Parse body
        return
            doc.RootElement.GetProperty("artists").EnumerateArray()
            |> Seq.tryFind (fun item -> plain (textOf item "name") = plain artist)
            |> Option.map (fun item ->
                let styles =
                    match item.TryGetProperty "tags" with
                    | true, tags ->
                        tags.EnumerateArray()
                        |> Seq.sortByDescending (fun t -> t.GetProperty("count").GetInt32())
                        |> Seq.map (fun t -> textOf t "name")
                        |> Seq.toList
                    | _ -> []
                styles, textOf item "country")
    }

let private attempt (search: Async<'a option>) =
    async {
        try return! search
        with _ -> return None
    }

/// Completa lo que falte con lo que se encuentre en internet. Sin conexión, el archivo sale igual.
let enrich (info: Info) =
    async {
        let! song = attempt (searchSong info.Artist info.Title)
        let! artist = attempt (searchArtist info.Artist)
        let album, year, art = song |> Option.defaultValue ("", "", "")
        let styles, country = artist |> Option.defaultValue ([], "")
        let spanish = spanishSpeaking.Contains country
        let latin =
            [ if spanish && styles |> List.exists (fun s -> s.Contains "rock") then "Latin Rock"
              if spanish then "Latin Music" ]
        let unset (value: string) = value = "" || value = "Custom"
        return
            { info with
                Album = (if unset info.Album && album <> "" then album else info.Album)
                AlbumArtUrl = (if info.AlbumArtUrl = "" then art else info.AlbumArtUrl)
                // iTunes suele dar el año de la reedición: el que ya se escribió se respeta
                Year = (if (info.Year = "" || info.Year = string DateTime.Now.Year) && year <> "" then year else info.Year)
                Subgenres = latin @ styles
                Tags = (if spanish then [ "Non-English" ] else []) }
    }

let private linkPath (folder: string) (artist: string) (title: string) (version: string) =
    Path.Combine(folder, fileBaseName artist title version + ".enlace")

/// El enlace de descarga se guarda junto al paquete, porque es de ese archivo.
let saveDownloadLink (folder: string) (artist: string) (title: string) (version: string) (link: string) =
    File.WriteAllText(linkPath folder artist title version, link)

/// Guarda el archivo en la carpeta y devuelve su ruta.
let write (folder: string) (info: Info) =
    let path = Path.Combine(folder, fileBaseName info.Artist info.Title info.Version + ".txt")
    let saved = linkPath folder info.Artist info.Title info.Version
    let link = if File.Exists saved then File.ReadAllText(saved).Trim() else ""
    File.WriteAllText(path, text link info + "\n")
    path
