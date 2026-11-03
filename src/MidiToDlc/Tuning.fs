module MidiToDlc.Tuning

/// Tipo de pista de Rocksmith que se va a generar.
type Instrument =
    | Lead
    | Rhythm
    | Bass

/// MIDI de las cuerdas al aire en afinación estándar (de la 6ª/grave a la 1ª/aguda).
let private guitarStandard = [| 40; 45; 50; 55; 59; 64 |]
let private bassStandard = [| 28; 33; 38; 43 |]

/// Afinaciones predefinidas como desplazamiento en semitonos por cuerda (formato Rocksmith).
let presets : (string * string * int16 array) list =
    [ "e-standard", "E Estándar", [| 0s; 0s; 0s; 0s; 0s; 0s |]
      "drop-d", "Drop D", [| -2s; 0s; 0s; 0s; 0s; 0s |]
      "eb-standard", "Eb Estándar", [| -1s; -1s; -1s; -1s; -1s; -1s |]
      "d-standard", "D Estándar", [| -2s; -2s; -2s; -2s; -2s; -2s |]
      "drop-c#", "Drop C#", [| -3s; -1s; -1s; -1s; -1s; -1s |]
      "drop-c", "Drop C", [| -4s; -2s; -2s; -2s; -2s; -2s |] ]

/// Una afinación que no está en la lista se escribe con sus semitonos: "custom:-2,0,0,0,0,0" (las de los .psarc).
let customPrefix = "custom:"

let tryFindPreset (key: string) =
    if key.StartsWith customPrefix then
        key.Substring(customPrefix.Length).Split(',') |> Array.map int16 |> Some
    else
        presets |> List.tryFind (fun (k, _, _) -> k = key.ToLowerInvariant()) |> Option.map (fun (_, _, t) -> t)

/// Número de cuerdas del instrumento.
let stringCount = function
    | Bass -> 4
    | Lead | Rhythm -> 6

/// Tono MIDI de cada cuerda al aire con la afinación aplicada.
let openStrings (instrument: Instrument) (tuning: int16 array) =
    let standard =
        match instrument with
        | Bass -> bassStandard
        | Lead | Rhythm -> guitarStandard

    standard |> Array.mapi (fun i p -> p + int tuning[i])

let parseInstrument (s: string) =
    match s.ToLowerInvariant() with
    | "bass" | "bajo" -> Bass
    | "rhythm" | "ritmo" -> Rhythm
    | _ -> Lead
