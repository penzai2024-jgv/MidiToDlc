module MidiToDlc.Program

open System
open System.IO
open MidiToDlc.Tuning

let private usage () =
    printfn """MidiToDlc - convierte MIDI + audio en una canción para Rocksmith 2014

Uso:
  MidiToDlc                      Abre la interfaz en el navegador
  MidiToDlc pistas <archivo.mid> Lista las pistas del MIDI
  MidiToDlc desde-audio <cancion.mp3> [--bpm <tempo aprox.>] [--salida <carpeta>]
                                 Genera el MIDI de guitarra y bajo desde el audio (Demucs + Basic Pitch)
  MidiToDlc desfase <archivo.mid> <cancion.mp3>
                                 Mide cuántos ms hay que desplazar las notas para que coincidan con el audio
  MidiToDlc crear [--midi <m.mid>] --audio <cancion.mp3> --titulo "..." --artista "..."
        [--album "..."] [--anio 2024] [--version 1.0]
        [--lead <id|auto>] [--rhythm <id|auto>] [--bajo <id|auto>]   pistas a incluir en el mismo paquete
        [--midi-lead <m.mid>] [--midi-rhythm <m.mid>] [--midi-bajo <m.mid>]   MIDI propio para esa pista
        [--afinacion e-standard|drop-d|eb-standard|d-standard|drop-c#|drop-c] [--afinacion-bajo ...]
        [--pista <id>] [--instrumento lead|rhythm|bass]   (forma corta: una sola pista)
        [--offset <ms|auto>] [--portada <img>] [--salida <carpeta>] [--wwise <WwiseConsole.exe>]
        [--sin-dd] [--copiar]
        Sin --midi, el MIDI se genera desde el audio y se crean guitarra Lead y bajo."""

let private parseArgs (args: string list) =
    let rec go (args: string list) (acc: Map<string, string>) =
        match args with
        | key :: value :: rest when key.StartsWith "--" && not (value.StartsWith "--") -> go rest (acc.Add(key.TrimStart('-'), value))
        | key :: rest when key.StartsWith "--" -> go rest (acc.Add(key.TrimStart('-'), "true"))
        | _ :: rest -> go rest acc
        | [] -> acc
    go args Map.empty

/// Genera el MIDI de guitarra y bajo desde el audio y devuelve su ruta.
let private generateMidi (audio: string) (outputDir: string) (bpm: float option) =
    let name = Text.RegularExpressions.Regex.Replace(Path.GetFileNameWithoutExtension audio, @"[^\w\-]+", "_")
    let result = AudioToMidi.generate (Path.GetFullPath audio) (Path.Combine(outputDir, name + "_auto")) bpm (printfn "%s") |> Async.RunSynchronously
    printfn "MIDI listo: %d notas de guitarra, %d de bajo, tempo aprox. %.0f BPM." result.GuitarNotes result.BassNotes result.Tempo
    result.MidiPath

/// Mide el desfase entre el MIDI y el audio, y avisa si no se puede confiar en él o si un solo número no alcanza.
let private detectOffset (midi: string) (audio: string) =
    let result = AudioToMidi.detectOffset (Path.GetFullPath midi) (Path.GetFullPath audio) (printfn "%s") |> Async.RunSynchronously
    if result.Confirmed then
        printfn "Desfase: %.0f ms" result.OffsetMs
        if not result.Steady then
            printfn "Aviso: el desfase varía unos %.0f ms entre tramos de la canción. Un solo valor no la deja sincronizada del todo." result.SpreadMs
    else
        printfn "Desfase sin confirmar: %.0f ms. El principio del audio no coincide con el del MIDI: puede ser otra canción u otra versión, o una intro que el MIDI no tiene." result.OffsetMs
    result

let private create (opts: Map<string, string>) =
    let get k = opts.TryFind k
    let require k = get k |> Option.defaultWith (fun () -> failwith $"Falta --%s{k}")
    let audio = require "audio"
    let outputDir = get "salida" |> Option.defaultValue WebUi.outputRoot |> Path.GetFullPath

    // Sin --midi: se genera desde el audio y se usan guitarra y bajo
    let autoMidi =
        match get "midi" with
        | Some _ -> None
        | None ->
            printfn "No se indicó --midi: se generará desde el audio (guitarra y bajo)."
            Some (generateMidi audio outputDir (get "bpm" |> Option.map (fun s -> Double.Parse(s, Globalization.CultureInfo.InvariantCulture))))

    let opts =
        match autoMidi with
        | Some midi ->
            let opts = opts.Add("midi", midi)
            if [ "lead"; "rhythm"; "bajo"; "pista" ] |> List.exists opts.ContainsKey then opts
            else opts.Add("lead", "auto").Add("bajo", "auto")
        | None -> opts

    let get k = opts.TryFind k
    let require k = get k |> Option.defaultWith (fun () -> failwith $"Falta --%s{k}")

    let tuning key =
        get key
        |> Option.map (fun k -> tryFindPreset k |> Option.defaultWith (fun () -> failwith $"Afinación desconocida: %s{k}"))
        |> Option.defaultValue (Array.zeroCreate 6)

    let arrangement (instrument: Instrument) (partOpt: string) (midiOpt: string) : DlcBuilder.ArrangementRequest option =
        get partOpt
        |> Option.map (fun part ->
            { MidiPath = get midiOpt |> Option.defaultWith (fun () -> require "midi")
              PartId = (if part = "auto" || part = "true" then None else Some part)
              Instrument = instrument
              Tuning = tuning (if instrument = Bass && opts.ContainsKey "afinacion-bajo" then "afinacion-bajo" else "afinacion")
              Playable = false })

    let arrangements =
        match List.choose id [ arrangement Lead "lead" "midi-lead"; arrangement Rhythm "rhythm" "midi-rhythm"; arrangement Bass "bajo" "midi-bajo" ] with
        | [] ->
            let single: DlcBuilder.ArrangementRequest =
                { MidiPath = require "midi"
                  PartId = get "pista"
                  Instrument = get "instrumento" |> Option.map parseInstrument |> Option.defaultValue Lead
                  Tuning = tuning "afinacion"
                  Playable = false }
            [ single ]
        | list -> list

    let request: DlcBuilder.Request =
        { Arrangements = arrangements
          AudioPath = audio
          Title = get "titulo" |> Option.defaultValue (Path.GetFileNameWithoutExtension audio)
          Artist = get "artista" |> Option.defaultValue "Artista"
          Album = get "album" |> Option.defaultValue "Custom"
          Year = get "anio" |> Option.map int |> Option.defaultValue DateTime.Now.Year
          Charter = get "autor" |> Option.defaultValue "MidiToDlc"
          Version = get "version" |> Option.defaultValue "1.0"
          OffsetMs =
            match get "offset" with
            | Some "auto" ->
                let detected = detectOffset arrangements.Head.MidiPath audio
                if not detected.Confirmed then
                    failwith "No se creó la canción: revisa que el MIDI y el audio sean de la misma versión. Si lo son, indica el valor con --offset <ms>."
                detected.OffsetMs
            | Some s -> Double.Parse(s, Globalization.CultureInfo.InvariantCulture)
            | None -> 0.0
          AlbumArtPath = get "portada"
          AlbumArtUrl = ""
          OutputDir = outputDir
          WwiseConsolePath = get "wwise"
          GenerateDD = not (opts.ContainsKey "sin-dd")
          CopyToRocksmith = opts.ContainsKey "copiar" }

    Directory.CreateDirectory(request.OutputDir) |> ignore
    let result = DlcBuilder.build request (printfn "%s") |> Async.RunSynchronously
    if result.PsarcPath.IsSome then 0 else 2

[<EntryPoint>]
let main argv =
    Console.OutputEncoding <- Text.Encoding.UTF8
    try
        match List.ofArray argv with
        | [] -> WebUi.run 5178 true; 0
        | "ui" :: rest ->
            let port = match rest with | p :: _ when fst (Int32.TryParse p) -> int p | _ -> 5178
            WebUi.run port false; 0
        | "estado-celular" :: _ -> printfn "%s" (Text.Json.JsonSerializer.Serialize(WebUi.phoneStatus ())); 0
        | "desfase" :: midi :: audio :: _ -> detectOffset midi audio |> ignore; 0
        | "pistas" :: midi :: _ ->
            let song = MidiReader.load midi
            for p in song.Parts do
                printfn "%-6s %-40s %5d notas  (tonos %d-%d)%s" p.Id p.Name p.Notes.Length p.MinPitch p.MaxPitch (if p.LooksLikeBass then "  [bajo]" else "")
            0
        | "crear" :: rest -> create (parseArgs rest)
        | "desde-audio" :: audio :: rest ->
            let opts = parseArgs rest
            let outputDir = opts.TryFind "salida" |> Option.defaultValue WebUi.outputRoot |> Path.GetFullPath
            generateMidi audio outputDir (opts.TryFind "bpm" |> Option.map (fun s -> Double.Parse(s, Globalization.CultureInfo.InvariantCulture))) |> ignore
            0
        | _ -> usage (); 1
    with e ->
        eprintfn "Error: %s" e.Message
        let mutable inner = e.InnerException
        while not (isNull inner) do
            eprintfn "  %s" inner.Message
            inner <- inner.InnerException
        1
