module MidiToDlc.MidiReader

open System
open System.Linq
open Melanchall.DryWetMidi.Common
open Melanchall.DryWetMidi.Core
open Melanchall.DryWetMidi.Interaction

type MidiNote =
    { TimeMs: float
      EndMs: float
      Pitch: int
      Velocity: int
      /// La cuerda original (0 = la más grave) en los MIDI sacados de un .psarc; -1 si no se sabe
      String: int }

/// Marca de los MIDI que guardan la cuerda de cada nota en la velocidad de apagado
let [<Literal>] StringsMarker = "MidiToDlc: cuerda en la velocidad de apagado"

/// Un grupo de notas de una misma pista y canal (equivale a un instrumento).
type Part =
    { Id: string
      Name: string
      Channel: int
      Program: int option
      MinPitch: int
      MaxPitch: int
      Notes: MidiNote array }

    member this.LooksLikeBass =
        match this.Program with
        | Some p -> p >= 32 && p <= 39
        | None ->
            let lower = this.Name.ToLowerInvariant()
            [ "bass"; "bajo"; "бас" ] |> List.exists lower.Contains

type Beat = { TimeMs: float; IsDownbeat: bool; Tick: int64 }

type MidiSong =
    { Parts: Part list
      /// Batería y percusión: se ven y se oyen en la vista previa, pero no se pueden tocar como arreglo.
      Drums: Part list
      TempoMap: TempoMap
      LastNoteEndMs: float
      /// Armadura del MIDI, si la trae: (quintas, es menor).
      KeySignature: (int * bool) option }

let private toInt (n: SevenBitNumber) : int = int (SevenBitNumber.op_Implicit n : byte)
let private channelToInt (n: FourBitNumber) : int = int (FourBitNumber.op_Implicit n : byte)

let private ticksToMs (tempoMap: TempoMap) (ticks: int64) =
    let metric = TimeConverter.ConvertTo<MetricTimeSpan>(ticks, tempoMap)
    float metric.TotalMicroseconds / 1000.0

let private readSettings () =
    ReadingSettings(
        InvalidChunkSizePolicy = InvalidChunkSizePolicy.Ignore,
        NotEnoughBytesPolicy = NotEnoughBytesPolicy.Ignore,
        NoHeaderChunkPolicy = NoHeaderChunkPolicy.Ignore,
        InvalidChannelEventParameterValuePolicy = InvalidChannelEventParameterValuePolicy.SnapToLimits,
        MissedEndOfTrackPolicy = MissedEndOfTrackPolicy.Ignore,
        UnknownChunkIdPolicy = UnknownChunkIdPolicy.ReadAsUnknownChunk,
        TextEncoding = Text.Encoding.UTF8)

/// Nombres de pista que indican batería aunque no esté en el canal 10.
let private drumWords = [ "drum"; "percus"; "bater"; "ударн"; "kit" ]

let private isDrumName (name: string) =
    let lower = name.ToLowerInvariant()
    drumWords |> List.exists lower.Contains

/// Lee un archivo MIDI y lo separa en partes (pista + canal). La batería (canal 10) va aparte.
let load (path: string) : MidiSong =
    let midi = MidiFile.Read(path, readSettings ())
    let tempoMap = midi.GetTempoMap()
    let withStrings =
        midi.GetTrackChunks()
        |> Seq.exists (fun c -> c.Events.OfType<TextEvent>() |> Seq.exists (fun t -> t.Text = StringsMarker))

    let allParts =
        midi.GetTrackChunks()
        |> Seq.mapi (fun trackIndex chunk ->
            let namedTrack =
                chunk.Events.OfType<SequenceTrackNameEvent>()
                |> Seq.tryHead
                |> Option.map (fun e -> e.Text.Trim())
                |> Option.filter (String.IsNullOrWhiteSpace >> not)

            let trackName = namedTrack |> Option.defaultValue $"Pista %d{trackIndex + 1}"

            let programs =
                chunk.Events.OfType<ProgramChangeEvent>()
                |> Seq.map (fun e -> channelToInt e.Channel, toInt e.ProgramNumber)
                |> Seq.distinctBy fst
                |> Map.ofSeq

            let byChannel =
                chunk.GetNotes()
                |> Seq.groupBy (fun n -> channelToInt n.Channel)
                |> Seq.toList

            byChannel
            |> List.map (fun (channel, notes) ->
                let notes =
                    notes
                    |> Seq.map (fun n ->
                        { TimeMs = ticksToMs tempoMap n.Time
                          EndMs = ticksToMs tempoMap (n.Time + n.Length)
                          Pitch = toInt n.NoteNumber
                          Velocity = toInt n.Velocity
                          String = (if withStrings && toInt n.OffVelocity >= 1 && toInt n.OffVelocity <= 6 then toInt n.OffVelocity - 1 else -1) })
                    |> Seq.sortBy (fun n -> n.TimeMs, n.Pitch)
                    |> Seq.toArray

                let name =
                    if channel = 9 && namedTrack.IsNone then "Batería"
                    elif byChannel.Length > 1 then $"%s{trackName} (canal %d{channel + 1})"
                    else trackName

                { Id = $"%d{trackIndex}-%d{channel}"
                  Name = name
                  Channel = channel
                  Program = programs.TryFind channel
                  MinPitch = notes |> Array.minBy (fun n -> n.Pitch) |> fun n -> n.Pitch
                  MaxPitch = notes |> Array.maxBy (fun n -> n.Pitch) |> fun n -> n.Pitch
                  Notes = notes }))
        |> Seq.concat
        |> Seq.filter (fun p -> p.Notes.Length > 0)
        |> Seq.toList

    let drums, parts = allParts |> List.partition (fun p -> p.Channel = 9 || isDrumName p.Name)

    let lastEnd =
        allParts
        |> List.collect (fun p -> p.Notes |> Array.toList)
        |> List.fold (fun acc n -> max acc n.EndMs) 0.0

    let keySignature =
        midi.GetTrackChunks()
        |> Seq.collect (fun chunk -> chunk.Events.OfType<KeySignatureEvent>())
        |> Seq.tryHead
        |> Option.map (fun e -> int e.Key, e.Scale = 1uy)

    { Parts = parts; Drums = drums; TempoMap = tempoMap; LastNoteEndMs = lastEnd; KeySignature = keySignature }

/// Genera la rejilla de pulsos (beats) del MIDI desde el tick 0 hasta endMs.
let beats (tempoMap: TempoMap) (endMs: float) : Beat list =
    let tpqn =
        match tempoMap.TimeDivision with
        | :? TicksPerQuarterNoteTimeDivision as td -> int64 td.TicksPerQuarterNote
        | _ -> failwith "El MIDI usa división de tiempo SMPTE, que no está soportada."

    let rec loop (tick: int64) (beatInBar: int) (numerator: int) (beatTicks: int64) acc =
        let timeMs = ticksToMs tempoMap tick

        if timeMs > endMs then
            List.rev acc
        else
            let numerator, beatTicks =
                if beatInBar = 0 then
                    let ts = tempoMap.GetTimeSignatureAtTime(MidiTimeSpan(tick))
                    int ts.Numerator, max 1L (tpqn * 4L / int64 ts.Denominator)
                else
                    numerator, beatTicks

            let beat = { TimeMs = timeMs; IsDownbeat = (beatInBar = 0); Tick = tick }
            let next = (beatInBar + 1) % max 1 numerator
            loop (tick + beatTicks) next numerator beatTicks (beat :: acc)

    loop 0L 0 4 tpqn []

/// Ticks por negra del MIDI.
let ticksPerQuarter (tempoMap: TempoMap) =
    match tempoMap.TimeDivision with
    | :? TicksPerQuarterNoteTimeDivision as td -> int td.TicksPerQuarterNote
    | _ -> failwith "El MIDI usa división de tiempo SMPTE, que no está soportada."

/// Tempo medio (BPM) a partir de la rejilla de pulsos.
let averageTempo (beatList: Beat list) =
    match beatList with
    | first :: _ :: _ ->
        let last = List.last beatList
        let count = float (beatList.Length - 1)
        60000.0 / ((last.TimeMs - first.TimeMs) / count)
    | _ -> 120.0
