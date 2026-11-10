/// Busca canciones en una carpeta de Rocksmith y las abre: de cada .psarc saca las notas (a un MIDI) y el audio.
module MidiToDlc.PsarcLibrary

open System
open System.IO
open System.Text.Json
open System.Threading.Tasks
open Melanchall.DryWetMidi.Common
open Melanchall.DryWetMidi.Core
open Rocksmith2014.Common
open Rocksmith2014.DLCProject
open Rocksmith2014.PSARC
open Rocksmith2014.SNG
open MidiToDlc.Tuning

type Entry =
    { Path: string
      Key: string
      Title: string
      Artist: string
      Album: string
      Year: int
      Arrangements: string[]
      Seconds: float
      HasAudio: bool
      HasLyrics: bool }

type IndexedFile =
    { File: string
      Size: int64
      Ticks: int64
      Songs: Entry[] }

type ScanState =
    { Folder: string
      Scanning: bool
      Done: int
      Total: int
      Error: string }

let private rocksmithFolder = @"C:\Rocksmith 2014 Edition - Remastered"
// Con otro nombre cuando cambia lo que se guarda de cada canción, para que se vuelva a leer
let private indexPath = Path.Combine(Library.root, "psarc-indice-3.json")
let private scanThreads = 4
let private ticksPerBeat = 960s
let private minNoteSeconds = 0.15f
let private mutedVelocity = 50uy
let private noteVelocity = 90uy
let private maxBeatSeconds = 10.0
let private microsPerSecond = 1_000_000.0

let private isManifest (name: string) =
    name.StartsWith("manifests/", StringComparison.OrdinalIgnoreCase) && name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)

let private isInstrumental (arrangement: string) =
    not (arrangement.Contains("vocals", StringComparison.OrdinalIgnoreCase) || arrangement.Contains("showlights", StringComparison.OrdinalIgnoreCase))

/// La letra; la japonesa (JVocals) no se usa
let private isVocals (arrangement: string) = arrangement.Equals("Vocals", StringComparison.OrdinalIgnoreCase)

let private platformOf (path: string) =
    if Path.GetFileNameWithoutExtension(path).EndsWith("_m", StringComparison.OrdinalIgnoreCase) then Mac else PC

// Índice
type private Attrs =
    { Key: string
      Title: string
      Artist: string
      Album: string
      Year: int
      Arrangement: string
      Seconds: float
      Bank: string
      Main: bool
      Manifest: string }

/// Lee solo los campos que hacen falta: son miles de manifiestos, y algunos paquetes viejos no pasan por el lector estricto.
let private readAttrs (psarc: PSARC) (manifest: string) =
    use stream = psarc.GetEntryStream(manifest).GetAwaiter().GetResult()
    use doc = JsonDocument.Parse(stream)
    let entry = doc.RootElement.GetProperty("Entries").EnumerateObject() |> Seq.head
    let attrs = entry.Value.GetProperty("Attributes")
    let text (name: string) =
        match attrs.TryGetProperty name with
        | true, v when v.ValueKind = JsonValueKind.String -> v.GetString()
        | _ -> ""
    let number (name: string) =
        match attrs.TryGetProperty name with
        | true, v when v.ValueKind = JsonValueKind.Number -> v.GetDouble()
        | _ -> 0.0
    { Key = text "SongKey"
      Title = text "SongName"
      Artist = text "ArtistName"
      Album = text "AlbumName"
      Year = int (number "SongYear")
      Arrangement = text "ArrangementName"
      Seconds = number "SongLength"
      Bank = text "SongBank"
      Main = number "Representative" = 1.0
      Manifest = manifest }

let private readAll (psarc: PSARC) =
    psarc.Manifest
    |> List.filter isManifest
    |> List.choose (fun name -> try Some(readAttrs psarc name) with _ -> None)
    // Los ejercicios de etudes.psarc tienen como título una clave sin traducir: $[33267]
    // El arreglo de voz no trae el nombre de la canción
    |> List.filter (fun a -> a.Key <> "" && not (a.Title.StartsWith "$["))

let private readInstrumental (psarc: PSARC) =
    readAll psarc |> List.filter (fun a -> a.Title <> "" && isInstrumental a.Arrangement)

let private findEntry (psarc: PSARC) (name: string) =
    psarc.Manifest |> List.tryFind (fun n -> n.Equals(name, StringComparison.OrdinalIgnoreCase))

let private findBank (psarc: PSARC) (platform: Platform) (bank: string) =
    let folder = Platform.getPathPart platform Platform.Path.Audio
    findEntry psarc $"audio/%s{folder}/%s{bank}"

let private songsIn (path: string) =
    try
        use psarc = PSARC.OpenFile path
        let platform = platformOf path
        let all = readAll psarc
        let sung = all |> List.filter (fun a -> isVocals a.Arrangement) |> List.map (fun a -> a.Key.ToLowerInvariant()) |> set
        all
        |> List.filter (fun a -> a.Title <> "" && isInstrumental a.Arrangement)
        |> List.groupBy (fun a -> a.Key.ToLowerInvariant())
        |> List.map (fun (_, attrs) ->
            let first = attrs.Head
            { Path = path
              Key = first.Key
              Title = first.Title
              Artist = first.Artist
              Album = first.Album
              Year = first.Year
              Arrangements = attrs |> List.map (fun a -> a.Arrangement) |> List.distinct |> List.toArray
              Seconds = first.Seconds
              HasAudio = (findBank psarc platform first.Bank).IsSome
              HasLyrics = sung.Contains(first.Key.ToLowerInvariant()) })
        |> List.toArray
    with _ ->
        [||]

let private gate = obj ()
let mutable private state = { Folder = ""; Scanning = false; Done = 0; Total = 0; Error = "" }
let mutable private entries: Entry[] = [||]

let private loadIndex () =
    try JsonSerializer.Deserialize<IndexedFile[]>(File.ReadAllText indexPath) |> Array.map (fun f -> f.File, f) |> Map.ofArray
    with _ -> Map.empty

let private saveIndex (files: IndexedFile[]) =
    Directory.CreateDirectory(Library.root) |> ignore
    File.WriteAllText(indexPath, JsonSerializer.Serialize files)

/// La misma canción suele estar para PC y para Mac, o en un paquete y suelta: se deja una, con audio, de PC y el archivo más pequeño.
let private unique (files: IndexedFile[]) =
    files
    |> Array.collect (fun f -> f.Songs |> Array.map (fun s -> s, f.Size))
    |> Array.groupBy (fun (s, _) -> s.Title.ToLowerInvariant(), s.Artist.ToLowerInvariant())
    |> Array.map (fun (_, copies) ->
        copies |> Array.minBy (fun (s, size) -> not s.HasAudio, platformOf s.Path = Mac, size) |> fst)
    |> Array.sortBy (fun s -> s.Artist.ToLowerInvariant(), s.Title.ToLowerInvariant())

let private scan (folder: string) =
    try
        let paths = Directory.GetFiles(folder, "*.psarc", SearchOption.AllDirectories)
        let known = loadIndex ()
        lock gate (fun () -> state <- { state with Total = paths.Length })
        let files =
            let results = Array.zeroCreate<IndexedFile> paths.Length
            let options = ParallelOptions(MaxDegreeOfParallelism = scanThreads)
            Parallel.For(0, paths.Length, options, fun i ->
                let info = FileInfo(paths[i])
                results[i] <-
                    match known.TryFind paths[i] with
                    | Some f when f.Size = info.Length && f.Ticks = info.LastWriteTimeUtc.Ticks -> f
                    | _ -> { File = paths[i]; Size = info.Length; Ticks = info.LastWriteTimeUtc.Ticks; Songs = songsIn paths[i] }
                lock gate (fun () -> state <- { state with Done = state.Done + 1 }))
            |> ignore
            results
        saveIndex files
        let found = unique files
        lock gate (fun () ->
            entries <- found
            state <- { state with Scanning = false })
    with e ->
        lock gate (fun () -> state <- { state with Scanning = false; Error = e.Message })

let private defaultFolder () =
    if Directory.Exists rocksmithFolder then
        rocksmithFolder
    else
        DlcBuilder.tryFindRocksmithDlcFolder () |> Option.defaultValue rocksmithFolder

/// Empieza a leer la carpeta si todavía no se ha leído. Lo ya indexado solo se vuelve a leer si el archivo cambió.
let ensureScan (folder: string) =
    let folder = if String.IsNullOrWhiteSpace folder then defaultFolder () else folder.Trim()
    lock gate (fun () ->
        if state.Folder <> folder && not state.Scanning then
            entries <- [||]
            if Directory.Exists folder then
                state <- { Folder = folder; Scanning = true; Done = 0; Total = 0; Error = "" }
                Task.Run(fun () -> scan folder) |> ignore
            else
                state <- { Folder = folder; Scanning = false; Done = 0; Total = 0; Error = "No existe esa carpeta." }
        state)

let search (query: string) (limit: int) =
    let words = query.Split(' ', StringSplitOptions.RemoveEmptyEntries)
    let matches (e: Entry) =
        let text = $"%s{e.Artist} %s{e.Title} %s{e.Album} %s{Path.GetFileName e.Path}"
        words |> Array.forall (fun w -> text.Contains(w, StringComparison.CurrentCultureIgnoreCase))
    let all = lock gate (fun () -> entries)
    let found = all |> Array.filter matches
    found.Length, found |> Array.truncate limit

let tryFindEntry (path: string) (key: string) =
    lock gate (fun () -> entries) |> Array.tryFind (fun e -> e.Path = path && e.Key = key)

// Notas
type private ArrangementNotes =
    { Name: string
      Program: int
      Tuning: int16[]
      Notes: (float32 * float32 * int * byte * int)[] }   // inicio s, fin s, tono, intensidad, cuerda

/// Solo el nivel más difícil de cada frase: es la canción completa, los otros son versiones simplificadas.
let private hardestNotes (sng: SNG) =
    sng.PhraseIterations
    |> Array.collect (fun it ->
        let difficulty = sng.Phrases[it.PhraseId].MaxDifficulty
        match sng.Levels |> Array.tryFind (fun l -> l.Difficulty = difficulty) with
        | Some level -> level.Notes |> Array.filter (fun n -> n.Time >= it.StartTime && n.Time < it.EndTime)
        | None -> [||])

let private arrangementNotes (name: string) (sng: SNG) =
    let isBass = name.Contains("bass", StringComparison.OrdinalIgnoreCase)
    let instrument = if isBass then Bass else Lead
    let tuning = Array.init (stringCount instrument) (fun i -> if i < sng.MetaData.Tuning.Length then sng.MetaData.Tuning[i] else 0s)
    let opens = openStrings instrument tuning
    let capo = max 0 (int sng.MetaData.CapoFretId)
    let pitch (stringIndex: int) (fret: int) =
        if stringIndex >= opens.Length then None
        else Some(opens[stringIndex] + (if fret = 0 then capo else fret))
    let notes =
        hardestNotes sng
        |> Array.collect (fun n ->
            let muted = n.Mask.HasFlag NoteMask.Mute || n.Mask.HasFlag NoteMask.FretHandMute
            let velocity = if muted then mutedVelocity else noteVelocity
            let ends = n.Time + max n.Sustain minNoteSeconds
            let pitches =
                if n.Mask.HasFlag NoteMask.Chord && n.ChordId >= 0 && n.ChordId < sng.Chords.Length then
                    sng.Chords[n.ChordId].Frets
                    |> Array.mapi (fun s fret -> if fret >= 0y then pitch s (int fret) |> Option.map (fun p -> p, s) else None)
                    |> Array.choose id
                else
                    pitch (int n.StringIndex) (int n.Fret) |> Option.map (fun p -> p, int n.StringIndex) |> Option.toArray
            pitches |> Array.map (fun (p, s) -> n.Time, ends, p, velocity, s))
        |> Array.filter (fun (_, _, p, _, _) -> p >= 0 && p <= 127)
    { Name = name
      Program = (if isBass then 33 else 29)
      Tuning = tuning
      Notes = notes }

/// Dos notas iguales no se pueden pisar en un MIDI: la primera se corta donde empieza la otra.
let private withoutOverlaps (notes: (float32 * float32 * int * byte * int)[]) =
    notes
    |> Array.groupBy (fun (_, _, p, _, _) -> p)
    |> Array.collect (fun (_, same) ->
        let sorted = same |> Array.sortBy (fun (t, _, _, _, _) -> t) |> Array.distinctBy (fun (t, _, _, _, _) -> t)
        sorted
        |> Array.mapi (fun i (t, e, p, v, s) ->
            let next = if i + 1 < sorted.Length then (let (nt, _, _, _, _) = sorted[i + 1] in nt) else e
            t, min e next, p, v, s))

/// Pulsos en segundos y si cada uno empieza compás. Lo que hay antes del primer pulso cuenta como un compás de relleno.
let private beatGrid (sng: SNG) =
    let beats =
        sng.Beats
        |> Array.map (fun b -> float b.Time, b.Beat = 0s)
        |> Array.fold (fun acc (t, down) ->
            match acc with
            | (last, _) :: _ when t - last < 0.001 -> acc
            | _ -> (t, down) :: acc) []
        |> List.rev
        |> List.toArray
    if beats.Length = 0 then
        [| 0.0, true |]
    else
        let first = fst beats[0]
        let lead =
            if first <= 0.001 then [||]
            else
                let count = int (ceil (first / maxBeatSeconds))
                Array.init count (fun i -> first * float i / float count, i = 0)
        Array.append lead (beats |> Array.mapi (fun i (t, down) -> t, down || (i = 0 && lead.Length = 0)))

let private tickAt (times: float[]) (seconds: float) =
    let found = Array.BinarySearch(times, seconds)
    let i = max 0 (min (times.Length - 2) (if found >= 0 then found else ~~~found - 1))
    if times.Length < 2 then
        int64 (seconds * 2.0 * float ticksPerBeat)
    else
        let span = times[i + 1] - times[i]
        int64 (Math.Round((float i + (seconds - times[i]) / span) * float ticksPerBeat))

let private trackFrom (events: (int64 * int * MidiEvent) list) =
    let chunk = TrackChunk()
    let mutable previous = 0L
    for tick, _, event in events |> List.sortBy (fun (tick, order, _) -> tick, order) do
        event.DeltaTime <- tick - previous
        previous <- tick
        chunk.Events.Add event
    chunk

let private tempoTrack (grid: (float * bool)[]) =
    let times = grid |> Array.map fst
    let ticks i = int64 i * int64 ticksPerBeat
    let tempos =
        [ for i in 0 .. grid.Length - 2 do
              let micros = (times[i + 1] - times[i]) * microsPerSecond
              ticks i, 0, (SetTempoEvent(int64 (min micros (float 0xFFFFFF))) :> MidiEvent) ]
    let downbeats = [ for i in 0 .. grid.Length - 1 do if snd grid[i] then i ]
    let signatures =
        downbeats
        |> List.mapi (fun n i ->
            let next = if n + 1 < downbeats.Length then downbeats[n + 1] else grid.Length
            i, max 1 (min 32 (next - i)))
        |> List.fold (fun (acc, last) (i, beats) ->
            if beats = last then acc, last
            else (ticks i, 1, (TimeSignatureEvent(byte beats, 4uy) :> MidiEvent)) :: acc, beats) ([], 0)
        |> fst
    trackFrom (tempos @ signatures)

let private noteTrack (times: float[]) (channel: int) (arr: ArrangementNotes) =
    let channel = FourBitNumber(byte channel)
    let events =
        [ yield 0L, 0, (SequenceTrackNameEvent(arr.Name) :> MidiEvent)
          yield 0L, 1, (ProgramChangeEvent(SevenBitNumber(byte arr.Program), Channel = channel) :> MidiEvent)
          for start, finish, p, velocity, str in withoutOverlaps arr.Notes do
              let on = tickAt times (float start)
              let off = max (on + 1L) (tickAt times (float finish))
              yield on, 3, (NoteOnEvent(SevenBitNumber(byte p), SevenBitNumber velocity, Channel = channel) :> MidiEvent)
              // La cuerda original va en la velocidad de apagado (1 = la más grave), que ningún sintetizador usa
              yield off, 2, (NoteOffEvent(SevenBitNumber(byte p), SevenBitNumber(byte (str + 1)), Channel = channel) :> MidiEvent) ]
    trackFrom events

let private writeMidi (path: string) (grid: (float * bool)[]) (arrangements: ArrangementNotes list) =
    let times = grid |> Array.map fst
    let midi = MidiFile()
    midi.TimeDivision <- TicksPerQuarterNoteTimeDivision(ticksPerBeat)
    let tempo = tempoTrack grid
    tempo.Events.Insert(0, TextEvent(MidiReader.StringsMarker))
    midi.Chunks.Add(tempo)
    arrangements
    |> List.iteri (fun i arr ->
        // El canal 10 es de batería
        midi.Chunks.Add(noteTrack times (if i >= 9 then i + 1 else i) arr))
    midi.Write(path, true)

// Ajustes
let private tuningKey (instrument: Instrument) (tuning: int16[]) =
    let count = stringCount instrument
    let preset = presets |> List.tryFind (fun (_, _, t) -> Array.truncate count t = Array.truncate count tuning)
    match preset with
    | Some(key, _, _) -> key
    | None ->
        let offsets = Array.init 6 (fun i -> if i < tuning.Length then tuning[i] else 0s)
        customPrefix + String.Join(",", offsets)

let private slot (name: string) (arrangements: (int * ArrangementNotes) list) (instrument: Instrument) =
    let named (a: ArrangementNotes) (word: string) = a.Name.StartsWith(word, StringComparison.OrdinalIgnoreCase)
    let pick =
        match name with
        | "lead" -> arrangements |> List.tryFind (fun (_, a) -> named a "Lead") |> Option.orElse (arrangements |> List.tryFind (fun (_, a) -> named a "Combo"))
        | "rhythm" -> arrangements |> List.tryFind (fun (_, a) -> named a "Rhythm")
        | _ -> arrangements |> List.tryFind (fun (_, a) -> named a "Bass")
    match pick with
    | Some(i, arr) ->
        let channel = if i >= 9 then i + 1 else i
        {| on = true; part = $"0|%d{i + 1}-%d{channel}"; tuning = tuningKey instrument arr.Tuning |}
    | None ->
        {| on = false; part = ""; tuning = "e-standard" |}

let private settingsJson (entry: Entry) (arrangements: ArrangementNotes list) =
    let indexed = arrangements |> List.indexed
    JsonSerializer.Serialize
        {| offset = 0
           album = entry.Album
           year = entry.Year
           charter = ""
           bpm = ""
           dd = true
           arrangements =
            {| lead = slot "lead" indexed Lead
               rhythm = slot "rhythm" indexed Rhythm
               bass = slot "bass" indexed Bass |} |}

// Abrir
let private safeName (text: string) =
    let clean = String.Join("_", text.Split(Path.GetInvalidFileNameChars(), StringSplitOptions.RemoveEmptyEntries)).Trim()
    if clean = "" then "cancion" else clean

let private readSongNotes (psarc: PSARC) (platform: Platform) (attrs: Attrs list) =
    let folder = Platform.getPathPart platform Platform.Path.SNG
    let counts = Collections.Generic.Dictionary<string, int>()
    // Si hay dos Rhythm, el principal va primero y es el que se marca como arreglo
    [ for a in attrs |> List.sortBy (fun a -> not a.Main) do
          let baseName = Path.GetFileNameWithoutExtension a.Manifest
          match findEntry psarc $"songs/bin/%s{folder}/%s{baseName}.sng" with
          | Some entry ->
              use stream = psarc.GetEntryStream(entry).GetAwaiter().GetResult()
              let sng = SNG.fromStream stream platform |> Async.RunSynchronously
              let seen = match counts.TryGetValue a.Arrangement with | true, n -> n + 1 | _ -> 1
              counts[a.Arrangement] <- seen
              let name = if seen > 1 then $"%s{a.Arrangement} %d{seen}" else a.Arrangement
              let arr = arrangementNotes name sng
              if arr.Notes.Length > 0 then yield arr, sng
          | None -> () ]

/// Pasa el audio de la canción a ogg (el navegador lo abre y ocupa poco) y lo guarda en la biblioteca.
let private extractAudio (psarc: PSARC) (platform: Platform) (dir: string) (attrs: Attrs) (song: Library.Song) (name: string) =
    let folder = Platform.getPathPart platform Platform.Path.Audio
    let bank =
        findBank psarc platform attrs.Bank
        |> Option.defaultWith (fun () -> failwith "el paquete no trae el audio de la canción")
    let fileId =
        use stream = psarc.GetEntryStream(bank).GetAwaiter().GetResult()
        match SoundBank.readFileId stream platform with
        | Ok id -> id
        | Error message -> failwith message
    let wem =
        findEntry psarc $"audio/%s{folder}/%d{uint32 fileId}.wem"
        |> Option.defaultWith (fun () -> failwith "el paquete no trae el audio de la canción")
    let wemPath = Path.Combine(dir, "audio.wem")
    psarc.InflateFile(wem, wemPath).GetAwaiter().GetResult()
    Rocksmith2014.Audio.Conversion.wemToOgg wemPath
    let oggPath = Path.ChangeExtension(wemPath, "ogg")
    use ogg = File.OpenRead oggPath
    Library.saveAsset song "audio" name ogg.CopyTo

/// La letra viene en el arreglo de voz: cada sílaba con su tiempo y sus marcas de fin de palabra y de línea.
let private readLyrics (psarc: PSARC) (platform: Platform) (key: string) =
    let folder = Platform.getPathPart platform Platform.Path.SNG
    readAll psarc
    |> List.tryFind (fun a -> isVocals a.Arrangement && a.Key.Equals(key, StringComparison.OrdinalIgnoreCase))
    |> Option.bind (fun a -> findEntry psarc $"songs/bin/%s{folder}/%s{Path.GetFileNameWithoutExtension a.Manifest}.sng")
    |> Option.map (fun entry ->
        use stream = psarc.GetEntryStream(entry).GetAwaiter().GetResult()
        let sng = SNG.fromStream stream platform |> Async.RunSynchronously
        sng.Vocals |> Array.map (fun v -> v.Time, v.Length, v.Lyric) |> Lyrics.fromVocals)

/// La portada viene en tres tamaños; en un paquete con varias canciones, cada una lleva su clave en el nombre.
let private artEntry (psarc: PSARC) (key: string) (size: int) =
    let suffix = $"_%d{size}.dds"
    let arts = psarc.Manifest |> List.filter (fun n -> n.StartsWith("gfxassets/album_art/", StringComparison.OrdinalIgnoreCase) && n.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
    arts
    |> List.tryFind (fun n -> n.Contains(key, StringComparison.OrdinalIgnoreCase))
    |> Option.orElse (if arts.Length = 1 then Some arts.Head else None)

let private artJpeg (psarc: PSARC) (key: string) (size: int) =
    artEntry psarc key size
    |> Option.map (fun name ->
        use stream = psarc.GetEntryStream(name).GetAwaiter().GetResult()
        use image = new ImageMagick.MagickImage(stream)
        image.Format <- ImageMagick.MagickFormat.Jpeg
        image.Quality <- 88u
        image.ToByteArray())

let private thumbs = Collections.Concurrent.ConcurrentDictionary<string, byte[]>()
let private thumbSize = 64

/// La miniatura para la lista de búsqueda; se guarda en memoria porque la lista se pide muchas veces.
let thumbnail (entry: Entry) =
    let id = $"%s{entry.Path}|%s{entry.Key}"
    match thumbs.TryGetValue id with
    | true, bytes -> Some bytes
    | _ ->
        try
            use psarc = PSARC.OpenFile entry.Path
            artJpeg psarc entry.Key thumbSize
            |> Option.map (fun bytes -> thumbs[id] <- bytes; bytes)
        with _ ->
            None

/// Deja la canción en la biblioteca. Si ya estaba, conserva sus ajustes y su audio.
let openEntry (entry: Entry) =
    let dir = Path.Combine(Path.GetTempPath(), "MidiToDlc", Guid.NewGuid().ToString("N"))
    Directory.CreateDirectory(dir) |> ignore
    try
        use psarc = PSARC.OpenFile entry.Path
        let platform = platformOf entry.Path
        let attrs = readInstrumental psarc |> List.filter (fun a -> a.Key.Equals(entry.Key, StringComparison.OrdinalIgnoreCase))
        let read = readSongNotes psarc platform attrs
        if read.IsEmpty then failwith "Este paquete no trae notas de guitarra ni de bajo."
        let arrangements = read |> List.map fst
        let grid = beatGrid (snd read.Head)
        let baseName = safeName $"%s{entry.Artist} - %s{entry.Title}"
        let midiPath = Path.Combine(dir, baseName + ".mid")
        writeMidi midiPath grid arrangements
        let song, isNew = Library.register [ midiPath, baseName + ".mid" ]
        if isNew then Library.saveSettings song.Id entry.Title entry.Artist (settingsJson entry arrangements) |> ignore
        let audioError =
            if song.AudioName.IsSome then
                None
            else
                try
                    extractAudio psarc platform dir attrs.Head song (baseName + ".ogg")
                    None
                with e ->
                    Some e.Message
        // La letra y la portada se agregan también a las que ya estaban, que se abrieron antes de que existieran
        (try readLyrics psarc platform entry.Key |> Option.iter (Lyrics.save song) with _ -> ())
        if song.ArtName.IsNone then
            try artJpeg psarc entry.Key 256 |> Option.iter (fun bytes -> Library.saveAsset song "art" "portada.jpg" (fun s -> s.Write(bytes, 0, bytes.Length))) with _ -> ()
        (Library.tryFind song.Id).Value, isNew, audioError
    finally
        try Directory.Delete(dir, true) with _ -> ()
