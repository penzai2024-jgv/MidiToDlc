/// La letra de cada canción, sílaba por sílaba, para cantar mientras se toca.
/// Sale del arreglo de voz de un .psarc o de los eventos de letra de un MIDI, y se guarda junto a la canción.
module MidiToDlc.Lyrics

open System
open System.IO
open System.Text.Json
open Melanchall.DryWetMidi.Core
open Melanchall.DryWetMidi.Interaction

/// Una sílaba: cuándo empieza y cuánto dura (segundos), el texto, si se pega a la siguiente y si cierra la línea.
type Syllable =
    { t: float
      d: float
      w: string
      j: bool
      e: bool }

let private fileName = "letra.json"
let private lineGapS = 2.0
let private wordsPerLine = 8

let private path (song: Library.Song) = Path.Combine(Library.root, song.Id, fileName)

/// Si nadie marcó dónde termina cada línea, se corta en los silencios largos o cada tantas palabras.
let private breakLines (list: Syllable[]) =
    if list |> Array.exists (fun s -> s.e) then
        list
    else
        let mutable words = 0
        list
        |> Array.mapi (fun i s ->
            if not s.j then words <- words + 1
            let next = if i + 1 < list.Length then Some list[i + 1] else None
            let gap = next |> Option.exists (fun n -> n.t - (s.t + s.d) > lineGapS)
            let full = not s.j && words >= wordsPerLine
            if next.IsNone || gap || full then
                words <- 0
                { s with e = true }
            else
                s)

/// Rocksmith marca con "-" la sílaba que sigue en la misma palabra y con "+" el final de la línea.
let fromVocals (vocals: (float32 * float32 * string) seq) =
    vocals
    |> Seq.map (fun (time, length, lyric) ->
        let text = lyric.Trim()
        let ends = text.EndsWith "+"
        let text = text.TrimEnd('+')
        let joins = text.EndsWith "-"
        { t = float time; d = float length; w = text.TrimEnd('-'); j = joins; e = ends })
    |> Seq.filter (fun s -> s.w <> "" || s.e)
    |> Seq.toArray
    |> breakLines

/// En los MIDI de karaoke, "/" o "\" al principio abre una línea nueva y el espacio separa las palabras.
let private fromMidiEvents (events: (float * string) list) =
    let spaced = events |> List.filter (fun (_, text) -> text.StartsWith " " || text.EndsWith " ") |> List.length
    // Si casi ninguna trae espacios, cada evento es una palabra completa
    let wordPerEvent = spaced * 10 < events.Length
    let items = events |> List.toArray
    let raw =
        items
        |> Array.mapi (fun i (time, text) ->
            let next = if i + 1 < items.Length then Some(snd items[i + 1]) else None
            let nextStartsWord = next |> Option.forall (fun n -> n.StartsWith " " || n.StartsWith "/" || n.StartsWith "\\")
            let clean = text.Trim().TrimStart('/', '\\').Trim()
            let hyphen = clean.EndsWith "-"
            let joins = hyphen || (not wordPerEvent && not (text.EndsWith " ") && not nextStartsWord)
            let nextTime = if i + 1 < items.Length then fst items[i + 1] else time + 0.5
            { t = time; d = max 0.1 (min (nextTime - time) 1.5); w = clean.TrimEnd('-'); j = joins; e = false })
    // La línea que empieza con "/" cierra la anterior
    let ends =
        items |> Array.mapi (fun i _ -> i + 1 < items.Length && (let n = (snd items[i + 1]).TrimStart() in n.StartsWith "/" || n.StartsWith "\\"))
    Array.map2 (fun s e -> { s with e = s.e || e }) raw ends
    |> Array.filter (fun s -> s.w <> "" || s.e)
    |> breakLines

let private midiEvents (path: string) =
    let midi = MidiFile.Read(path, ReadingSettings(TextEncoding = Text.Encoding.UTF8))
    let tempoMap = midi.GetTempoMap()
    let seconds (ticks: int64) =
        let metric = TimeConverter.ConvertTo<MetricTimeSpan>(ticks, tempoMap)
        float metric.TotalMicroseconds / 1_000_000.0
    let timed (pick: MidiEvent -> string option) =
        midi.GetTimedEvents()
        |> Seq.choose (fun e -> pick e.Event |> Option.map (fun text -> seconds e.Time, text))
        |> Seq.sortBy fst
        |> Seq.toList
    let lyrics = timed (function :? LyricEvent as l -> Some l.Text | _ -> None)
    if not lyrics.IsEmpty then
        lyrics
    else
        // Los .kar llevan la letra como texto; las marcas de "@" son el título y los créditos
        timed (function :? TextEvent as t when not (t.Text.StartsWith "@") -> Some t.Text | _ -> None)
        |> fun texts -> if texts.Length >= 20 then texts else []

let private fromMidi (song: Library.Song) =
    song.MidiNames
    |> Array.mapi (fun i _ -> Library.midiPath song i)
    |> Array.choose id
    |> Array.tryPick (fun p ->
        let events = try midiEvents p with _ -> []
        if events.IsEmpty then None else Some(fromMidiEvents events))
    |> Option.defaultValue [||]

let save (song: Library.Song) (syllables: Syllable[]) =
    Directory.CreateDirectory(Path.GetDirectoryName(path song)) |> ignore
    File.WriteAllText(path song, JsonSerializer.Serialize syllables)

/// La guardada; la primera vez se busca en los MIDI y se guarda lo que haya, aunque sea nada.
let load (song: Library.Song) : Syllable[] =
    let file = path song
    let stored =
        if File.Exists file then
            try Some(JsonSerializer.Deserialize<Syllable[]>(File.ReadAllText file)) with _ -> None
        else
            None
    match stored with
    | Some list when not (isNull list) -> list
    | _ ->
        let list = fromMidi song
        (try save song list with _ -> ())
        list

let hasLyrics (song: Library.Song) = (load song).Length > 0
