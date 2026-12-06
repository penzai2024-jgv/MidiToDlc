/// Cambios a mano en un MIDI de la biblioteca: quitar las notas que no suenan en la canción.
/// Antes del primer cambio se guarda una copia, para poder volver al MIDI como estaba.
module MidiToDlc.MidiEdit

open System
open System.IO
open Melanchall.DryWetMidi.Common
open Melanchall.DryWetMidi.Core
open Melanchall.DryWetMidi.Interaction

/// El visor manda los tiempos redondeados al milisegundo
let [<Literal>] private TimeToleranceMs = 1.5

let private backupOf (path: string) = path + ".original"

let hasBackup (path: string) = File.Exists(backupOf path)

/// "pista-canal", como los arma MidiReader
let private parsePart (partId: string) =
    match partId.Split '-' with
    | [| track; channel |] ->
        match Int32.TryParse track, Int32.TryParse channel with
        | (true, t), (true, c) when t >= 0 && c >= 0 && c < 16 -> Some(t, c)
        | _ -> None
    | _ -> None

/// Quita de esa pista las notas pedidas: (inicio en ms, tono). Devuelve cuántas quitó.
let removeNotes (path: string) (partId: string) (targets: (float * int) list) =
    match parsePart partId with
    | None -> failwith "No reconozco esa pista del MIDI."
    | Some(trackIndex, channel) ->
        let midi = MidiFile.Read(path, MidiReader.readSettings ())
        let chunks = midi.GetTrackChunks() |> Seq.toArray
        if trackIndex >= chunks.Length then failwith "Esa pista ya no está en el MIDI."
        let tempoMap = midi.GetTempoMap()
        let ms (ticks: int64) = float (TimeConverter.ConvertTo<MetricTimeSpan>(ticks, tempoMap).TotalMicroseconds) / 1000.0
        use manager = chunks[trackIndex].ManageNotes()
        let candidates =
            manager.Objects
            |> Seq.filter (fun n -> int (FourBitNumber.op_Implicit n.Channel : byte) = channel)
            |> Seq.toList
        // Cada nota pedida quita una sola nota (la más cercana en tiempo): si hay dos iguales encimadas, la otra queda
        let chosen = Collections.Generic.HashSet<Note>(HashIdentity.Reference)
        for startMs, pitch in targets do
            candidates
            |> List.filter (fun n ->
                not (chosen.Contains n)
                && int (SevenBitNumber.op_Implicit n.NoteNumber : byte) = pitch
                && abs (ms n.Time - startMs) <= TimeToleranceMs)
            |> List.sortBy (fun n -> abs (ms n.Time - startMs))
            |> List.tryHead
            |> Option.iter (chosen.Add >> ignore)
        if chosen.Count > 0 then
            manager.Objects.Remove(chosen)
            manager.SaveChanges()
            if not (hasBackup path) then File.Copy(path, backupOf path)
            midi.Write(path, true)
        chosen.Count

/// Vuelve al MIDI como estaba antes de los cambios a mano
let restore (path: string) =
    let backup = backupOf path
    if not (File.Exists backup) then false
    else
        File.Copy(backup, path, true)
        File.Delete backup
        true
