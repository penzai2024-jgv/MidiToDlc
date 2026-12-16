/// Une todo: MIDI + audio -> XML de Rocksmith -> paquete .psarc (usando Rocksmith2014.NET).
module MidiToDlc.DlcBuilder

open System
open System.IO
open System.Text.RegularExpressions
open Rocksmith2014.Common
open Rocksmith2014.Common.Manifest
open Rocksmith2014.DD
open Rocksmith2014.DLCProject
open Rocksmith2014.Audio
open MidiToDlc.Tuning

/// Una pista jugable dentro del paquete (lead, rhythm o bajo).
type ArrangementRequest =
    { MidiPath: string
      PartId: string option
      Instrument: Instrument
      Tuning: int16 array
      /// Pasada a la afinación estándar: se olvidan las cuerdas originales del .psarc
      /// y lo que no cabe en el mástil se mueve de octava para que se pueda tocar
      Playable: bool }

type Request =
    { /// Pistas a crear. La rejilla de compases se toma del MIDI de la primera.
      Arrangements: ArrangementRequest list
      AudioPath: string
      Title: string
      Artist: string
      Album: string
      Year: int
      Charter: string
      /// Solo números y un punto: 1.0, 2.5
      Version: string
      /// Milisegundos que se retrasan las notas del MIDI respecto al audio (puede ser negativo).
      OffsetMs: float
      AlbumArtPath: string option
      /// Dirección de la portada en internet, si salió de la búsqueda. Solo va en los datos para CustomsForge.
      AlbumArtUrl: string
      OutputDir: string
      WwiseConsolePath: string option
      GenerateDD: bool
      CopyToRocksmith: bool }

type Result =
    { PsarcPath: string option
      CopiedTo: string option
      XmlPaths: string list
      WavPath: string
      Log: string list }

/// Tiempo mínimo antes de la primera nota para que Rocksmith haga la cuenta regresiva.
let [<Literal>] private MinLeadInMs = 3000.0
/// Silencio que pide CustomsForge alrededor del audio.
let [<Literal>] private LeadingSilenceMs = 10000.0
let [<Literal>] private EndingSilenceMs = 2000.0
/// Con tres compases de silencio siempre quedan dos completos, caiga donde caiga el primer pulso.
let [<Literal>] private BarsOfSilence = 3.0

let private safeName (s: string) =
    let cleaned = Regex.Replace(s, @"[^A-Za-z0-9]+", "")
    if cleaned = "" then "Cancion" else cleaned

let private instrumentName = function
    | Lead -> "Lead"
    | Rhythm -> "Rhythm"
    | Bass -> "Bass"

/// Elige la parte del MIDI: la indicada, o la que más notas tenga (preferiendo bajo si se pide bajo).
let choosePart (song: MidiReader.MidiSong) (instrument: Instrument) (partId: string option) =
    match partId |> Option.bind (fun id -> song.Parts |> List.tryFind (fun p -> p.Id = id)) with
    | Some p -> p
    | None ->
        if song.Parts.IsEmpty then failwith "El MIDI no tiene notas (aparte de batería)."
        let preferred =
            song.Parts |> List.filter (fun p -> p.LooksLikeBass = (instrument = Bass))
        let pool = if preferred.IsEmpty then song.Parts else preferred
        pool |> List.maxBy (fun p -> p.Notes.Length)

/// Donde está instalado el juego en este equipo, fuera de Steam
let rocksmithFolder = @"C:\Rocksmith 2014 Edition - Remastered"

/// Busca la carpeta dlc de Rocksmith 2014: primero en rocksmithFolder y luego en las bibliotecas de Steam.
let tryFindRocksmithDlcFolder () =
    let steamRoots =
        [ Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)
          Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) ]
        |> List.map (fun p -> Path.Combine(p, "Steam"))
        |> List.filter Directory.Exists

    let libraries =
        steamRoots
        |> List.collect (fun root ->
            let vdf = Path.Combine(root, "steamapps", "libraryfolders.vdf")
            let extra =
                if File.Exists vdf then
                    Regex.Matches(File.ReadAllText vdf, "\"path\"\\s+\"([^\"]+)\"")
                    |> Seq.map (fun m -> m.Groups[1].Value.Replace(@"\\", @"\"))
                    |> Seq.toList
                else
                    []
            root :: extra)
        |> List.distinct

    Path.Combine(rocksmithFolder, "dlc")
    :: (libraries |> List.map (fun lib -> Path.Combine(lib, "steamapps", "common", "Rocksmith2014", "dlc")))
    |> List.tryFind Directory.Exists

let private tryFindWwise (configured: string option) =
    match configured |> Option.filter (String.IsNullOrWhiteSpace >> not) with
    | Some p when File.Exists p -> Ok p
    | Some p -> Error $"No existe el archivo de Wwise indicado: %s{p}"
    | None ->
        try Ok(Wwise.getCLIPath ())
        with _ -> Error "No se encontró Wwise (2019, 2021, 2022 o 2023)."

let private defaultArt (target: string) (title: string) =
    use image = new ImageMagick.MagickImage("gradient:#1d3557-#e63946", 512u, 512u)
    try
        let settings = ImageMagick.MagickReadSettings(FillColor = ImageMagick.MagickColors.White, BackgroundColor = ImageMagick.MagickColors.None, FontPointsize = 48.0, Width = 460u, Height = 460u, TextGravity = ImageMagick.Gravity.Center)
        use caption = new ImageMagick.MagickImage($"caption:%s{title}", settings)
        image.Composite(caption, ImageMagick.Gravity.Center, ImageMagick.CompositeOperator.Over)
    with _ -> ()
    image.Write(target, ImageMagick.MagickFormat.Png)

let private loadTone (instrument: Instrument) (key: string) =
    let file =
        match instrument with
        | Lead -> "default_lead.json"
        | Rhythm -> "default_rhythm.json"
        | Bass -> "default_bass.json"

    let tone = (Tone.fromJsonFile (Path.Combine(AppContext.BaseDirectory, "Tones", file))).Result
    { tone with Key = key }

/// Una pista ya digitada, lista para escribir su XML.
type private PreparedArrangement =
    { Request: ArrangementRequest
      Events: FretAssigner.FrettedEvent list
      /// Nombre único dentro del paquete: lead, rhythm, bass, lead2...
      Label: string
      IsMain: bool }

/// Para la afinación estándar: sin las cuerdas del .psarc (eran de otra afinación o de un bajo de 5 cuerdas),
/// y las notas por debajo de la cuerda más grave suben una octava (por encima del último traste, bajan).
/// Devuelve también cuántas notas cambiaron de octava.
let private playable (settings: FretAssigner.Settings) (notes: MidiReader.MidiNote array) =
    let low = Array.min settings.OpenStrings
    let high = Array.max settings.OpenStrings + settings.MaxFret
    let rec fit pitch =
        if pitch < low then fit (pitch + 12)
        elif pitch > high then fit (pitch - 12)
        else pitch
    let moved = notes |> Array.filter (fun n -> fit n.Pitch <> n.Pitch) |> Array.length
    notes |> Array.map (fun n -> { n with Pitch = fit n.Pitch; String = -1 }), moved

/// Elige la pista y le asigna cuerda y traste. Lo usan el paquete y la vista previa, para que muestren lo mismo.
/// Devuelve también si se bajó una octava.
let fretPart (song: MidiReader.MidiSong) (arr: ArrangementRequest) =
    let part = choosePart song arr.Instrument arr.PartId

    // Muchos MIDI escriben el bajo una octava arriba (como en partitura): si no baja de E2, se baja una octava.
    // Si trae las cuerdas originales (sacado de un .psarc), ya está en su octava real
    let octaveDown = arr.Instrument = Bass && part.MinPitch >= 40 && not (part.Notes |> Array.exists (fun n -> n.String >= 0))
    let notes =
        if octaveDown then part.Notes |> Array.map (fun n -> { n with Pitch = n.Pitch - 12 })
        else part.Notes

    let settings: FretAssigner.Settings =
        { OpenStrings = openStrings arr.Instrument arr.Tuning
          MaxFret = (if arr.Instrument = Bass then 20 else 22)
          ChordWindowMs = 30.0 }

    let notes, moved = if arr.Playable then playable settings notes else notes, 0
    part, octaveDown, moved, FretAssigner.assign settings notes

let private prepare (songs: Map<string, MidiReader.MidiSong>) (say: string -> unit) (index: int) (arr: ArrangementRequest) =
    let part, octaveDown, moved, events = fretPart songs[arr.MidiPath] arr
    if octaveDown then
        say $"La pista \"%s{part.Name}\" parece escrita una octava arriba: se baja una octava para el bajo."
    if moved > 0 then
        say $"Afinación estándar: %d{moved} notas de \"%s{part.Name}\" no cabían en el mástil y se movieron una octava."
    if events.IsEmpty then failwith $"La pista \"%s{part.Name}\" no tiene notas que se puedan tocar."
    let chordCount = events |> List.filter (fun e -> e.IsChord) |> List.length
    say $"%s{instrumentName arr.Instrument}: pista \"%s{part.Name}\", %d{events.Length} eventos (%d{chordCount} acordes)."
    index, arr, events

let build (req: Request) (log: string -> unit) : Async<Result> =
    async {
        let messages = ResizeArray<string>()
        let say (m: string) = messages.Add m; log m

        if req.Arrangements.IsEmpty then failwith "Elige al menos una pista (guitarra o bajo)."
        if not (Regex.IsMatch(req.Version, @"^\d+(\.\d+)?$")) then
            failwith $"La versión \"%s{req.Version}\" no sirve: usa solo números y un punto, como 1.0."

        let baseName = $"%s{safeName req.Artist}_%s{safeName req.Title}"
        let workDir = Path.Combine(req.OutputDir, baseName + "_archivos")
        Directory.CreateDirectory(workDir) |> ignore

        // 1. MIDI -> notas con cuerda y traste, para cada pista
        say "Leyendo el MIDI..."
        let songs =
            req.Arrangements
            |> List.map (fun a -> a.MidiPath)
            |> List.distinct
            |> List.map (fun p -> p, MidiReader.load p)
            |> Map.ofList

        let prepared =
            req.Arrangements
            |> List.mapi (prepare songs say)
            |> List.map (fun (index, arr, events) ->
                let sameBefore =
                    req.Arrangements |> List.take index |> List.filter (fun a -> a.Instrument = arr.Instrument) |> List.length
                let label = (instrumentName arr.Instrument).ToLowerInvariant() + (if sameBefore = 0 then "" else string (sameBefore + 1))
                { Request = arr; Events = events; Label = label; IsMain = (sameBefore = 0) })

        // 2. Silencio al inicio y al final, con los compases vacíos antes de que empiece el audio
        let firstNote =
            prepared |> List.map (fun p -> (List.head p.Events).TimeMs) |> List.min |> (+) req.OffsetMs
        let barMs =
            MidiReader.beats songs[req.Arrangements.Head.MidiPath].TempoMap (AudioPrep.lengthMs req.AudioPath)
            |> List.filter (fun b -> b.IsDownbeat)
            |> function
                | first :: second :: _ -> second.TimeMs - first.TimeMs
                | _ -> 0.0
        let padMs = ceil (List.max [ LeadingSilenceMs; BarsOfSilence * barMs; MinLeadInMs - firstNote ])
        say $"Se añaden %.1f{padMs / 1000.0} s de silencio al inicio y %.0f{EndingSilenceMs / 1000.0} s al final del audio."
        let shiftMs = req.OffsetMs + padMs

        say "Convirtiendo el audio a WAV..."
        let wavPath = Path.Combine(workDir, baseName + ".wav")
        let songLengthMs = AudioPrep.toWav req.AudioPath wavPath padMs EndingSilenceMs

        let previewPath = Path.Combine(workDir, baseName + "_preview.wav")
        let previewStart = TimeSpan.FromMilliseconds(max 0.0 (min (songLengthMs * 0.35) (songLengthMs - 30000.0)))
        Preview.create wavPath previewPath previewStart

        // 3. XML de cada pista (todas comparten la rejilla de compases del primer MIDI)
        let info: ArrangementWriter.SongInfo =
            { Title = req.Title
              Artist = req.Artist
              Album = req.Album
              Year = req.Year
              SongLengthMs = int songLengthMs }

        let beatList = MidiReader.beats songs[req.Arrangements.Head.MidiPath].TempoMap (songLengthMs - shiftMs)

        let written =
            prepared
            |> List.map (fun p ->
                let toneKey = $"%s{safeName req.Title}_%s{p.Label}".ToLowerInvariant()
                let xml = ArrangementWriter.create p.Request.Instrument p.Request.Tuning toneKey info beatList shiftMs p.Events
                xml.MetaData.ArrangementProperties.Represent <- p.IsMain
                xml.MetaData.ArrangementProperties.BonusArrangement <- false
                let xmlPath = Path.Combine(workDir, $"%s{baseName}_%s{p.Label}.xml".ToLowerInvariant())
                xml.Save(xmlPath)
                say $"Pista %s{p.Label} guardada: %s{xmlPath}"
                p, toneKey, xmlPath)

        let xmlPaths = written |> List.map (fun (_, _, x) -> x)

        // 4. Portada
        let artPath =
            match req.AlbumArtPath with
            | Some p when File.Exists p ->
                // El .rs2dlc apunta a este archivo: el original está en una carpeta temporal
                let copy = Path.Combine(workDir, "portada" + Path.GetExtension p)
                File.Copy(p, copy, true)
                copy
            | _ ->
                let p = Path.Combine(workDir, "portada.png")
                defaultArt p req.Title
                p

        // 5. Proyecto y paquete
        match tryFindWwise req.WwiseConsolePath with
        | Error e ->
            say $"%s{e} Sin Wwise no se puede convertir el audio al formato de Rocksmith (.wem)."
            say "Instala Wwise desde el Audiokinetic Launcher y vuelve a generar. Mientras tanto puedes abrir los XML y el WAV en DLC Builder."
            return { PsarcPath = None; CopiedTo = None; XmlPaths = xmlPaths; WavPath = wavPath; Log = List.ofSeq messages }
        | Ok wwise ->
            let arrangements =
                written
                |> List.map (fun (p, toneKey, xmlPath) ->
                    let id = Guid.NewGuid()
                    Instrumental
                        { Instrumental.Empty with
                            Id = ArrangementId id
                            PersistentId = id
                            MasterId = Random.Shared.Next(100000, Int32.MaxValue)
                            XmlPath = xmlPath
                            Name =
                                (match p.Request.Instrument with
                                 | Lead -> ArrangementName.Lead
                                 | Rhythm -> ArrangementName.Rhythm
                                 | Bass -> ArrangementName.Bass)
                            RouteMask =
                                (match p.Request.Instrument with
                                 | Lead -> RouteMask.Lead
                                 | Rhythm -> RouteMask.Rhythm
                                 | Bass -> RouteMask.Bass)
                            Priority = (if p.IsMain then ArrangementPriority.Main else ArrangementPriority.Alternative)
                            Tuning = p.Request.Tuning
                            BaseTone = toneKey })

            let tones = written |> List.map (fun (p, toneKey, _) -> loadTone p.Request.Instrument toneKey)

            let volume, previewVolume = Volume.calculate wavPath, Volume.calculate previewPath
            say $"Volumen calculado: canción %.1f{volume} dB, vista previa %.1f{previewVolume} dB."

            let project =
                { DLCProject.Empty with
                    Author = Some req.Charter
                    DLCKey = DLCKey.create req.Charter req.Artist req.Title
                    ArtistName = SortableString.Create req.Artist
                    Title = SortableString.Create req.Title
                    AlbumName = SortableString.Create req.Album
                    Year = req.Year
                    AlbumArtFile = artPath
                    AudioFile = { Path = wavPath; Volume = volume }
                    AudioPreviewFile = { Path = previewPath; Volume = previewVolume }
                    AudioFileLength = Some(TimeSpan.FromMilliseconds songLengthMs)
                    AudioPreviewStartTime = Some previewStart
                    Arrangements = arrangements
                    Tones = tones }

            say "Convirtiendo el audio con Wwise y armando el paquete (puede tardar un par de minutos)..."
            let conversion =
                DLCProject.getFilesThatNeedConverting (TimeSpan.FromSeconds 3.0) project
                |> Seq.map (Wwise.convertToWem (Some wwise))
                |> fun tasks -> Async.Parallel(tasks, maxDegreeOfParallelism = 2)
                |> Async.Ignore

            let config: PackageBuilder.BuildConfig =
                { Platforms = [ PC ]
                  BuilderVersion = "MidiToDlc 1.1 (Rocksmith2014.NET)"
                  Author = req.Charter
                  AppId = AppId.CherubRock
                  GenerateDD = req.GenerateDD
                  ForcePhraseCreation = true
                  DDConfig = { PhraseSearchThreshold = Some 80; LevelCountGeneration = LevelCountGeneration.Simple }
                  ApplyImprovements = true
                  SaveDebugFiles = false
                  AudioConversionTask = conversion
                  IdResetConfig = None
                  ProgressReporter = None }

            // Nombre que pide CustomsForge; el paquete le agrega _p.psarc
            let target = Path.Combine(req.OutputDir, CustomsForgeInfo.fileBaseName req.Artist req.Title req.Version)
            let! paths, _ = PackageBuilder.buildPackages (PackageBuilder.WithoutPlatformOrExtension target) config project
            let psarc = paths |> Array.tryHead
            psarc |> Option.iter (fun p -> say $"Paquete listo con %d{arrangements.Length} pista(s): %s{p}")

            // Proyecto para abrir en DLC Builder; CustomsForge lo pide a los creadores nuevos
            let projectPath = target + ".rs2dlc"
            do! DLCProject.save projectPath project |> Async.AwaitTask
            say $"Proyecto de DLC Builder: %s{projectPath}"

            let! info =
                CustomsForgeInfo.enrich
                    { Artist = req.Artist
                      Title = req.Title
                      Album = req.Album
                      AlbumArtUrl = req.AlbumArtUrl
                      Year = string req.Year
                      Version = req.Version
                      DurationMs = Some(AudioPrep.lengthMs req.AudioPath)
                      Arrangements = req.Arrangements |> List.map (fun a -> a.Instrument, a.Tuning)
                      Subgenres = []
                      Tags = [] }
            let infoPath = CustomsForgeInfo.write req.OutputDir info
            say $"Datos para CustomsForge: %s{infoPath}"

            let copiedTo =
                match psarc, req.CopyToRocksmith with
                | Some p, true ->
                    match tryFindRocksmithDlcFolder () with
                    | Some dlc ->
                        let dest = Path.Combine(dlc, Path.GetFileName p)
                        File.Copy(p, dest, true)
                        say $"Copiado a la carpeta de Rocksmith: %s{dest}"
                        Some dest
                    | None ->
                        say "No encontré la carpeta de Rocksmith 2014 en Steam; copia el .psarc a mano en Rocksmith2014\\dlc."
                        None
                | _ -> None

            return { PsarcPath = psarc; CopiedTo = copiedTo; XmlPaths = xmlPaths; WavPath = wavPath; Log = List.ofSeq messages }
    }
