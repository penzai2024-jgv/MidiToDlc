/// Construye el XML de pista de Rocksmith 2014 a partir de las notas con cuerda/traste.
module MidiToDlc.ArrangementWriter

open System.Collections.Generic
open Rocksmith2014.XML
open MidiToDlc.Tuning
open MidiToDlc.MidiReader
open MidiToDlc.FretAssigner

type SongInfo =
    { Title: string
      Artist: string
      Album: string
      Year: int
      SongLengthMs: int }

/// Duración mínima para que una nota se muestre con cola (sustain).
let [<Literal>] private MinSustainMs = 250.0
/// Distancia máxima entre acordes iguales para compartir la misma forma de mano.
let [<Literal>] private HandShapeJoinMs = 1500.0

/// Desplaza la rejilla de pulsos y añade pulsos antes del inicio si hace falta.
let private buildBeats (beatList: Beat list) (shiftMs: float) : Ebeat list =
    let shifted = beatList |> List.map (fun b -> { b with TimeMs = b.TimeMs + shiftMs })

    let preRoll =
        match shifted with
        | first :: second :: _ when first.TimeMs > 0.0 ->
            let len = second.TimeMs - first.TimeMs
            let beatsPerBar =
                shifted |> List.skip 1 |> List.tryFindIndex (fun b -> b.IsDownbeat)
                |> Option.map ((+) 1) |> Option.defaultValue 4
            let count = int (first.TimeMs / len)
            [ for i in count .. -1 .. 1 ->
                  { first with TimeMs = first.TimeMs - float i * len; IsDownbeat = i % beatsPerBar = 0 } ]
        | _ -> []

    let mutable measure = 0s

    (preRoll @ shifted)
    |> List.filter (fun b -> b.TimeMs >= 0.0)
    |> List.map (fun b ->
        if b.IsDownbeat then
            measure <- measure + 1s
            Ebeat(int (round b.TimeMs), measure)
        else
            Ebeat(int (round b.TimeMs), -1s))

let private sustainFor (time: float) (endMs: float) (nextOnString: float option) =
    let limit =
        match nextOnString with
        | Some next -> min endMs (next - 30.0)
        | None -> endMs

    let dur = limit - time
    if endMs - time >= MinSustainMs && dur >= MinSustainMs then int (round dur) else 0

let private makeNote (time: int) (n: FrettedNote) (sustain: int) (finger: sbyte) =
    Note(Time = time, String = sbyte n.String, Fret = sbyte n.Fret, Sustain = sustain, LeftHand = finger)

let private fingerFor (anchor: int) (fret: int) : sbyte =
    if fret = 0 then 0y else sbyte (max 1 (min 4 (fret - anchor + 1)))

/// Crea la pista de Rocksmith. Los tiempos de las notas ya deben incluir el desplazamiento.
let create
    (instrument: Instrument)
    (tuning: int16 array)
    (toneKey: string)
    (info: SongInfo)
    (beatList: Beat list)
    (shiftMs: float)
    (events: FrettedEvent list) : InstrumentalArrangement =
    let arr = InstrumentalArrangement()
    let ebeats = buildBeats beatList shiftMs
    arr.Ebeats.AddRange(ebeats)

    let events =
        events
        |> List.map (fun e ->
            { e with
                TimeMs = e.TimeMs + shiftMs
                Notes = e.Notes |> List.map (fun n -> { n with TimeMs = n.TimeMs + shiftMs; EndMs = n.EndMs + shiftMs }) })
        |> List.filter (fun e -> e.TimeMs >= 0.0 && e.TimeMs < float info.SongLengthMs)
        |> List.toArray

    // Momento del siguiente evento que usa cada cuerda
    let nextOnString (index: int) (stringNo: int) =
        seq { index + 1 .. events.Length - 1 }
        |> Seq.tryFind (fun j -> events[j].Notes |> List.exists (fun n -> n.String = stringNo))
        |> Option.map (fun j -> events[j].TimeMs)

    let notes = List<Note>()
    let chords = List<Chord>()
    let anchors = List<Anchor>()
    let handShapes = List<HandShape>()
    let templates = Dictionary<string, int16>()
    let mutable lastAnchor = -1
    let mutable currentShape: (int16 * int * int) option = None // id, inicio, fin

    let closeShape () =
        currentShape |> Option.iter (fun (id, s, e) -> handShapes.Add(HandShape(id, s, e)))
        currentShape <- None

    for i in 0 .. events.Length - 1 do
        let e = events[i]
        let time = int (round e.TimeMs)
        let nextEventTime = if i + 1 < events.Length then Some events[i + 1].TimeMs else None

        if e.Anchor <> lastAnchor then
            anchors.Add(Anchor(sbyte e.Anchor, time, 4y))
            lastAnchor <- e.Anchor

        if not e.IsChord then
            closeShape ()
            let n = e.Notes.Head
            let sustain = sustainFor e.TimeMs n.EndMs (nextOnString i n.String)
            notes.Add(makeNote time n sustain -1y)
        else
            let frets = Array.create 6 -1y
            let fingers = Array.create 6 -1y
            for n in e.Notes do
                frets[n.String] <- sbyte n.Fret
                fingers[n.String] <- fingerFor e.Anchor n.Fret

            let key = System.String.Join(",", frets)
            let chordId =
                match templates.TryGetValue key with
                | true, id -> id
                | _ ->
                    let id = int16 arr.ChordTemplates.Count
                    arr.ChordTemplates.Add(ChordTemplate("", "", fingers, frets))
                    templates[key] <- id
                    id

            let chordNotes =
                e.Notes
                |> List.map (fun n ->
                    let sustain = sustainFor e.TimeMs n.EndMs (nextOnString i n.String)
                    makeNote time n sustain fingers[n.String])

            chords.Add(Chord(Time = time, ChordId = chordId, ChordNotes = List<Note>(chordNotes)))

            let maxSustain = chordNotes |> List.map (fun n -> n.Sustain) |> List.max
            let shapeEnd =
                let wanted = time + max maxSustain 200
                match nextEventTime with
                | Some next -> min wanted (int next - 20) |> max (time + 50)
                | None -> wanted

            match currentShape with
            | Some (id, s, prevEnd) when id = chordId && float (time - prevEnd) <= HandShapeJoinMs ->
                currentShape <- Some(id, s, shapeEnd)
            | _ ->
                closeShape ()
                currentShape <- Some(chordId, time, shapeEnd)

    closeShape ()

    arr.Levels.Add(Level(0y, notes, chords, anchors, handShapes))

    // Metadatos
    let md = arr.MetaData
    md.Arrangement <-
        match instrument with
        | Lead -> "Lead"
        | Rhythm -> "Rhythm"
        | Bass -> "Bass"
    md.Title <- info.Title
    md.ArtistName <- info.Artist
    md.AlbumName <- info.Album
    md.AlbumYear <- info.Year
    md.SongLength <- info.SongLengthMs
    md.AverageTempo <- float32 (averageTempo beatList)
    System.Array.Copy(tuning, md.Tuning.Strings, 6)

    let props = md.ArrangementProperties
    props.Represent <- true
    props.StandardTuning <- tuning |> Array.forall ((=) 0s)
    props.PathLead <- (instrument = Lead)
    props.PathRhythm <- (instrument = Rhythm)
    props.PathBass <- (instrument = Bass)
    props.DoubleStops <- arr.ChordTemplates |> Seq.exists (fun t -> t.Frets |> Array.filter (fun f -> f >= 0y) |> Array.length = 2)

    arr.Tones.BaseToneName <- toneKey
    arr
