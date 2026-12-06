/// Cambios a mano en un MIDI de la biblioteca: quitar las notas que no suenan en la canción y unir las de un sostenido.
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

/// Cambia esa pista: quita las notas pedidas (inicio en ms, tono), alarga otras hasta un final en ms
/// (inicio, tono, final), que es como quedan unidas las notas de un sostenido, y cambia el tono de otras
/// (inicio, tono, tono nuevo). Devuelve (quitadas, alargadas, retonadas).
let editNotes
    (path: string)
    (partId: string)
    (removals: (float * int) list)
    (lengthens: (float * int * float) list)
    (retunes: (float * int * int) list)
    =
    match parsePart partId with
    | None -> failwith "No reconozco esa pista del MIDI."
    | Some(trackIndex, channel) ->
        let midi = MidiFile.Read(path, MidiReader.readSettings ())
        let chunks = midi.GetTrackChunks() |> Seq.toArray
        if trackIndex >= chunks.Length then failwith "Esa pista ya no está en el MIDI."
        let tempoMap = midi.GetTempoMap()
        let ms (ticks: int64) = float (TimeConverter.ConvertTo<MetricTimeSpan>(ticks, tempoMap).TotalMicroseconds) / 1000.0
        let ticksAt (atMs: float) = TimeConverter.ConvertFrom(MetricTimeSpan(int64 (atMs * 1000.0)), tempoMap)
        use manager = chunks[trackIndex].ManageNotes()
        let candidates =
            manager.Objects
            |> Seq.filter (fun n -> int (FourBitNumber.op_Implicit n.Channel : byte) = channel)
            |> Seq.toList
        // Cada pedido toca una sola nota (la más cercana en tiempo): si hay dos iguales encimadas, la otra queda
        let used = Collections.Generic.HashSet<Note>(HashIdentity.Reference)
        let chosen = Collections.Generic.HashSet<Note>(HashIdentity.Reference)
        let findAmong (skip: Note -> bool) (startMs: float) (pitch: int) =
            candidates
            |> List.filter (fun n ->
                not (skip n)
                && int (SevenBitNumber.op_Implicit n.NoteNumber : byte) = pitch
                && abs (ms n.Time - startMs) <= TimeToleranceMs)
            |> List.sortBy (fun n -> abs (ms n.Time - startMs))
            |> List.tryHead
        let find = findAmong used.Contains
        for startMs, pitch in removals do
            find startMs pitch |> Option.iter (fun n -> used.Add n |> ignore; chosen.Add n |> ignore)
        let mutable lengthened = 0
        for startMs, pitch, endMs in lengthens do
            match find startMs pitch with
            | Some n ->
                used.Add n |> ignore
                let endTicks = ticksAt endMs
                if endTicks > n.Time then
                    n.Length <- endTicks - n.Time
                    lengthened <- lengthened + 1
            | None -> ()
        // Una nota alargada también puede cambiar de tono: aquí solo se saltan las que se quitan
        let retuned = Collections.Generic.HashSet<Note>(HashIdentity.Reference)
        for startMs, pitch, newPitch in retunes do
            if newPitch >= 0 && newPitch <= 127 then
                match findAmong (fun n -> chosen.Contains n || retuned.Contains n) startMs pitch with
                | Some n ->
                    n.NoteNumber <- SevenBitNumber(byte newPitch)
                    retuned.Add n |> ignore
                | None -> ()
        if chosen.Count > 0 || lengthened > 0 || retuned.Count > 0 then
            manager.Objects.Remove(chosen)
            manager.SaveChanges()
            if not (hasBackup path) then File.Copy(path, backupOf path)
            midi.Write(path, true)
        chosen.Count, lengthened, retuned.Count

/// Quita de esa pista las notas pedidas: (inicio en ms, tono). Devuelve cuántas quitó.
let removeNotes (path: string) (partId: string) (targets: (float * int) list) =
    let removed, _, _ = editNotes path partId targets [] []
    removed

/// Vuelve al MIDI como estaba antes de los cambios a mano
let restore (path: string) =
    let backup = backupOf path
    if not (File.Exists backup) then false
    else
        File.Copy(backup, path, true)
        File.Delete backup
        true
