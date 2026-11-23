/// Copia de una canción de la biblioteca en otro tono: los MIDI suben o bajan unos semitonos y se guarda aparte.
module MidiToDlc.Transpose

open System
open System.IO
open System.Text.Json.Nodes
open Melanchall.DryWetMidi.Common
open Melanchall.DryWetMidi.Core
open MidiToDlc.Tuning

let [<Literal>] private DrumChannel = 9
let [<Literal>] MaxSemitones = 12

/// "medio tono abajo", "un tono arriba", "un tono y medio abajo"…
let describe (semitones: int) =
    let n = abs semitones
    let size =
        match n / 2, n % 2 with
        | 0, _ -> "medio tono"
        | 1, 0 -> "un tono"
        | 1, _ -> "un tono y medio"
        | t, 0 -> $"%d{t} tonos"
        | t, _ -> $"%d{t} tonos y medio"
    $"""%s{size} %s{if semitones < 0 then "abajo" else "arriba"}"""

let private trackName (chunk: TrackChunk) =
    chunk.Events |> Seq.tryPick (function :? SequenceTrackNameEvent as e -> Some e.Text | _ -> None)

/// Mueve todas las notas, menos la batería, que no tiene altura.
let private shiftMidi (source: string) (target: string) (semitones: int) =
    let file = MidiFile.Read(source)
    for chunk in file.GetTrackChunks() do
        let drumTrack = trackName chunk |> Option.exists MidiReader.isDrumName
        if not drumTrack then
            for ev in chunk.Events do
                match ev with
                | :? NoteEvent as note when int (byte note.Channel) <> DrumChannel ->
                    note.NoteNumber <- SevenBitNumber(byte (Math.Clamp(int (byte note.NoteNumber) + semitones, 0, 127)))
                | _ -> ()
    file.Write(target, true)

/// La misma afinación movida los mismos semitonos: así cada nota sigue en su cuerda y traste.
let private shiftTuning (key: string) (semitones: int) =
    match tryFindPreset key with
    | None -> key
    | Some offsets ->
        let shifted = offsets |> Array.map (fun o -> o + int16 semitones)
        presets
        |> List.tryFind (fun (_, _, t) -> t = shifted)
        |> Option.map (fun (k, _, _) -> k)
        |> Option.defaultWith (fun () -> customPrefix + String.Join(",", shifted))

/// Los ajustes de la copia: afinaciones movidas, solo el sonido de las notas y sin el progreso de estudio.
let private shiftSettings (settings: string) (semitones: int) =
    let root =
        match (try JsonNode.Parse(settings) with _ -> null) with
        | :? JsonObject as o -> o
        | _ -> JsonObject()
    match root["arrangements"] with
    | :? JsonObject as arrs ->
        for KeyValue(_, arr) in Seq.toList arrs do
            match arr with
            | :? JsonObject as a when not (isNull a["tuning"]) ->
                a["tuning"] <- JsonValue.Create(shiftTuning (a["tuning"].GetValue<string>()) semitones)
            | _ -> ()
    | _ -> ()
    let preview =
        match root["preview"] with
        | :? JsonObject as p -> p
        | _ ->
            let p = JsonObject()
            root["preview"] <- p
            p
    // El audio original sigue en el tono de antes: se oyen solo las notas
    preview["source"] <- JsonValue.Create("notes")
    preview.Remove("learn") |> ignore
    preview["position"] <- JsonValue.Create(0)
    root["transposedFrom"] <- JsonValue.Create(semitones)
    root.ToJsonString()

/// Crea (o encuentra, si ya se hizo) la copia en otro tono y devuelve la canción nueva.
let create (song: Library.Song) (semitones: int) =
    if semitones = 0 || abs semitones > MaxSemitones then
        invalidArg (nameof semitones) $"Elige entre -%d{MaxSemitones} y %d{MaxSemitones} semitonos, sin contar el 0."
    let dir = Path.Combine(Path.GetTempPath(), "MidiToDlc", "transpose-" + Guid.NewGuid().ToString("N"))
    Directory.CreateDirectory(dir) |> ignore
    try
        let midis =
            song.MidiNames
            |> Array.mapi (fun i name ->
                let source = Library.midiPath song i |> Option.get
                let target = Path.Combine(dir, $"%d{i}.mid")
                shiftMidi source target semitones
                target, name)
            |> Array.toList
        let copy, isNew = Library.register midis
        if isNew then
            for kind in [ "audio"; "art" ] do
                match Library.assetPath song kind with
                | Some path when File.Exists path ->
                    Library.saveAsset copy kind (Path.GetFileName path) (fun out ->
                        use input = File.OpenRead path
                        input.CopyTo out)
                | _ -> ()
            Lyrics.save copy (Lyrics.load song)
            let title = $"%s{song.Title} (%s{describe semitones})"
            Library.saveSettings copy.Id title song.Artist (shiftSettings song.Settings semitones) |> ignore
        Library.tryFind copy.Id |> Option.get, isNew
    finally
        try Directory.Delete(dir, true) with _ -> ()
