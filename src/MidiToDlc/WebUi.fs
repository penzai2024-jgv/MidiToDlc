/// Interfaz web local (http://localhost:5178) para subir el MIDI y el audio.
module MidiToDlc.WebUi

open System
open System.IO
open System.Threading.Tasks
open Microsoft.AspNetCore.Builder
open Microsoft.AspNetCore.Hosting
open Microsoft.AspNetCore.Http
open Microsoft.AspNetCore.Http.Features
open Microsoft.AspNetCore.StaticFiles
open Microsoft.Extensions.DependencyInjection
open Microsoft.Extensions.FileProviders
open Microsoft.Extensions.Hosting
open Microsoft.Extensions.Logging
open MidiToDlc.Tuning

let outputRoot =
    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Rocksmith CDLC")

let private jobsRoot = Path.Combine(Path.GetTempPath(), "MidiToDlc")

let private saveUpload (dir: string) (file: IFormFile) =
    let path = Path.Combine(dir, Path.GetFileName(file.FileName))
    use stream = File.Create(path)
    file.CopyTo(stream)
    path

let private newJobDir () =
    let dir = Path.Combine(jobsRoot, Guid.NewGuid().ToString("N"))
    Directory.CreateDirectory(dir).FullName

let private field (form: IFormCollection) (name: string) (fallback: string) =
    match form.TryGetValue name with
    | true, v when not (String.IsNullOrWhiteSpace(string v)) -> (string v).Trim()
    | _ -> fallback

let private status () =
    let wwise = try Some(Rocksmith2014.Audio.Wwise.getCLIPath ()) with _ -> None
    {| wwise = Option.toObj wwise
       rocksmithDlc = Option.toObj (DlcBuilder.tryFindRocksmithDlcFolder ())
       outputDir = outputRoot
       audioToMidi = AudioToMidi.isAvailable ()
       tunings = presets |> List.map (fun (k, n, t) -> {| key = k; name = n; offsets = t |}) |}

/// Lo mismo para la app del celular, que no tiene Wwise, Rocksmith ni Demucs: solo importan las afinaciones
let phoneStatus () =
    {| wwise = null; rocksmithDlc = null; outputDir = ""; audioToMidi = false
       tunings = presets |> List.map (fun (k, n, t) -> {| key = k; name = n; offsets = t |}) |}

/// Guarda todos los MIDI subidos (campo "midi", puede venir varias veces) en la carpeta del trabajo.
let private saveMidis (dir: string) (form: IFormCollection) =
    form.Files.GetFiles("midi")
    |> Seq.mapi (fun i file ->
        let path = Path.Combine(dir, $"%d{i}_%s{Path.GetFileName(file.FileName)}")
        use stream = File.Create(path)
        file.CopyTo(stream)
        path)
    |> Seq.toList

let private partJson (p: MidiReader.Part) =
    {| id = p.Id
       name = p.Name
       notes = p.Notes.Length
       minPitch = p.MinPitch
       maxPitch = p.MaxPitch
       looksLikeBass = p.LooksLikeBass
       program = Option.toNullable p.Program
       channel = p.Channel
       // [inicio ms, duración ms, tono, intensidad]
       events =
        p.Notes
        |> Array.map (fun n -> [| round n.TimeMs; round (n.EndMs - n.TimeMs); float n.Pitch; float n.Velocity |]) |}

/// Lo que la página necesita de un MIDI: compases, pulsos y las notas de cada pista
let private midiJson (i: int) (path: string) (fileName: string) =
    let song = MidiReader.load path
    {| file = i
       fileName = fileName
       beats =
        MidiReader.beats song.TempoMap (song.LastNoteEndMs + 4000.0)
        |> List.map (fun b -> [| round b.TimeMs; (if b.IsDownbeat then 1.0 else 0.0); float b.Tick |])
       ticksPerQuarter = MidiReader.ticksPerQuarter song.TempoMap
       key =
        song.KeySignature
        |> Option.map (fun (fifths, minor) -> box {| fifths = fifths; minor = minor |})
        |> Option.toObj
       parts = song.Parts |> List.map partJson
       drums = song.Drums |> List.map partJson |}

let private tracks (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        let paths = saveMidis (newJobDir ()) form

        if paths.IsEmpty then
            return Results.BadRequest {| error = "Falta el archivo MIDI." |}
        else
            try
                return
                    Results.Ok(
                        paths
                        |> List.mapi (fun i path -> midiJson i path (Path.GetFileName(path).Substring(string(i).Length + 1))))
            with e ->
                return Results.BadRequest {| error = $"No se pudo leer el MIDI: %s{e.Message}" |}
    }

let rec private errorMessages (ex: exn) =
    [ yield ex.Message
      if not (isNull ex.InnerException) then yield! errorMessages ex.InnerException ]

/// Lee la lista de pistas que manda la página: [{ file, part, instrument, tuning, standard? }].
let private parseArrangements (json: string) (midiPaths: string list) : DlcBuilder.ArrangementRequest list =
    use doc = Text.Json.JsonDocument.Parse(json)
    [ for el in doc.RootElement.EnumerateArray() do
          let str (name: string) =
              match el.TryGetProperty(name) with
              | true, v when v.ValueKind = Text.Json.JsonValueKind.String -> v.GetString()
              | true, v when v.ValueKind = Text.Json.JsonValueKind.Number -> v.GetRawText()
              | _ -> ""

          let fileIndex = match Int32.TryParse(str "file") with | true, i -> i | _ -> 0
          let instrument = parseInstrument (str "instrument")
          let standard =
              match el.TryGetProperty("standard") with
              | true, v -> v.ValueKind = Text.Json.JsonValueKind.True
              | _ -> false

          yield
              { MidiPath = midiPaths[min fileIndex (midiPaths.Length - 1)]
                PartId = Some(str "part") |> Option.filter ((<>) "")
                Instrument = instrument
                // "standard": se toca en E A D G aunque la canción venga en otra afinación
                Tuning = (if standard then Array.zeroCreate 6 else tryFindPreset (str "tuning") |> Option.defaultValue (Array.zeroCreate 6))
                Playable = standard } ]

/// Digita las pistas marcadas igual que al exportar, sin crear nada, para mostrar la tablatura.
let private preview (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        let dir = newJobDir ()
        try
            try
                let midiPaths = saveMidis dir form
                if midiPaths.IsEmpty then failwith "Falta el archivo MIDI."
                let songs = midiPaths |> List.map (fun p -> p, MidiReader.load p) |> Map.ofList
                return
                    Results.Ok
                        {| ok = true
                           arrangements =
                            parseArrangements (field form "arrangements" "[]") midiPaths
                            |> List.map (fun arr ->
                                let part, octaveDown, moved, events = DlcBuilder.fretPart songs[arr.MidiPath] arr
                                {| partName = part.Name
                                   octaveDown = octaveDown
                                   moved = moved
                                   playable = arr.Playable
                                   midiNotes = part.Notes.Length
                                   openStrings = openStrings arr.Instrument arr.Tuning
                                   // [inicio ms, duración ms, cuerda, traste, tono]
                                   notes =
                                    events
                                    |> List.collect (fun e -> e.Notes)
                                    |> List.map (fun n -> [| round n.TimeMs; round (n.EndMs - n.TimeMs); float n.String; float n.Fret; float n.Pitch |]) |}) |}
            with e ->
                return Results.Ok {| ok = false; error = String.Join("\n", errorMessages e |> List.distinct) |}
        finally
            try Directory.Delete(dir, true) with _ -> ()
    }

let private buildHandler (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        let audio = form.Files.GetFile("audio")

        if form.Files.GetFiles("midi").Count = 0 || isNull audio then
            return Results.BadRequest {| error = "Sube el MIDI y el audio." |}
        else
            try
                let dir = newJobDir ()
                let midiPaths = saveMidis dir form
                let audioPath = saveUpload dir audio
                let art = form.Files.GetFile("art") |> Option.ofObj |> Option.map (saveUpload dir)
                Directory.CreateDirectory(outputRoot) |> ignore

                let request: DlcBuilder.Request =
                    { Arrangements = parseArrangements (field form "arrangements" "[]") midiPaths
                      AudioPath = audioPath
                      Title = field form "title" (Path.GetFileNameWithoutExtension audio.FileName)
                      Artist = field form "artist" "Artista"
                      Album = field form "album" "Custom"
                      Year = (match Int32.TryParse(field form "year" "") with | true, y -> y | _ -> DateTime.Now.Year)
                      Charter = field form "charter" "MidiToDlc"
                      Version = field form "version" "1.0"
                      OffsetMs = (match Double.TryParse(field form "offset" "0", Globalization.CultureInfo.InvariantCulture) with | true, v -> v | _ -> 0.0)
                      AlbumArtPath = art
                      AlbumArtUrl = field form "artUrl" ""
                      OutputDir = outputRoot
                      WwiseConsolePath = None
                      GenerateDD = field form "dd" "true" = "true"
                      CopyToRocksmith = field form "copy" "false" = "true" }

                let! result = DlcBuilder.build request (fun m -> printfn "%s" m) |> Async.StartAsTask
                return
                    Results.Ok
                        {| ok = result.PsarcPath.IsSome
                           psarc = Option.toObj result.PsarcPath
                           download = result.PsarcPath |> Option.map (fun p -> "/api/download?file=" + Uri.EscapeDataString(Path.GetFileName p)) |> Option.toObj
                           copiedTo = Option.toObj result.CopiedTo
                           offsetMs = request.OffsetMs
                           xml = result.XmlPaths
                           log = result.Log |}
            with e ->
                return Results.Ok {| ok = false; error = String.Join("\n", errorMessages e |> List.distinct) |}
    }

/// Carpeta donde queda todo lo que sale de un audio: Documentos\Rocksmith CDLC\<audio>_auto
let private autoDirOf (fileName: string) =
    let name = Text.RegularExpressions.Regex.Replace(Path.GetFileNameWithoutExtension(fileName), @"[^\w\-]+", "_")
    Path.Combine(outputRoot, name + "_auto")

let private autoDir (audio: IFormFile) = autoDirOf audio.FileName

let private outputUrl (route: string) (path: string) =
    route + "?file=" + Uri.EscapeDataString(Path.GetRelativePath(outputRoot, path))

let private stemLabels = Map [ "guitar", "Guitarra"; "bass", "Bajo" ]

/// Primer paso: separa la guitarra y el bajo para escucharlos antes de pasarlos a notas.
let private separateForMidi (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        match form.Files.GetFile("audio") with
        | null -> return Results.BadRequest {| error = "Sube primero el audio." |}
        | audio ->
            try
                let audioPath = saveUpload (newJobDir ()) audio
                let outDir = autoDir audio
                let! stems = AudioToMidi.separateForMidi audioPath outDir (printfn "%s") |> Async.StartAsTask
                return
                    Results.Ok
                        {| ok = true
                           folder = outDir
                           stems = [| for name, path in stems -> {| name = name; label = Map.tryFind name stemLabels |> Option.defaultValue name; url = outputUrl "/api/stem" path |} |] |}
            with e ->
                return Results.Ok {| ok = false; error = String.Join("\n", errorMessages e |> List.distinct) |}
    }

/// Una pista separada para escucharla (solo WAV dentro de la carpeta de salida).
let private stemOutput (ctx: HttpContext) : IResult =
    let path = Path.GetFullPath(Path.Combine(outputRoot, string ctx.Request.Query["file"]))
    if path.StartsWith(Path.GetFullPath(outputRoot) + string Path.DirectorySeparatorChar) && path.EndsWith(".wav") && File.Exists path then
        Results.File(path, "audio/wav", enableRangeProcessing = true)
    else
        Results.NotFound()

/// Qué pista usar para cada instrumento: la subida (Moises, StemKit…), la que separó la app o ninguna.
/// Sin campos "use…" es el flujo de un solo paso: separa y transcribe todo.
let private givenStems (form: IFormCollection) (jobDir: string) (outDir: string) =
    let pick (stem: string) (key: string) =
        match field form ("use" + key) "", form.Files.GetFile(stem + "File") with
        // Cada pista en su carpeta: si se llama igual que el audio o que la otra pista, no lo pisa
        | "file", file when not (isNull file) -> Some(saveUpload (Directory.CreateDirectory(Path.Combine(jobDir, stem)).FullName) file)
        | "file", _ -> failwith $"Falta la pista de {(stemLabels[stem]).ToLowerInvariant()} que quieres usar."
        | "separated", _ ->
            let path = Path.Combine(outDir, stem + ".wav")
            if File.Exists path then Some path
            else failwith "Las pistas separadas ya no están: vuelve a pulsar «Separar pistas»."
        | _ -> None
    if field form "useGuitar" "" = "" && field form "useBass" "" = "" then Ok AudioToMidi.noStems
    else
        let given = { AudioToMidi.Guitar = pick "guitar" "Guitar"; AudioToMidi.Bass = pick "bass" "Bass" }
        if given.Guitar.IsNone && given.Bass.IsNone then Error "Elige al menos una pista para pasar a notas."
        else Ok given

/// Genera el MIDI de guitarra y bajo: separándolos del audio o desde las pistas elegidas.
/// Guarda todo en Documentos\Rocksmith CDLC\<audio>_auto.
let private audioToMidi (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        match form.Files.GetFile("audio") with
        | null -> return Results.BadRequest {| error = "Sube primero el audio." |}
        | audio ->
            let log = ResizeArray<string>()
            try
                let jobDir = newJobDir ()
                let audioPath = saveUpload jobDir audio
                let outDir = autoDir audio
                let say (m: string) = log.Add m; printfn "%s" m
                let bpm =
                    match Double.TryParse(field form "bpm" "", Globalization.NumberStyles.Float, Globalization.CultureInfo.InvariantCulture) with
                    | true, v when v > 0.0 -> Some v
                    | _ -> None
                let given =
                    match givenStems form jobDir outDir with
                    | Ok given -> given
                    | Error message -> failwith message
                let! result = AudioToMidi.generateFrom audioPath outDir bpm given say |> Async.StartAsTask
                return
                    Results.Ok
                        {| ok = true
                           midiName = Path.GetFileName result.MidiPath
                           midiUrl = outputUrl "/api/midi" result.MidiPath
                           folder = outDir
                           guitarNotes = result.GuitarNotes
                           bassNotes = result.BassNotes
                           tempo = result.Tempo
                           log = log |}
            with e ->
                return Results.Ok {| ok = false; error = String.Join("\n", errorMessages e |> List.distinct); log = log |}
    }

/// Mide el desfase entre el primer MIDI subido y el audio.
let private detectOffset (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        let audio = form.Files.GetFile("audio")

        if form.Files.GetFiles("midi").Count = 0 || isNull audio then
            return Results.BadRequest {| error = "Sube el MIDI y el audio." |}
        else
            try
                let dir = newJobDir ()
                let midi = saveMidis dir form |> List.head
                let audioPath = saveUpload dir audio
                let! result = AudioToMidi.detectOffset midi audioPath (fun m -> printfn "%s" m) |> Async.StartAsTask
                return
                    Results.Ok
                        {| ok = true
                           offsetMs = result.OffsetMs
                           spreadMs = result.SpreadMs
                           steady = result.Steady
                           sections = result.SectionCount
                           confirmed = result.Confirmed
                           fromAudio = result.FromAudio |}
            with e ->
                return Results.Ok {| ok = false; error = String.Join("\n", errorMessages e |> List.distinct) |}
    }

/// Devuelve un MIDI generado (solo dentro de la carpeta de salida).
let private midiFile (ctx: HttpContext) : IResult =
    let path = Path.GetFullPath(Path.Combine(outputRoot, string ctx.Request.Query["file"]))
    if path.StartsWith(Path.GetFullPath(outputRoot) + string Path.DirectorySeparatorChar) && path.EndsWith(".mid") && File.Exists path then
        Results.File(path, "audio/midi", Path.GetFileName path)
    else
        Results.NotFound()

let private download (ctx: HttpContext) : IResult =
    let name = Path.GetFileName(string ctx.Request.Query["file"])
    let path = Path.Combine(outputRoot, name)
    if name.EndsWith(".psarc") && File.Exists path then
        Results.File(path, "application/octet-stream", name)
    else
        Results.NotFound()

// Biblioteca
/// Las pistas elegidas como arreglos ("archivo|pista"); si no hay ninguna, cuentan todas.
let private chosenParts (settings: string) =
    try
        use doc = Text.Json.JsonDocument.Parse(settings)
        match doc.RootElement.TryGetProperty "arrangements" with
        | true, arrangements when arrangements.ValueKind = Text.Json.JsonValueKind.Object ->
            [ for a in arrangements.EnumerateObject() do
                  let on = match a.Value.TryGetProperty "on" with | true, v -> v.ValueKind = Text.Json.JsonValueKind.True | _ -> false
                  match a.Value.TryGetProperty "part" with
                  | true, p when on && p.ValueKind = Text.Json.JsonValueKind.String && p.GetString() <> "" -> yield p.GetString()
                  | _ -> () ]
            |> set
        | _ -> Set.empty
    with _ ->
        Set.empty

let private chordWindowMs = 30.0

/// Golpes por segundo del arreglo más rápido (un acorde es un golpe): sirve para ordenar por dificultad.
/// Se guarda junto con los arreglos de los que salió, y se vuelve a calcular si cambian.
let private difficulty (song: Library.Song) =
    let file = Path.Combine(Library.root, song.Id, "dificultad.txt")
    let chosen = chosenParts song.Settings
    let key = String.Join(",", chosen)
    let stored =
        try
            match File.ReadAllLines file with
            | [| value; parts |] when parts = key -> Some(Double.Parse(value, Globalization.CultureInfo.InvariantCulture))
            | _ -> None
        with _ -> None
    match stored with
    | Some value -> value
    | None ->
        let value =
            try
                song.MidiNames
                |> Array.mapi (fun i _ -> i, Library.midiPath song i)
                |> Array.collect (fun (i, path) ->
                    match path with
                    | Some p -> (MidiReader.load p).Parts |> List.toArray |> Array.map (fun part -> $"%d{i}|%s{part.Id}", part)
                    | None -> [||])
                |> Array.filter (fun (id, _) -> chosen.IsEmpty || chosen.Contains id)
                |> Array.map (fun (_, part) ->
                    let span = (part.Notes |> Array.maxBy (fun n -> n.EndMs)).EndMs - part.Notes[0].TimeMs
                    let hits = part.Notes |> Array.distinctBy (fun n -> Math.Round(n.TimeMs / chordWindowMs)) |> Array.length
                    if span <= 0.0 then 0.0 else float hits / (span / 1000.0))
                |> Array.fold max 0.0
            with _ -> 0.0
        (try File.WriteAllLines(file, [| value.ToString("0.###", Globalization.CultureInfo.InvariantCulture); key |]) with _ -> ())
        value

let private songJson (song: Library.Song) =
    {| id = song.Id
       title = song.Title
       artist = song.Artist
       midiNames = song.MidiNames
       audioName = Option.toObj song.AudioName
       artName = Option.toObj song.ArtName
       settings = song.Settings
       updatedAt = song.UpdatedAt
       createdAt = song.CreatedAt
       note = song.Note
       hasLyrics = (try Lyrics.hasLyrics song with _ -> false)
       difficulty = difficulty song
       stems = Library.stemPaths song |> Array.map Library.stemName |}

let private routeSong (ctx: HttpContext) =
    Library.tryFind (string ctx.Request.RouteValues["id"])

let private songs (_: HttpContext) : IResult =
    Results.Ok(Library.list () |> List.map songJson)

/// Guarda los MIDI recién cargados, o encuentra la canción si ya estaba.
let private registerSong (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        let dir = newJobDir ()
        try
            let paths = saveMidis dir form
            if paths.IsEmpty then
                return Results.BadRequest {| error = "Falta el archivo MIDI." |}
            else
                let names = form.Files.GetFiles("midi") |> Seq.map (fun f -> Path.GetFileName f.FileName) |> Seq.toList
                let song, isNew = Library.register (List.zip paths names)
                return Results.Ok {| song = songJson song; isNew = isNew |}
        finally
            try Directory.Delete(dir, true) with _ -> ()
    }

let private saveSongSettings (ctx: HttpContext) : Task<IResult> =
    task {
        use reader = new StreamReader(ctx.Request.Body)
        let! body = reader.ReadToEndAsync()
        use doc = Text.Json.JsonDocument.Parse(body)
        let text (name: string) = doc.RootElement.GetProperty(name).GetString()
        let saved =
            Library.saveSettings
                (string ctx.Request.RouteValues["id"])
                (text "title")
                (text "artist")
                (doc.RootElement.GetProperty("settings").GetRawText())
        return if saved then Results.Ok {| ok = true |} else Results.NotFound()
    }

let private maxNameLength = 200
let private maxNoteLength = 4000

/// Nombre, artista y nota de la canción, desde la biblioteca.
let private saveSongDetails (ctx: HttpContext) : Task<IResult> =
    task {
        use reader = new StreamReader(ctx.Request.Body)
        let! body = reader.ReadToEndAsync()
        let parsed =
            try
                use doc = Text.Json.JsonDocument.Parse(body)
                let text (name: string) =
                    match doc.RootElement.TryGetProperty(name) with
                    | true, v when v.ValueKind = Text.Json.JsonValueKind.String -> v.GetString().Trim()
                    | _ -> ""
                Some(text "title", text "artist", text "note")
            with _ -> None
        match parsed, routeSong ctx with
        | None, _ -> return Results.BadRequest {| error = "Los datos no se entendieron." |}
        | _, None -> return Results.NotFound()
        | Some(title, artist, note), Some song ->
            if title.Length > maxNameLength || artist.Length > maxNameLength then
                return Results.BadRequest {| error = $"El título y el artista pueden tener hasta %d{maxNameLength} letras." |}
            elif note.Length > maxNoteLength then
                return Results.BadRequest {| error = $"La nota puede tener hasta %d{maxNoteLength} letras." |}
            else
                Library.saveDetails song.Id title artist note |> ignore
                return Results.Ok {| song = songJson (Library.tryFind song.Id).Value |}
    }

let private validAsset (kind: string) = kind = "audio" || kind = "art"

let private saveSongAsset (ctx: HttpContext) : Task<IResult> =
    task {
        let kind = string ctx.Request.RouteValues["kind"]
        let! form = ctx.Request.ReadFormAsync()
        match routeSong ctx, form.Files.GetFile("file") with
        | Some song, file when validAsset kind && not (isNull file) ->
            Library.saveAsset song kind (Path.GetFileName file.FileName) file.CopyTo
            return Results.Ok {| song = songJson (Library.tryFind song.Id).Value |}
        | _ ->
            return Results.NotFound()
    }

let private songFile (path: string option) : IResult =
    match path with
    | Some p when File.Exists p -> Results.File(p, "application/octet-stream")
    | _ -> Results.NotFound()

let private songMidi (ctx: HttpContext) : IResult =
    let index = match Int32.TryParse(string ctx.Request.RouteValues["index"]) with | true, i -> i | _ -> -1
    songFile (routeSong ctx |> Option.bind (fun song -> Library.midiPath song index))

/// El MIDI de la canción que pide la ruta {id}/midi/{index}
let private routeMidi (ctx: HttpContext) =
    let index = match Int32.TryParse(string ctx.Request.RouteValues["index"]) with | true, i -> i | _ -> -1
    routeSong ctx |> Option.bind (fun song -> Library.midiPath song index) |> Option.filter File.Exists

/// Si el MIDI tiene cambios a mano (y se puede volver al original)
let private midiEditState (ctx: HttpContext) : IResult =
    match routeMidi ctx with
    | None -> Results.NotFound()
    | Some path -> Results.Ok {| edited = MidiEdit.hasBackup path |}

/// Quita notas de una pista: { part: "pista-canal", notes: [[inicio ms, tono], …] }
let private removeMidiNotes (ctx: HttpContext) : Task<IResult> =
    task {
        match routeMidi ctx with
        | None -> return Results.NotFound()
        | Some path ->
            try
                use! doc = Text.Json.JsonDocument.ParseAsync(ctx.Request.Body)
                let root = doc.RootElement
                let part = root.GetProperty("part").GetString()
                let notes =
                    [ for n in root.GetProperty("notes").EnumerateArray() ->
                          n[0].GetDouble(), n[1].GetInt32() ]
                // Notas unidas: la primera se alarga hasta el final de la última; las demás van en notes
                let lengthen =
                    match root.TryGetProperty("lengthen") with
                    | true, list ->
                        [ for n in list.EnumerateArray() -> n[0].GetDouble(), n[1].GetInt32(), n[2].GetDouble() ]
                    | _ -> []
                // Notas con otro tono: (inicio, tono que tiene, tono nuevo)
                let retune =
                    match root.TryGetProperty("retune") with
                    | true, list ->
                        [ for n in list.EnumerateArray() -> n[0].GetDouble(), n[1].GetInt32(), n[2].GetInt32() ]
                    | _ -> []
                if notes.IsEmpty && lengthen.IsEmpty && retune.IsEmpty then
                    return Results.BadRequest {| error = "No hay cambios para guardar." |}
                else
                    let removed, lengthened, retuned = MidiEdit.editNotes path part notes lengthen retune
                    routeSong ctx |> Option.iter Library.refreshFingerprint
                    return
                        Results.Ok
                            {| removed = removed
                               lengthened = lengthened
                               retuned = retuned
                               edited = MidiEdit.hasBackup path |}
            with e ->
                return Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}
    }

let private restoreMidi (ctx: HttpContext) : IResult =
    match routeMidi ctx with
    | None -> Results.NotFound()
    | Some path ->
        let restored = MidiEdit.restore path
        routeSong ctx |> Option.iter Library.refreshFingerprint
        Results.Ok {| restored = restored |}

let private songAsset (ctx: HttpContext) : IResult =
    let kind = string ctx.Request.RouteValues["kind"]
    songFile (routeSong ctx |> Option.filter (fun _ -> validAsset kind) |> Option.bind (fun song -> Library.assetPath song kind))

/// Pistas separadas: llegan todas juntas y reemplazan a las que hubiera.
let private saveStems (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        let files = form.Files.GetFiles("file") |> Seq.toList
        let isAudio (f: IFormFile) = Library.stemExtensions.Contains((Path.GetExtension f.FileName).ToLowerInvariant())
        match routeSong ctx with
        | None -> return Results.NotFound()
        | Some _ when files.IsEmpty -> return Results.BadRequest {| error = "No llegó ninguna pista." |}
        | Some _ when not (files |> List.forall isAudio) ->
            return Results.BadRequest {| error = "Las pistas tienen que ser wav, mp3, ogg o flac." |}
        | Some song ->
            Library.saveStems song (files |> List.map (fun f -> Path.GetFileName f.FileName, f.CopyTo))
            return Results.Ok {| song = songJson song |}
    }

/// Pistas sacadas del audio que ya tiene la canción (por ejemplo, el del DLC), con Demucs.
/// Guarda en la canción las pistas que salieron de Demucs: (nombre del modelo, ruta del OGG)
let private saveSeparated (song: Library.Song) (stems: (string * string) list) =
    if stems.IsEmpty then failwith "No salió ninguna pista con sonido."
    // Primero la voz y los instrumentos que se suelen tocar; al final lo demás
    let order = [ "vocals"; "guitar"; "bass"; "drums"; "piano"; "other" ]
    let rank (name: string) = match List.tryFindIndex ((=) name) order with Some i -> i | None -> order.Length
    stems
    |> List.sortBy (fst >> rank)
    |> List.map (fun (_, path) -> Path.GetFileName path, (fun (out: Stream) -> use input = File.OpenRead path in input.CopyTo out))
    |> Library.saveStems song

/// Al crear la canción desde un audio ya separado en «Generarlo desde el audio», se queda con esas pistas
/// para tocarla con ellas, sin separar otra vez. Si la canción ya tiene pistas, no las toca.
let private adoptSeparated (ctx: HttpContext) : Task<IResult> =
    task {
        let! form = ctx.Request.ReadFormAsync()
        match routeSong ctx with
        | None -> return Results.NotFound()
        | Some song when Library.stemPaths song |> Array.isEmpty |> not -> return Results.Ok {| song = songJson song; adopted = false |}
        | Some song ->
            let dir = Path.Combine(autoDirOf (field form "audioName" ""), "stems")
            let stems =
                if Directory.Exists dir then
                    [ for path in Directory.GetFiles(dir, "*.ogg") -> Path.GetFileNameWithoutExtension path, path ]
                else []
            if stems.IsEmpty then return Results.Ok {| song = songJson song; adopted = false |}
            else
                try
                    saveSeparated song stems
                    return Results.Ok {| song = songJson song; adopted = true |}
                with e ->
                    return Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}
    }

let private separateStems (ctx: HttpContext) : Task<IResult> =
    task {
        match routeSong ctx with
        | None -> return Results.NotFound()
        | Some song ->
            match Library.assetPath song "audio" |> Option.filter File.Exists with
            | None -> return Results.BadRequest {| error = "La canción no tiene audio para separar." |}
            | Some audio ->
                let dir = newJobDir ()
                try
                    try
                        let! stems = AudioToMidi.separateAll audio dir (printfn "%s") |> Async.StartAsTask
                        saveSeparated song stems
                        return Results.Ok {| song = songJson song |}
                    with e ->
                        return Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}
                finally
                    try Directory.Delete(dir, true) with _ -> ()
    }

let private stemFile (ctx: HttpContext) : IResult =
    let index = match Int32.TryParse(string ctx.Request.RouteValues["index"]) with | true, i -> i | _ -> -1
    songFile (routeSong ctx |> Option.bind (fun song -> Library.stemPaths song |> Array.tryItem index))

/// Una imagen de calor a la vez: cada una ocupa la CPU unos segundos
let private heatGate = new Threading.SemaphoreSlim(1)

/// Imagen de calor de una pista separada (src = su número) o del audio (src = audio), para el editor de notas.
let private songHeat (ctx: HttpContext) : Task<IResult> =
    task {
        match routeSong ctx with
        | None -> return Results.NotFound()
        | Some song ->
            let src = string ctx.Request.Query["src"]
            let source =
                if src = "audio" then Library.assetPath song "audio"
                else
                    match Int32.TryParse src with
                    | true, i -> Library.stemPaths song |> Array.tryItem i
                    | _ -> None
            match source with
            | Some path when File.Exists path ->
                let out = Library.heatPath song path
                try
                    if not (File.Exists out) then
                        do! heatGate.WaitAsync()
                        try
                            if not (File.Exists out) then
                                do! AudioToMidi.heatMap path out (printfn "%s") |> Async.StartAsTask
                        finally
                            heatGate.Release() |> ignore
                    return Results.File(out, "application/octet-stream")
                with e ->
                    return Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}
            | _ -> return Results.NotFound()
    }

let private deleteStems (ctx: HttpContext) : IResult =
    match routeSong ctx with
    | None -> Results.NotFound()
    | Some song ->
        Library.deleteStems song
        Results.Ok {| song = songJson song |}

/// Crea el archivo de texto para CustomsForge con lo guardado de la canción.
let private songCustomsForge (ctx: HttpContext) : Task<IResult> =
  task {
    match routeSong ctx with
    | None -> return Results.NotFound()
    | Some song ->
        use settings = Text.Json.JsonDocument.Parse(song.Settings)
        let saved (name: string) =
            match settings.RootElement.TryGetProperty name with
            | true, v when v.ValueKind = Text.Json.JsonValueKind.String -> v.GetString().Trim()
            | _ -> ""
        let orDefault (fallback: string) (value: string) = if value = "" then fallback else value
        let arrangements =
            match settings.RootElement.TryGetProperty "arrangements" with
            | true, list when list.ValueKind = Text.Json.JsonValueKind.Object ->
                [ for prop in list.EnumerateObject() do
                      let isOn = match prop.Value.TryGetProperty "on" with | true, v -> v.ValueKind = Text.Json.JsonValueKind.True | _ -> false
                      let tuning = match prop.Value.TryGetProperty "tuning" with | true, v -> v.GetString() | _ -> "e-standard"
                      if isOn then
                          match Tuning.tryFindPreset tuning with
                          | Some t -> Tuning.parseInstrument prop.Name, t
                          | None -> () ]
            | _ -> []
        let duration =
            Library.assetPath song "audio"
            |> Option.bind (fun p -> try Some(AudioPrep.lengthMs p) with _ -> None)
        Directory.CreateDirectory(outputRoot) |> ignore
        let! info =
            CustomsForgeInfo.enrich
                { Artist = song.Artist
                  Title = (if song.Title = "" then Path.GetFileNameWithoutExtension song.MidiNames[0] else song.Title)
                  Album = saved "album"
                  AlbumArtUrl = saved "artUrl"
                  Year = saved "year"
                  Version = saved "version" |> orDefault "1.0"
                  DurationMs = duration
                  Arrangements = arrangements
                  Subgenres = []
                  Tags = [] }
            |> Async.StartAsTask
        let path = CustomsForgeInfo.write outputRoot info
        return Results.File(path, "text/plain; charset=utf-8", Path.GetFileName path)
  }

/// Sube a Drive el paquete ya creado y guarda el enlace para el archivo de datos.
let private songDrive (ctx: HttpContext) : Task<IResult> =
    task {
        match routeSong ctx with
        | None -> return Results.NotFound()
        | Some song ->
            use settings = Text.Json.JsonDocument.Parse(song.Settings)
            let version =
                match settings.RootElement.TryGetProperty "version" with
                | true, v when v.ValueKind = Text.Json.JsonValueKind.String && v.GetString().Trim() <> "" -> v.GetString().Trim()
                | _ -> "1.0"
            let title = if song.Title = "" then Path.GetFileNameWithoutExtension song.MidiNames[0] else song.Title
            let package = Path.Combine(outputRoot, CustomsForgeInfo.fileBaseName song.Artist title version + "_p.psarc")
            if not (File.Exists package) then
                return Results.BadRequest {| error = $"Primero crea el paquete: no encontré {Path.GetFileName package}." |}
            else
                match! DriveUpload.upload package with
                | Ok link ->
                    CustomsForgeInfo.saveDownloadLink outputRoot song.Artist title version link
                    return Results.Ok {| link = link |}
                | Error problem ->
                    return Results.BadRequest {| error = problem |}
    }

// Búsqueda de datos y portada en iTunes: es gratis y no pide clave
let private lookupClient =
    let client = new Net.Http.HttpClient(Timeout = TimeSpan.FromSeconds 15.0)
    client.DefaultRequestHeaders.UserAgent.ParseAdd "MidiToDlc/1.1"
    client

let private lookupSong (ctx: HttpContext) : Task<IResult> =
    task {
        let term = Uri.EscapeDataString(string ctx.Request.Query["term"])
        try
            let! body = lookupClient.GetStringAsync $"https://itunes.apple.com/search?term=%s{term}&entity=song&limit=8"
            use doc = Text.Json.JsonDocument.Parse body
            let results =
                [ for item in doc.RootElement.GetProperty("results").EnumerateArray() do
                      let text (name: string) =
                          match item.TryGetProperty name with
                          | true, v when v.ValueKind = Text.Json.JsonValueKind.String -> v.GetString()
                          | _ -> ""
                      {| title = text "trackName"
                         artist = text "artistName"
                         album = text "collectionName"
                         year = (text "releaseDate" |> fun d -> if d.Length >= 4 then d.Substring(0, 4) else "")
                         artUrl = (text "artworkUrl100").Replace("100x100bb", "600x600bb") |} ]
            return Results.Ok {| results = results; error = "" |}
        with _ ->
            return Results.Ok {| results = []; error = "No pude conectarme a iTunes. Revisa tu internet." |}
    }

/// El navegador no puede leer la imagen directamente. Solo se aceptan direcciones de portadas de iTunes.
let private lookupArt (ctx: HttpContext) : Task<IResult> =
    task {
        match Uri.TryCreate(string ctx.Request.Query["url"], UriKind.Absolute) with
        | true, url when url.Scheme = "https" && url.Host.EndsWith ".mzstatic.com" ->
            try
                let! bytes = lookupClient.GetByteArrayAsync url
                return Results.Bytes(bytes, "image/jpeg")
            with _ ->
                return Results.StatusCode 502
        | _ ->
            return Results.BadRequest()
    }

let private songLyrics (ctx: HttpContext) : IResult =
    match routeSong ctx with
    | Some song -> Results.Ok(Lyrics.load song)
    | None -> Results.NotFound()

/// Arma el paquete .mtd de la canción para la app de práctica. ?to=usb lo copia al celular por el cable;
/// si no, lo devuelve para guardarlo y pasarlo como sea. El cuerpo es la vista previa que calculó la página.
let private songPackage (ctx: HttpContext) : Task<IResult> =
    task {
        use reader = new StreamReader(ctx.Request.Body)
        let! preview = reader.ReadToEndAsync()
        match routeSong ctx with
        | None -> return Results.NotFound()
        | Some song ->
            try
                let lyrics = try Lyrics.load song with _ -> [||]
                let tracks =
                    song.MidiNames
                    |> Array.mapi (fun i name -> Library.midiPath song i |> Option.filter File.Exists |> Option.map (fun p -> box (midiJson i p name)))
                    |> Array.choose id
                let path = SongPackage.build song (songJson song) lyrics tracks preview (if String.IsNullOrWhiteSpace song.Title then song.Id else song.Title)
                if string ctx.Request.Query["to"] = "usb" then
                    let sent = PhoneAdb.sendToApp SongPackage.AppId path
                    try Directory.Delete(Path.GetDirectoryName path, true) with _ -> ()
                    match sent with
                    | Ok model -> return Results.Ok {| ok = true; model = model |}
                    | Error why -> return Results.BadRequest {| error = why |}
                else
                    return Results.File(path, "application/octet-stream", Path.GetFileName path)
            with e ->
                return Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}
    }

/// Guarda una copia de la canción en otro tono (?semitones=-1 es medio tono abajo).
let private transposeSong (ctx: HttpContext) : IResult =
    match routeSong ctx, Int32.TryParse(string ctx.Request.Query["semitones"]) with
    | None, _ -> Results.NotFound()
    | Some _, (false, _) -> Results.BadRequest {| error = "Falta cuántos semitonos." |}
    | Some song, (true, semitones) ->
        try
            let copy, isNew = Transpose.create song semitones
            Results.Ok {| song = songJson copy; isNew = isNew |}
        with e ->
            Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}

let private deleteSong (ctx: HttpContext) : IResult =
    match routeSong ctx with
    | Some song ->
        Library.delete song
        Results.Ok {| ok = true |}
    | None -> Results.NotFound()

// Canciones de Rocksmith (.psarc)
let private psarcResultLimit = 100

let private psarcSearch (ctx: HttpContext) : IResult =
    let state = PsarcLibrary.ensureScan (string ctx.Request.Query["folder"])
    let count, found = PsarcLibrary.search (string ctx.Request.Query["q"]) psarcResultLimit
    Results.Ok
        {| folder = state.Folder
           scanning = state.Scanning
           scanned = state.Done
           total = state.Total
           error = state.Error
           count = count
           songs =
            found
            |> Array.map (fun e ->
                {| path = e.Path
                   key = e.Key
                   title = e.Title
                   artist = e.Artist
                   album = e.Album
                   year = e.Year
                   arrangements = e.Arrangements
                   seconds = e.Seconds
                   hasAudio = e.HasAudio
                   hasLyrics = e.HasLyrics |}) |}

/// Miniatura de una canción de la búsqueda; solo de las que están en el índice.
let private psarcArt (ctx: HttpContext) : IResult =
    match PsarcLibrary.tryFindEntry (string ctx.Request.Query["path"]) (string ctx.Request.Query["key"]) with
    | Some entry ->
        match PsarcLibrary.thumbnail entry with
        | Some bytes ->
            ctx.Response.Headers.CacheControl <- "max-age=86400"
            Results.Bytes(bytes, "image/jpeg")
        | None -> Results.NotFound()
    | None -> Results.NotFound()

/// Solo abre lo que salió en la búsqueda: la ruta no puede apuntar a otra parte.
let private psarcOpen (ctx: HttpContext) : Task<IResult> =
    task {
        use reader = new StreamReader(ctx.Request.Body)
        let! body = reader.ReadToEndAsync()
        use doc = Text.Json.JsonDocument.Parse(body)
        let text (name: string) = doc.RootElement.GetProperty(name).GetString()
        match PsarcLibrary.tryFindEntry (text "path") (text "key") with
        | None -> return Results.NotFound {| error = "Esa canción ya no está en la búsqueda." |}
        | Some entry ->
            try
                let! song, isNew, audioError = Task.Run(fun () -> PsarcLibrary.openEntry entry)
                return Results.Ok {| song = songJson song; isNew = isNew; audioError = Option.toObj audioError |}
            with e ->
                return Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}
    }

/// Brave si está instalado (en este PC Chrome se cae al arrancar con la aceleración gráfica); si no, el navegador predeterminado
let private braveExe () =
    [ Environment.SpecialFolder.ProgramFiles; Environment.SpecialFolder.ProgramFilesX86; Environment.SpecialFolder.LocalApplicationData ]
    |> List.map (fun root -> Path.Combine(Environment.GetFolderPath root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"))
    |> List.tryFind File.Exists

let private openInBrowser (url: string) =
    try
        match braveExe () with
        | Some exe ->
            let info = Diagnostics.ProcessStartInfo(exe, UseShellExecute = false)
            info.ArgumentList.Add url
            Diagnostics.Process.Start info |> ignore
        | None -> Diagnostics.Process.Start(Diagnostics.ProcessStartInfo(url, UseShellExecute = true)) |> ignore
    with e ->
        printfn "No pude abrir el navegador (%s). Ábrelo tú en %s" e.Message url

/// Si ya hay un MidiToDlc abierto en ese puerto, abrirlo otra vez solo muestra la página: no se puede usar el mismo puerto dos veces.
let private alreadyRunning (url: string) =
    try
        use client = new Net.Http.HttpClient(Timeout = TimeSpan.FromSeconds 2.0)
        client.GetAsync($"%s{url}/api/status").GetAwaiter().GetResult().IsSuccessStatusCode
    with _ ->
        false

// Video del celular
let private videoUpload (ctx: HttpContext) : Task<IResult> =
    task {
        let! name = PhoneVideo.save ctx.Request.Body (string ctx.Request.Query["ext"])
        return Results.Ok {| id = name |}
    }

let private videoMerge (ctx: HttpContext) : Task<IResult> =
    task {
        use! doc = Text.Json.JsonDocument.ParseAsync ctx.Request.Body
        let text (key: string) = match doc.RootElement.TryGetProperty key with | true, v -> v.GetString() | _ -> ""
        try
            return Results.Ok {| job = PhoneVideo.start (text "layer") (text "phone") (text "name") (text "audio") |}
        with e ->
            return Results.Ok {| error = e.Message |}
    }

/// Los tramos del video del celular dentro de la canción (para un video ya grabado, con partes repetidas)
let private videoSegments (ctx: HttpContext) : Task<IResult> =
    task {
        use! doc = Text.Json.JsonDocument.ParseAsync ctx.Request.Body
        let text (key: string) = match doc.RootElement.TryGetProperty key with | true, v -> v.GetString() | _ -> ""
        try
            let audio =
                Library.tryFind (text "song")
                |> Option.bind (fun s -> Library.assetPath s "audio")
                |> Option.filter File.Exists
                |> Option.defaultWith (fun () -> failwith "La canción no tiene audio: sin él no puedo ubicar tu video.")
            let! found = Task.Run(fun () -> PhoneVideo.segments audio (text "phone"))
            return Results.Ok {| ok = true; segments = found |> List.map (fun s -> {| phone = s.Phone; song = s.Song; length = s.Length |}) |}
        with e ->
            return Results.Ok {| ok = false; error = e.Message |}
    }

let private videoJob (ctx: HttpContext) : IResult =
    match PhoneVideo.job (string ctx.Request.RouteValues["id"]) with
    | Some j ->
        Results.Ok {| state = j.State; progress = j.Progress; offset = j.OffsetS; file = Path.GetFileName j.File; error = j.Error; clipped = j.Clipped; audio = j.Audio |}
    | None -> Results.NotFound()

let private videoReveal (ctx: HttpContext) : IResult =
    if PhoneVideo.reveal (string ctx.Request.RouteValues["id"]) then Results.Ok() else Results.NotFound()

// Estudio de videos: solo desde este PC
let private localOnly (ctx: HttpContext) (work: unit -> Task<IResult>) : Task<IResult> =
    if not (Lan.isLocal ctx) then Task.FromResult(Results.StatusCode 403) else work ()

let private studioError (e: exn) = Results.BadRequest {| error = e.Message |}

// Lo que también puede pedir el celular enlazado con el PIN (Lan.guard ya rechazó a cualquier otro)
let private linked (_: HttpContext) (work: unit -> Task<IResult>) : Task<IResult> = work ()

/// La dirección con la que el navegador oculto del PC abre la app; la fija `run`
let mutable private studioBaseUrl = ""

/// Una lista de números del JSON (los volúmenes de las pistas); lo que no sea número cuenta como "como viene"
let private numbers (root: Text.Json.JsonElement) (name: string) =
    match root.TryGetProperty name with
    | true, v when v.ValueKind = Text.Json.JsonValueKind.Array ->
        [ for x in v.EnumerateArray() |> Seq.truncate 32 ->
              if x.ValueKind = Text.Json.JsonValueKind.Number then x.GetDouble() else nan ]
    | _ -> []

let private studioStart (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        task {
            try
                use! doc = Text.Json.JsonDocument.ParseAsync(ctx.Request.Body)
                let root = doc.RootElement
                let text (name: string) =
                    match root.TryGetProperty name with
                    | true, v when v.ValueKind = Text.Json.JsonValueKind.String -> v.GetString()
                    | _ -> ""
                let number (name: string) =
                    match root.TryGetProperty name with
                    | true, v when v.ValueKind = Text.Json.JsonValueKind.Number -> v.GetDouble()
                    | _ -> nan
                match Library.tryFind (text "songId") with
                | None -> return Results.NotFound {| error = "No encontré la canción." |}
                | Some song ->
                    let fade = match root.TryGetProperty "fade" with | true, v -> v.ValueKind = Text.Json.JsonValueKind.True | _ -> false
                    let id = Studio.start song (text "audio") (text "without") (numbers root "stemVolumes") (number "from") (number "length") (text "name") fade
                    return Results.Ok {| job = id; fps = Studio.fps |}
            with e -> return studioError e
        })

let private studioListen (ctx: HttpContext) : Task<IResult> =
    linked ctx (fun () ->
        task {
            try
                use! doc = Text.Json.JsonDocument.ParseAsync(ctx.Request.Body)
                let root = doc.RootElement
                let text (name: string) =
                    match root.TryGetProperty name with
                    | true, v when v.ValueKind = Text.Json.JsonValueKind.String -> v.GetString()
                    | _ -> ""
                let number (name: string) =
                    match root.TryGetProperty name with
                    | true, v when v.ValueKind = Text.Json.JsonValueKind.Number -> v.GetDouble()
                    | _ -> nan
                match Library.tryFind (text "songId") with
                | None -> return Results.NotFound {| error = "No encontré la canción." |}
                | Some song ->
                    let! bytes = Studio.listen song (text "audio") (text "without") (numbers root "stemVolumes") (number "from") (number "length")
                    return Results.File(bytes, "audio/wav")
            with e -> return studioError e
        })

/// La voz sacada del audio (notas en segundos del audio), o vacía si no se ha sacado
let private studioVoice (ctx: HttpContext) : Task<IResult> =
    linked ctx (fun () ->
        match routeSong ctx with
        | None -> Task.FromResult(Results.NotFound())
        | Some song ->
            Task.FromResult(Results.Ok {| notes = Studio.loadPart song Studio.voicePart
                                          hasVocals = (Studio.partStem song Studio.voicePart).IsSome
                                          drums = Studio.loadPart song Studio.drumsPart
                                          hasDrums = (Studio.partStem song Studio.drumsPart).IsSome
                                          stems = Library.stemPaths song |> Array.map Library.stemName |}))

/// Saca la voz o la batería: usa la pista separada y, si la canción no tiene pistas, primero la separa (y se las queda)
let private makePart (part: Studio.StemPart) (ctx: HttpContext) : Task<IResult> =
    linked ctx (fun () ->
        task {
            match routeSong ctx with
            | None -> return Results.NotFound()
            | Some song ->
                try
                    let! vocals =
                        task {
                            match Studio.partStem song part with
                            | Some path -> return path
                            | None when Library.stemPaths song |> Array.isEmpty |> not ->
                                return failwith $"Entre las pistas separadas de esta canción no hay una de %s{part.Name}."
                            | None ->
                                let audio =
                                    Library.assetPath song "audio" |> Option.filter File.Exists
                                    |> Option.defaultWith (fun () -> failwith "La canción no tiene audio para sacarle la voz.")
                                let dir = newJobDir ()
                                try
                                    let! stems = AudioToMidi.separateAll audio dir (printfn "%s") |> Async.StartAsTask
                                    saveSeparated song stems
                                finally
                                    try Directory.Delete(dir, true) with _ -> ()
                                return
                                    Studio.partStem song part
                                    |> Option.defaultWith (fun () -> failwith $"Al separar la canción no salió %s{part.Name}.")
                        }
                    let! notes = AudioToMidi.transcribeStem part.Mode vocals (printfn "%s") |> Async.StartAsTask
                    if notes.Length = 0 then failwith $"No se oyeron notas en la %s{part.Name}."
                    Studio.savePart song part notes
                    return Results.Ok {| notes = notes; song = songJson song |}
                with e ->
                    return Results.BadRequest {| error = String.Join(" ", errorMessages e |> List.distinct) |}
        })

/// El celular pide un video: lo dibuja este PC en un navegador sin ventana
let private remoteStart (ctx: HttpContext) : Task<IResult> =
    task {
        try
            use reader = new StreamReader(ctx.Request.Body)
            let! body = reader.ReadToEndAsync()
            if body.Length > 200_000 then failwith "Los ajustes del video son demasiado grandes."
            use doc = Text.Json.JsonDocument.Parse body
            let songId =
                match doc.RootElement.TryGetProperty "songId" with
                | true, v when v.ValueKind = Text.Json.JsonValueKind.String -> v.GetString()
                | _ -> ""
            match Library.tryFind songId with
            | None -> return Results.NotFound {| error = "No encontré la canción." |}
            | Some _ -> return Results.Ok {| id = Studio.remoteStart body studioBaseUrl |}
        with e -> return studioError e
    }

let private remoteId (ctx: HttpContext) = string ctx.Request.RouteValues["id"]

let private remoteParams (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        match Studio.remoteParams (remoteId ctx) with
        | Some json -> Task.FromResult(Results.Text(json, "application/json"))
        | None -> Task.FromResult(Results.NotFound()))

let private remoteReport (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        task {
            try
                let! status = ctx.Request.ReadFromJsonAsync<Studio.RemoteStatus>()
                let clean (text: string) = if isNull text then "" else text.Substring(0, min text.Length 500)
                let status =
                    { status with
                        State = (match status.State with | "done" | "error" -> status.State | _ -> "working")
                        Message = clean status.Message; Job = clean status.Job; Name = clean status.Name }
                return if Studio.remoteReport (remoteId ctx) status then Results.Ok() else Results.NotFound()
            with e -> return studioError e
        })

let private remoteStatus (ctx: HttpContext) : IResult =
    match Studio.remoteStatus (remoteId ctx) with
    | Some status -> Results.Ok status
    | None -> Results.NotFound()

let private remoteCancel (ctx: HttpContext) : IResult =
    Studio.remoteCancel (remoteId ctx)
    Results.Ok()

let private studioVideo (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        task {
            let! ok = Studio.append (string ctx.Request.RouteValues["id"]) ctx.Request.Body
            return if ok then Results.Ok() else Results.NotFound()
        })

let private studioAudio (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        task {
            let! ok = Studio.saveAudio (string ctx.Request.RouteValues["id"]) ctx.Request.Body
            return if ok then Results.Ok() else Results.NotFound()
        })

let private studioFinish (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        task {
            try
                let! path = Studio.finish (string ctx.Request.RouteValues["id"])
                return Results.Ok {| name = Path.GetFileName path; folder = Studio.videosRoot |}
            with e -> return studioError e
        })

let private studioCancel (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        Studio.cancel (string ctx.Request.RouteValues["id"])
        Task.FromResult(Results.Ok()))

let private studioFile (ctx: HttpContext) : Task<IResult> =
    linked ctx (fun () ->
        match Studio.filePath (string ctx.Request.RouteValues["id"]) with
        | Some path -> Task.FromResult(Results.File(path, "video/mp4", enableRangeProcessing = true))
        | None -> Task.FromResult(Results.NotFound()))

let private studioReveal (ctx: HttpContext) : Task<IResult> =
    localOnly ctx (fun () ->
        Task.FromResult(if Studio.reveal (string ctx.Request.RouteValues["id"]) then Results.Ok() else Results.NotFound()))

// El celular por USB (adb)
let private usbResult (r: Result<'a, string>) =
    match r with
    | Ok v -> Results.Ok {| ok = true; value = box v |}
    | Error why -> Results.Ok {| ok = false; error = why |}

let private usbAction (action: unit -> 'a) : IResult =
    try Results.Ok {| ok = true; value = box (action ()) |}
    with e -> Results.Ok {| ok = false; error = e.Message |}

let private usbFetch (ctx: HttpContext) : IResult =
    match PhoneAdb.fetch (string ctx.Request.RouteValues["id"]) with
    | Some f -> Results.Ok {| state = f.State; video = f.Video; error = f.Error |}
    | None -> Results.NotFound()

let run (port: int) (openBrowser: bool) =
  let url = $"http://localhost:%d{port}"
  studioBaseUrl <- url
  if alreadyRunning url then
    printfn "MidiToDlc ya estaba abierto: se abre la página %s." url
    if openBrowser then openInBrowser url
  else
    // Canciones editadas con versiones anteriores: que se sigan reconociendo por su MIDI editado
    (try Library.refreshEditedFingerprints () with e -> printfn "No se pudieron revisar las canciones editadas: %s" e.Message)
    let builder = WebApplication.CreateBuilder(WebApplicationOptions(ContentRootPath = AppContext.BaseDirectory))
    builder.Logging.SetMinimumLevel(LogLevel.Warning) |> ignore
    let lanPort = port + 1
    let lanHosts = Lan.addresses ()
    // Si no se puede crear el certificado o el puerto está ocupado, la app sigue sola en el PC
    let lanCert =
        try
            let probe = new Net.Sockets.TcpListener(Net.IPAddress.Any, lanPort)
            probe.Start()
            probe.Stop()
            Some(Lan.certificate lanHosts)
        with e ->
            printfn "Acceso desde el celular desactivado: %s" e.Message
            None
    builder.WebHost.ConfigureKestrel(fun o ->
        o.Limits.MaxRequestBodySize <- Nullable 2_000_000_000L
        o.ListenLocalhost port
        lanCert |> Option.iter (fun cert ->
            o.ListenAnyIP(lanPort, fun l -> l.UseHttps(cert: Security.Cryptography.X509Certificates.X509Certificate2) |> ignore))) |> ignore
    builder.Services.Configure<FormOptions>(fun (o: FormOptions) -> o.MultipartBodyLengthLimit <- 2_000_000_000L) |> ignore

    let app = builder.Build()
    app.Use(Func<HttpContext, RequestDelegate, Task>(Lan.guard)) |> ignore
    app.MapPost("/lan/login", Func<HttpContext, Task<IResult>>(Lan.login)) |> ignore
    // Solo el propio PC puede ver el PIN y las direcciones
    app.MapGet("/api/lan", Func<HttpContext, IResult>(fun ctx ->
        if not (Lan.isLocal ctx) then Results.StatusCode 403
        else
            Results.Ok {| enabled = lanCert.IsSome
                          pin = Lan.keys.Value.Pin
                          urls = lanHosts |> Array.map (fun h -> $"https://%s{h}:%d{lanPort}") |})) |> ignore
    app.MapGet("/api/lan/qr/{index:int}", Func<HttpContext, IResult>(fun ctx ->
        let i = int (string ctx.Request.RouteValues["index"])
        if not (Lan.isLocal ctx) then Results.StatusCode 403
        elif i < 0 || i >= lanHosts.Length then Results.NotFound()
        else Results.Text(Lan.qrSvg $"https://%s{lanHosts[i]}:%d{lanPort}", "image/svg+xml"))) |> ignore
    let files = new PhysicalFileProvider(Path.Combine(AppContext.BaseDirectory, "wwwroot"))
    app.UseDefaultFiles(DefaultFilesOptions(FileProvider = files)) |> ignore
    let contentTypes = FileExtensionContentTypeProvider()
    contentTypes.Mappings[".sf3"] <- "application/octet-stream"
    // "no-cache": el navegador (sobre todo el del celular) revisa si hay versión nueva antes de usar su copia
    app.UseStaticFiles(
        StaticFileOptions(
            FileProvider = files,
            ContentTypeProvider = contentTypes,
            OnPrepareResponse = fun r -> r.Context.Response.Headers.CacheControl <- "no-cache")) |> ignore

    app.MapGet("/api/status", Func<obj>(fun () -> box (status ()))) |> ignore
    app.MapPost("/api/tracks", Func<HttpContext, Task<IResult>>(tracks)) |> ignore
    app.MapPost("/api/preview", Func<HttpContext, Task<IResult>>(preview)) |> ignore
    app.MapPost("/api/build", Func<HttpContext, Task<IResult>>(buildHandler)) |> ignore
    app.MapPost("/api/audio2midi", Func<HttpContext, Task<IResult>>(audioToMidi)) |> ignore
    app.MapPost("/api/audio2midi/separate", Func<HttpContext, Task<IResult>>(separateForMidi)) |> ignore
    app.MapGet("/api/stem", Func<HttpContext, IResult>(stemOutput)) |> ignore
    app.MapPost("/api/desfase", Func<HttpContext, Task<IResult>>(detectOffset)) |> ignore
    app.MapGet("/api/midi", Func<HttpContext, IResult>(midiFile)) |> ignore
    app.MapGet("/api/download", Func<HttpContext, IResult>(download)) |> ignore
    app.MapGet("/api/songs", Func<HttpContext, IResult>(songs)) |> ignore
    app.MapPost("/api/songs", Func<HttpContext, Task<IResult>>(registerSong)) |> ignore
    app.MapPost("/api/songs/{id}/settings", Func<HttpContext, Task<IResult>>(saveSongSettings)) |> ignore
    app.MapPost("/api/songs/{id}/details", Func<HttpContext, Task<IResult>>(saveSongDetails)) |> ignore
    app.MapPost("/api/songs/{id}/files/{kind}", Func<HttpContext, Task<IResult>>(saveSongAsset)) |> ignore
    app.MapGet("/api/songs/{id}/files/{kind}", Func<HttpContext, IResult>(songAsset)) |> ignore
    app.MapGet("/api/songs/{id}/midi/{index}", Func<HttpContext, IResult>(songMidi)) |> ignore
    app.MapGet("/api/songs/{id}/midi/{index}/edit", Func<HttpContext, IResult>(midiEditState)) |> ignore
    app.MapPost("/api/songs/{id}/midi/{index}/remove", Func<HttpContext, Task<IResult>>(removeMidiNotes)) |> ignore
    app.MapPost("/api/songs/{id}/midi/{index}/restore", Func<HttpContext, IResult>(restoreMidi)) |> ignore
    app.MapPost("/api/songs/{id}/stems", Func<HttpContext, Task<IResult>>(saveStems)) |> ignore
    app.MapPost("/api/songs/{id}/stems/separate", Func<HttpContext, Task<IResult>>(separateStems)) |> ignore
    app.MapPost("/api/songs/{id}/stems/adopt", Func<HttpContext, Task<IResult>>(adoptSeparated)) |> ignore
    app.MapGet("/api/songs/{id}/stems/{index}", Func<HttpContext, IResult>(stemFile)) |> ignore
    app.MapDelete("/api/songs/{id}/stems", Func<HttpContext, IResult>(deleteStems)) |> ignore
    app.MapGet("/api/songs/{id}/heat", Func<HttpContext, Task<IResult>>(songHeat)) |> ignore
    app.MapGet("/api/songs/{id}/customsforge", Func<HttpContext, Task<IResult>>(songCustomsForge)) |> ignore
    app.MapPost("/api/songs/{id}/drive", Func<HttpContext, Task<IResult>>(songDrive)) |> ignore
    app.MapGet("/api/lookup", Func<HttpContext, Task<IResult>>(lookupSong)) |> ignore
    app.MapGet("/api/lookup/art", Func<HttpContext, Task<IResult>>(lookupArt)) |> ignore
    app.MapDelete("/api/songs/{id}", Func<HttpContext, IResult>(deleteSong)) |> ignore
    app.MapGet("/api/psarc", Func<HttpContext, IResult>(psarcSearch)) |> ignore
    app.MapGet("/api/psarc/art", Func<HttpContext, IResult>(psarcArt)) |> ignore
    app.MapGet("/api/songs/{id}/lyrics", Func<HttpContext, IResult>(songLyrics)) |> ignore
    app.MapPost("/api/songs/{id}/package", Func<HttpContext, Task<IResult>>(songPackage)) |> ignore
    app.MapPost("/api/songs/{id}/transpose", Func<HttpContext, IResult>(transposeSong)) |> ignore
    app.MapPost("/api/psarc/open", Func<HttpContext, Task<IResult>>(psarcOpen)) |> ignore
    app.MapPost("/api/video/upload", Func<HttpContext, Task<IResult>>(videoUpload)) |> ignore
    app.MapGet("/api/phone/usb", Func<IResult>(fun () -> usbAction (fun () -> match PhoneAdb.device () with Ok d -> d.Model | Error why -> failwith why))) |> ignore
    app.MapPost("/api/phone/usb/prepare", Func<IResult>(fun () -> usbResult (PhoneAdb.prepare ()))) |> ignore
    app.MapPost("/api/phone/usb/start", Func<IResult>(fun () -> usbAction PhoneAdb.start)) |> ignore
    app.MapPost("/api/phone/usb/stop", Func<IResult>(fun () -> usbAction PhoneAdb.stop)) |> ignore
    app.MapPost("/api/phone/usb/test", Func<IResult>(fun () -> usbAction (fun () -> PhoneVideo.check (PhoneAdb.testClip ())))) |> ignore
    app.MapGet("/api/phone/usb/videos", Func<IResult>(fun () -> usbAction (fun () -> match PhoneAdb.device () with Ok _ -> PhoneAdb.videos () |> Array.truncate 15 | Error why -> failwith why))) |> ignore
    app.MapPost("/api/phone/usb/pull", Func<HttpContext, IResult>(fun ctx -> usbResult (PhoneAdb.pullVideo (string ctx.Request.Query["path"])))) |> ignore
    app.MapPost("/api/phone/usb/newest", Func<IResult>(fun () -> usbResult (PhoneAdb.pullNewest ()))) |> ignore
    app.MapGet("/api/phone/usb/fetch/{id}", Func<HttpContext, IResult>(usbFetch)) |> ignore
    app.MapPost("/api/phone/usb/mirror", Func<HttpContext, IResult>(fun ctx -> usbResult (PhoneAdb.mirror (string ctx.Request.Query["orientation"])))) |> ignore
    app.MapPost("/api/video/merge", Func<HttpContext, Task<IResult>>(videoMerge)) |> ignore
    app.MapPost("/api/video/segments", Func<HttpContext, Task<IResult>>(videoSegments)) |> ignore
    app.MapGet("/api/video/merge/{id}", Func<HttpContext, IResult>(videoJob)) |> ignore
    app.MapPost("/api/video/merge/{id}/reveal", Func<HttpContext, IResult>(videoReveal)) |> ignore
    app.MapPost("/api/studio/start", Func<HttpContext, Task<IResult>>(studioStart)) |> ignore
    app.MapPost("/api/studio/listen", Func<HttpContext, Task<IResult>>(studioListen)) |> ignore
    app.MapPost("/api/studio/remote", Func<HttpContext, Task<IResult>>(remoteStart)) |> ignore
    app.MapGet("/api/studio/remote/{id}/params", Func<HttpContext, Task<IResult>>(remoteParams)) |> ignore
    app.MapPost("/api/studio/remote/{id}/status", Func<HttpContext, Task<IResult>>(remoteReport)) |> ignore
    app.MapGet("/api/studio/remote/{id}", Func<HttpContext, IResult>(remoteStatus)) |> ignore
    app.MapDelete("/api/studio/remote/{id}", Func<HttpContext, IResult>(remoteCancel)) |> ignore
    app.MapGet("/api/songs/{id}/voice", Func<HttpContext, Task<IResult>>(studioVoice)) |> ignore
    app.MapPost("/api/songs/{id}/voice", Func<HttpContext, Task<IResult>>(makePart Studio.voicePart)) |> ignore
    app.MapPost("/api/songs/{id}/drums", Func<HttpContext, Task<IResult>>(makePart Studio.drumsPart)) |> ignore
    app.MapPost("/api/studio/{id}/video", Func<HttpContext, Task<IResult>>(studioVideo)) |> ignore
    app.MapPost("/api/studio/{id}/audio", Func<HttpContext, Task<IResult>>(studioAudio)) |> ignore
    app.MapPost("/api/studio/{id}/finish", Func<HttpContext, Task<IResult>>(studioFinish)) |> ignore
    app.MapDelete("/api/studio/{id}", Func<HttpContext, Task<IResult>>(studioCancel)) |> ignore
    app.MapGet("/api/studio/{id}/file", Func<HttpContext, Task<IResult>>(studioFile)) |> ignore
    app.MapPost("/api/studio/{id}/reveal", Func<HttpContext, Task<IResult>>(studioReveal)) |> ignore

    let url = $"http://localhost:%d{port}"
    printfn "MidiToDlc abierto en %s  (cierra esta ventana para salir)" url
    if openBrowser then
        app.Lifetime.ApplicationStarted.Register(fun () -> openInBrowser url) |> ignore
    app.Run()
