/// Biblioteca de canciones: una base SQLite con los datos y los ajustes, y una carpeta con los archivos de cada canción.
module MidiToDlc.Library

open System
open System.IO
open System.Security.Cryptography
open System.Text.Json
open Microsoft.Data.Sqlite

let root =
    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Rocksmith CDLC", "Biblioteca")

type Song =
    { Id: string
      Title: string
      Artist: string
      MidiNames: string[]
      AudioName: string option
      ArtName: string option
      Settings: string
      UpdatedAt: string
      CreatedAt: string
      /// Lo que la persona anotó de la canción, para leerlo después.
      Note: string }

/// Las bases viejas no tenían fecha de creación: se toma la de la carpeta de cada canción.
let private addCreatedAt (connection: SqliteConnection) =
    use info = connection.CreateCommand()
    info.CommandText <- "SELECT COUNT(*) FROM pragma_table_info('songs') WHERE name = 'created_at'"
    if Convert.ToInt64(info.ExecuteScalar()) = 0L then
        use alter = connection.CreateCommand()
        alter.CommandText <- "ALTER TABLE songs ADD COLUMN created_at TEXT"
        alter.ExecuteNonQuery() |> ignore
        let existing =
            use select = connection.CreateCommand()
            select.CommandText <- "SELECT id, updated_at FROM songs"
            use r = select.ExecuteReader()
            [ while r.Read() do yield r.GetString 0, r.GetString 1 ]
        for id, updated in existing do
            let dir = Path.Combine(root, id)
            let created = if Directory.Exists dir then Directory.GetCreationTimeUtc(dir).ToString("o") else updated
            use set = connection.CreateCommand()
            set.CommandText <- "UPDATE songs SET created_at = $c WHERE id = $id"
            set.Parameters.AddWithValue("$c", created) |> ignore
            set.Parameters.AddWithValue("$id", id) |> ignore
            set.ExecuteNonQuery() |> ignore

/// Las bases viejas no tenían nota.
let private addNote (connection: SqliteConnection) =
    use info = connection.CreateCommand()
    info.CommandText <- "SELECT COUNT(*) FROM pragma_table_info('songs') WHERE name = 'note'"
    if Convert.ToInt64(info.ExecuteScalar()) = 0L then
        use alter = connection.CreateCommand()
        alter.CommandText <- "ALTER TABLE songs ADD COLUMN note TEXT"
        alter.ExecuteNonQuery() |> ignore

let private connect () =
    Directory.CreateDirectory(root) |> ignore
    let connection = new SqliteConnection($"""Data Source={Path.Combine(root, "biblioteca.db")}""")
    connection.Open()
    use command = connection.CreateCommand()
    command.CommandText <-
        """CREATE TABLE IF NOT EXISTS songs (
             id TEXT PRIMARY KEY,
             fingerprint TEXT NOT NULL UNIQUE,
             title TEXT NOT NULL,
             artist TEXT NOT NULL,
             midi_names TEXT NOT NULL,
             audio_name TEXT,
             art_name TEXT,
             settings TEXT NOT NULL,
             updated_at TEXT NOT NULL)"""
    command.ExecuteNonQuery() |> ignore
    addCreatedAt connection
    addNote connection
    connection

let private run (connection: SqliteConnection) (sql: string) (args: (string * obj) list) =
    let command = connection.CreateCommand()
    command.CommandText <- sql
    for name, value in args do
        command.Parameters.AddWithValue(name, (if isNull value then box DBNull.Value else value)) |> ignore
    command

let private columns = "id, title, artist, midi_names, audio_name, art_name, settings, updated_at, created_at, note"

let private readSong (r: SqliteDataReader) =
    let optional (i: int) = if r.IsDBNull i then None else Some(r.GetString i)
    { Id = r.GetString 0
      Title = r.GetString 1
      Artist = r.GetString 2
      MidiNames = JsonSerializer.Deserialize<string[]>(r.GetString 3)
      AudioName = optional 4
      ArtName = optional 5
      Settings = r.GetString 6
      UpdatedAt = r.GetString 7
      CreatedAt = if r.IsDBNull 8 then r.GetString 7 else r.GetString 8
      Note = if r.IsDBNull 9 then "" else r.GetString 9 }

let private query (connection: SqliteConnection) (where: string) (args: (string * obj) list) =
    use command = run connection $"SELECT {columns} FROM songs {where}" args
    use reader = command.ExecuteReader()
    [ while reader.Read() do yield readSong reader ]

let private now () = DateTime.UtcNow.ToString("o")

let list () =
    use connection = connect ()
    query connection "ORDER BY updated_at DESC" []

let tryFind (id: string) =
    use connection = connect ()
    query connection "WHERE id = $id" [ "$id", box id ] |> List.tryHead

let private midiDir (id: string) = Path.Combine(root, id, "midi")
let private assetDir (id: string) (kind: string) = Path.Combine(root, id, kind)

/// La huella de una canción: el contenido de sus MIDI, en orden.
let private fingerprintOf (paths: string list) =
    use hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256)
    for path in paths do hash.AppendData(File.ReadAllBytes path)
    Convert.ToHexString(hash.GetHashAndReset())

/// Los MIDI identifican la canción: si ya se cargaron antes, se devuelve la que está guardada, con sus ajustes.
let register (midis: (string * string) list) =
    let fingerprint = fingerprintOf (midis |> List.map fst)

    use connection = connect ()
    match query connection "WHERE fingerprint = $f" [ "$f", box fingerprint ] with
    | song :: _ -> song, false
    | [] ->
        let id = Guid.NewGuid().ToString("N")
        Directory.CreateDirectory(midiDir id) |> ignore
        midis |> List.iteri (fun i (path, name) -> File.Copy(path, Path.Combine(midiDir id, $"%d{i}_%s{name}")))
        let names = midis |> List.map snd |> List.toArray
        use insert =
            run connection
                "INSERT INTO songs (id, fingerprint, title, artist, midi_names, settings, updated_at, created_at) VALUES ($id, $f, '', '', $names, '{}', $at, $at)"
                [ "$id", box id; "$f", box fingerprint; "$names", box (JsonSerializer.Serialize names); "$at", box (now ()) ]
        insert.ExecuteNonQuery() |> ignore
        (query connection "WHERE id = $id" [ "$id", box id ] |> List.head), true

let saveSettings (id: string) (title: string) (artist: string) (settings: string) =
    use connection = connect ()
    use update =
        run connection
            "UPDATE songs SET title = $t, artist = $a, settings = $s, updated_at = $at WHERE id = $id"
            [ "$t", box title; "$a", box artist; "$s", box settings; "$at", box (now ()); "$id", box id ]
    update.ExecuteNonQuery() > 0

/// Cambia el nombre, el artista y la nota sin tocar los ajustes ni los archivos de la canción.
let saveDetails (id: string) (title: string) (artist: string) (note: string) =
    use connection = connect ()
    use update =
        run connection
            "UPDATE songs SET title = $t, artist = $a, note = $n WHERE id = $id"
            [ "$t", box title; "$a", box artist; "$n", box note; "$id", box id ]
    update.ExecuteNonQuery() > 0

let midiPath (song: Song) (index: int) =
    if index >= 0 && index < song.MidiNames.Length then
        Some(Path.Combine(midiDir song.Id, $"%d{index}_%s{song.MidiNames[index]}"))
    else
        None

/// Después de editar un MIDI en el editor de notas, la canción se sigue reconociendo por el MIDI nuevo.
/// Sin esto, al abrirla la app la tomaba por una canción distinta (y sin audio).
let refreshFingerprint (song: Song) =
    let paths = [ 0 .. song.MidiNames.Length - 1 ] |> List.choose (midiPath song)
    if paths |> List.forall File.Exists then
        let fingerprint = fingerprintOf paths
        use connection = connect ()
        try
            use update =
                run connection "UPDATE songs SET fingerprint = $f WHERE id = $id" [ "$f", box fingerprint; "$id", box song.Id ]
            update.ExecuteNonQuery() |> ignore
        with :? SqliteException ->
            ()   // otra canción ya tiene exactamente ese MIDI: queda la huella anterior

/// Las canciones editadas antes de que existiera refreshFingerprint (las que tienen copia ".original")
let refreshEditedFingerprints () =
    for song in list () do
        let edited =
            [ 0 .. song.MidiNames.Length - 1 ]
            |> List.choose (midiPath song)
            |> List.exists (fun path -> File.Exists(path + ".original"))
        if edited then refreshFingerprint song

let private assetName (song: Song) (kind: string) =
    if kind = "audio" then song.AudioName else song.ArtName

let assetPath (song: Song) (kind: string) =
    assetName song kind |> Option.map (fun name -> Path.Combine(assetDir song.Id kind, name))

/// Guarda el audio o la portada de la canción, en lugar del que tuviera.
let saveAsset (song: Song) (kind: string) (name: string) (copy: Stream -> unit) =
    let dir = assetDir song.Id kind
    if Directory.Exists dir then Directory.Delete(dir, true)
    Directory.CreateDirectory(dir) |> ignore
    do
        use stream = File.Create(Path.Combine(dir, name))
        copy stream
    use connection = connect ()
    let column = if kind = "audio" then "audio_name" else "art_name"
    use update = run connection $"UPDATE songs SET {column} = $n WHERE id = $id" [ "$n", box name; "$id", box song.Id ]
    update.ExecuteNonQuery() |> ignore

/// Pistas separadas (voz, bajo, batería…): se guardan como "0_nombre.wav", "1_…" para conservar el orden.
let private stemsDir (song: Song) = Path.Combine(root, song.Id, "stems")
let stemExtensions = set [ ".wav"; ".mp3"; ".ogg"; ".flac" ]

let stemPaths (song: Song) =
    let dir = stemsDir song
    if not (Directory.Exists dir) then [||]
    else
        let order (path: string) =
            match Int32.TryParse((Path.GetFileName path).Split('_')[0]) with
            | true, n -> n
            | _ -> Int32.MaxValue
        Directory.GetFiles dir |> Array.sortBy order

/// El nombre del archivo tal como se subió, sin el número de orden.
let stemName (path: string) =
    let name = Path.GetFileName path
    match name.IndexOf '_' with
    | -1 -> name
    | i -> name.Substring(i + 1)

/// Reemplaza todas las pistas de la canción por las nuevas.
let saveStems (song: Song) (files: (string * (Stream -> unit)) list) =
    let dir = stemsDir song
    if Directory.Exists dir then Directory.Delete(dir, true)
    Directory.CreateDirectory(dir) |> ignore
    files
    |> List.iteri (fun i (name, copy) ->
        use stream = File.Create(Path.Combine(dir, $"%d{i}_%s{name}"))
        copy stream)

/// Dónde va la imagen de calor de una pista. El nombre lleva tamaño y fecha del archivo: si la pista
/// se cambia, la imagen vieja ya no se usa.
let heatPath (song: Song) (source: string) =
    let info = FileInfo source
    Path.Combine(root, song.Id, "heat", $"%s{info.Name}_%d{info.Length}_%d{info.LastWriteTimeUtc.Ticks}.heat")

let deleteStems (song: Song) =
    let dir = stemsDir song
    if Directory.Exists dir then Directory.Delete(dir, true)

let delete (song: Song) =
    use connection = connect ()
    use remove = run connection "DELETE FROM songs WHERE id = $id" [ "$id", box song.Id ]
    remove.ExecuteNonQuery() |> ignore
    let dir = Path.Combine(root, song.Id)
    if Directory.Exists dir then Directory.Delete(dir, true)
