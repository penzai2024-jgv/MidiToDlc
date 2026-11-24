/// Paquete de una canción (.mtd) para practicar en el celular sin el PC: un zip con los mismos datos que
/// la página pide al servidor, guardados con la ruta de la API (song.json, midi/0, files/audio, stems/0…).
module MidiToDlc.SongPackage

open System
open System.IO
open System.IO.Compression
open System.Text.Json

/// Dónde la app de práctica busca paquetes nuevos al abrirse
let AppId = "com.miditodlc.practica"
let PhoneInbox = $"/sdcard/Android/data/%s{AppId}/files/inbox/"

let private json = JsonSerializerOptions(JsonSerializerDefaults.Web)

let private addText (zip: ZipArchive) (name: string) (text: string) =
    let entry = zip.CreateEntry(name, CompressionLevel.Optimal)
    use w = new StreamWriter(entry.Open(), Text.UTF8Encoding(false))
    w.Write text

/// El audio ya viene comprimido: se guarda tal cual para que armar y abrir el paquete sea rápido
let private addFile (zip: ZipArchive) (name: string) (path: string) =
    zip.CreateEntryFromFile(path, name, CompressionLevel.NoCompression) |> ignore

let private safeName (text: string) =
    let bad = Path.GetInvalidFileNameChars()
    let clean = String(text.ToCharArray() |> Array.map (fun c -> if Array.contains c bad then '_' else c)).Trim()
    if clean = "" then "cancion" else clean

/// Crea el .mtd en una carpeta temporal y devuelve su ruta.
/// songJson es lo mismo que devuelve /api/songs; tracks, lo de /api/tracks; preview, lo que la página calculó para sus arreglos.
let build (song: Library.Song) (songJson: obj) (lyrics: obj) (tracks: obj[]) (preview: string) (title: string) =
    (JsonDocument.Parse preview).Dispose() // falla aquí si la página mandó algo que no es JSON
    let dir = Path.Combine(Path.GetTempPath(), "MidiToDlc", "paquetes", Guid.NewGuid().ToString("N"))
    Directory.CreateDirectory dir |> ignore
    let path = Path.Combine(dir, $"%s{safeName title}.mtd")
    use zip = ZipFile.Open(path, ZipArchiveMode.Create)
    addText zip "song.json" (JsonSerializer.Serialize(songJson, json))
    addText zip "lyrics.json" (JsonSerializer.Serialize(lyrics, json))
    addText zip "tracks.json" (JsonSerializer.Serialize(tracks, json))
    addText zip "preview.json" preview
    song.MidiNames |> Array.iteri (fun i _ ->
        Library.midiPath song i |> Option.filter File.Exists |> Option.iter (addFile zip $"midi/%d{i}"))
    for kind in [ "audio"; "art" ] do
        Library.assetPath song kind |> Option.filter File.Exists |> Option.iter (addFile zip $"files/%s{kind}")
    Library.stemPaths song |> Array.iteri (fun i p -> addFile zip $"stems/%d{i}" p)
    path
