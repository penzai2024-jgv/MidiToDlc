/// Convierte notas MIDI (solo tono) en posiciones cuerda/traste jugables.
/// Usa programación dinámica para minimizar los saltos de la mano por el mástil.
module MidiToDlc.FretAssigner

open System
open MidiToDlc.MidiReader

type FrettedNote =
    { String: int
      Fret: int
      Pitch: int
      TimeMs: float
      EndMs: float }

/// Un instante de la canción: una nota sola o un acorde.
type FrettedEvent =
    { TimeMs: float
      Notes: FrettedNote list
      /// Primer traste de la ventana de 4 trastes donde está la mano.
      Anchor: int }

    member this.IsChord = this.Notes.Length > 1

type Settings =
    { OpenStrings: int array
      MaxFret: int
      /// Notas que empiezan dentro de esta ventana se tratan como un acorde.
      ChordWindowMs: float }

let [<Literal>] private AnchorWidth = 4
let [<Literal>] private MaxCandidates = 40

type private RawEvent = { Time: float; Notes: MidiNote list }

/// Agrupa las notas que suenan a la vez.
let private groupEvents (windowMs: float) (notes: MidiNote array) =
    let sorted = notes |> Array.sortBy (fun n -> n.TimeMs, n.Pitch)
    let result = ResizeArray<RawEvent>()

    for n in sorted do
        if result.Count > 0 && n.TimeMs - result[result.Count - 1].Time <= windowMs then
            let last = result[result.Count - 1]
            result[result.Count - 1] <- { last with Notes = last.Notes @ [ n ] }
        else
            result.Add { Time = n.TimeMs; Notes = [ n ] }

    result |> Seq.toList

/// Lleva el tono al rango del instrumento subiendo o bajando octavas.
let private fitPitch (lowest: int) (highest: int) (pitch: int) =
    let mutable p = pitch
    while p < lowest do p <- p + 12
    while p > highest do p <- p - 12
    p

/// Deja a lo sumo maxNotes notas: conserva la más grave y las más agudas.
let private limitNotes (maxNotes: int) (notes: MidiNote list) =
    if notes.Length <= maxNotes then
        notes
    else
        let sorted = notes |> List.sortBy (fun n -> n.Pitch)
        List.head sorted :: (sorted |> List.rev |> List.take (maxNotes - 1))

type private Candidate =
    { Positions: (MidiNote * int * int) list // nota, cuerda, traste
      MinFret: int
      MaxFret: int
      HasFretted: bool
      Cost: float
      AvgString: float }

let private makeCandidate (positions: (MidiNote * int * int) list) =
    let fretted = positions |> List.map (fun (_, _, f) -> f) |> List.filter (fun f -> f > 0)
    let strings = positions |> List.map (fun (_, s, _) -> s)
    let gaps =
        if strings.Length > 1 then
            (List.max strings - List.min strings + 1) - strings.Length
        else
            0

    { Positions = positions
      MinFret = if fretted.IsEmpty then 0 else List.min fretted
      MaxFret = if fretted.IsEmpty then 0 else List.max fretted
      HasFretted = not fretted.IsEmpty
      Cost =
        (positions |> List.sumBy (fun (_, _, f) -> 0.03 * float f))
        + 0.3 * float gaps
      AvgString = strings |> List.averageBy float }

/// Todas las formas de tocar un grupo de notas en cuerdas distintas.
let private enumerate (settings: Settings) (maxSpan: int) (notes: MidiNote list) =
    let strings = settings.OpenStrings.Length

    let rec go (remaining: MidiNote list) (used: Set<int>) (acc: (MidiNote * int * int) list) =
        match remaining with
        | [] -> [ List.rev acc ]
        | n :: rest ->
            [ for s in 0 .. strings - 1 do
                  if not (used.Contains s) then
                      let fret = n.Pitch - settings.OpenStrings[s]
                      if fret >= 0 && fret <= settings.MaxFret then
                          yield! go rest (used.Add s) ((n, s, fret) :: acc) ]

    go notes Set.empty []
    |> List.map makeCandidate
    |> List.filter (fun c -> not c.HasFretted || c.MaxFret - c.MinFret <= maxSpan)

/// La posición que traía la canción original (.psarc), si todas sus notas la tienen y cabe en esta afinación
let private original (settings: Settings) (notes: MidiNote list) =
    let place (n: MidiNote) =
        if n.String < 0 || n.String >= settings.OpenStrings.Length then None
        else
            let fret = n.Pitch - settings.OpenStrings[n.String]
            if fret >= 0 && fret <= settings.MaxFret then Some(n, n.String, fret) else None
    let placed = notes |> List.map place
    let strings = placed |> List.choose id |> List.map (fun (_, s, _) -> s)
    if placed |> List.forall Option.isSome && (List.distinct strings).Length = strings.Length then
        Some(makeCandidate (List.choose id placed))
    else None

let private candidatesFor (settings: Settings) (notes: MidiNote list) =
  match original settings notes with
  | Some fixedPlace -> [| fixedPlace |]
  | None ->
    let rec tryWith (notes: MidiNote list) =
        let found =
            match enumerate settings (AnchorWidth - 1) notes with
            | [] -> enumerate settings (AnchorWidth + 1) notes
            | c -> c

        match found with
        | [] when notes.Length > 1 ->
            // Imposible de tocar: quitar una nota intermedia y volver a intentar
            let sorted = notes |> List.sortBy (fun n -> n.Pitch)
            let removeAt = sorted.Length / 2
            tryWith (sorted |> List.removeAt removeAt)
        | c -> c

    tryWith notes
    |> List.sortBy (fun c -> c.Cost)
    |> List.truncate MaxCandidates
    |> List.toArray

/// Ventanas de mano (anchors) donde cabe el candidato.
let private anchorsFor (maxAnchor: int) (c: Candidate) =
    if not c.HasFretted then
        [| 1 .. maxAnchor |]
    else
        let lo = max 1 (c.MaxFret - (AnchorWidth - 1))
        let hi = min maxAnchor c.MinFret
        if lo <= hi then [| lo .. hi |] else [| min maxAnchor c.MinFret |]

let private transitionCost (prevAnchor: int) (prev: Candidate) (anchor: int) (cur: Candidate) =
    let move =
        if prevAnchor = anchor then 0.0
        else 1.0 + 0.15 * float (abs (prevAnchor - anchor))

    move + 0.05 * abs (prev.AvgString - cur.AvgString)

/// Asigna cuerda y traste a todas las notas.
let assign (settings: Settings) (notes: MidiNote array) : FrettedEvent list =
    let lowest = settings.OpenStrings[0]
    let highest = settings.OpenStrings[settings.OpenStrings.Length - 1] + settings.MaxFret
    let maxAnchor = settings.MaxFret - (AnchorWidth - 1)

    let events =
        groupEvents settings.ChordWindowMs notes
        |> List.map (fun e ->
            let fitted =
                e.Notes
                |> List.map (fun n -> { n with Pitch = fitPitch lowest highest n.Pitch })
                |> List.distinctBy (fun n -> n.Pitch)
                |> limitNotes settings.OpenStrings.Length

            e.Time, fitted)
        |> List.toArray

    if events.Length = 0 then
        []
    else
        // Estados: (candidato, anchor) por evento
        let states =
            events
            |> Array.map (fun (_, ns) ->
                candidatesFor settings ns
                |> Array.collect (fun c -> anchorsFor maxAnchor c |> Array.map (fun a -> c, a)))

        let cost = states |> Array.map (fun s -> Array.create s.Length Double.MaxValue)
        let back = states |> Array.map (fun s -> Array.create s.Length -1)

        for j in 0 .. states[0].Length - 1 do
            let c, a = states[0][j]
            cost[0][j] <- c.Cost + 0.01 * float a

        for i in 1 .. states.Length - 1 do
            for j in 0 .. states[i].Length - 1 do
                let c, a = states[i][j]
                let own = c.Cost + 0.01 * float a
                let mutable best = Double.MaxValue
                let mutable bestK = -1

                for k in 0 .. states[i - 1].Length - 1 do
                    let pc, pa = states[i - 1][k]
                    let total = cost[i - 1][k] + transitionCost pa pc a c
                    if total < best then
                        best <- total
                        bestK <- k

                cost[i][j] <- best + own
                back[i][j] <- bestK

        // Reconstruir el mejor camino
        let path = Array.create states.Length 0
        let last = states.Length - 1
        path[last] <- cost[last] |> Array.mapi (fun i v -> i, v) |> Array.minBy snd |> fst

        for i in last .. -1 .. 1 do
            path[i - 1] <- back[i][path[i]]

        [ for i in 0 .. states.Length - 1 do
              let c, a = states[i][path[i]]
              let time, _ = events[i]

              { TimeMs = time
                Anchor = a
                Notes =
                  c.Positions
                  |> List.map (fun (n, s, f) ->
                      { String = s; Fret = f; Pitch = n.Pitch; TimeMs = time; EndMs = n.EndMs })
                  |> List.sortBy (fun n -> n.String) } ]
