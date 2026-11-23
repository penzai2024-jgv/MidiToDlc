/// Genera el MIDI de guitarra y bajo desde el audio, llamando a audio2midi.py (Demucs + Basic Pitch).
module MidiToDlc.AudioToMidi

open System
open System.Diagnostics
open System.IO
open System.Text.Json

type Generated =
    { MidiPath: string
      GuitarNotes: int
      BassNotes: int
      Tempo: float }

type DetectedOffset =
    { OffsetMs: float
      /// Cuánto varía el desfase entre tramos de la canción.
      SpreadMs: float
      /// Falso si un solo número no alcanza para toda la canción.
      Steady: bool
      /// Tramos de la canción en los que se pudo medir.
      SectionCount: int
      /// La armonía y el primer sonido del audio dan lo mismo. Si no, puede ser otra canción
      /// u otra versión, o una intro que el MIDI no tiene.
      Confirmed: bool }

/// Busca la carpeta audio2midi subiendo desde donde está el programa (sirve para app\ y para bin\).
let private tryFindFolder () =
    let fromEnv =
        Environment.GetEnvironmentVariable("MIDITODLC_AUDIO2MIDI")
        |> Option.ofObj
        |> Option.filter Directory.Exists

    match fromEnv with
    | Some dir -> Some dir
    | None ->
        Seq.unfold (fun (dir: DirectoryInfo) -> if isNull dir then None else Some(dir, dir.Parent)) (DirectoryInfo(AppContext.BaseDirectory))
        |> Seq.truncate 8
        |> Seq.map (fun d -> Path.Combine(d.FullName, "audio2midi"))
        |> Seq.tryFind (fun d -> File.Exists(Path.Combine(d, "audio2midi.py")))

/// Rutas del Python del entorno y del script, si están instalados.
let tryFindTools () =
    tryFindFolder ()
    |> Option.bind (fun dir ->
        let python = Path.Combine(dir, ".venv", "Scripts", "python.exe")
        let script = Path.Combine(dir, "audio2midi.py")
        if File.Exists python then Some(python, script) else None)

let isAvailable () = (tryFindTools ()).IsSome

let private notInstalled =
    "Esta función no está instalada. Ejecuta \"Instalar audio a MIDI.bat\" en la carpeta de MidiToDlc."

/// Ejecuta un script de la carpeta audio2midi y devuelve el JSON de su última línea.
let private runScript (scriptName: string) (args: string list) (what: string) (log: string -> unit) : Async<JsonDocument> =
    async {
        let python, mainScript =
            tryFindTools () |> Option.defaultWith (fun () -> failwith notInstalled)
        let script = Path.Combine(Path.GetDirectoryName mainScript, scriptName)

        let startInfo =
            ProcessStartInfo(
                FileName = python,
                CreateNoWindow = true,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Text.Encoding.UTF8,
                StandardErrorEncoding = Text.Encoding.UTF8)

        for arg in [ "-I"; script ] @ args do
            startInfo.ArgumentList.Add(arg)
        startInfo.Environment["PYTHONIOENCODING"] <- "utf-8"
        startInfo.Environment["PYTHONUTF8"] <- "1"

        use proc = new Process(StartInfo = startInfo)
        let lastJson = ref ""
        let errors = Collections.Concurrent.ConcurrentQueue<string>()

        proc.OutputDataReceived.Add(fun e ->
            match e.Data with
            | null -> ()
            | line when line.StartsWith "PROGRESO: " -> log (line.Substring 10)
            | line when line.TrimStart().StartsWith "{" -> lastJson.Value <- line
            | _ -> ())
        proc.ErrorDataReceived.Add(fun e -> if not (isNull e.Data) then errors.Enqueue e.Data)

        proc.Start() |> ignore
        proc.BeginOutputReadLine()
        proc.BeginErrorReadLine()
        do! proc.WaitForExitAsync() |> Async.AwaitTask

        let json = lastJson.Value
        if String.IsNullOrWhiteSpace json then
            let tail = errors |> Seq.rev |> Seq.truncate 5 |> Seq.rev |> String.concat "\n"
            failwith $"%s{what} falló.\n%s{tail}"

        let doc = JsonDocument.Parse(json)
        match doc.RootElement.TryGetProperty("error") with
        | true, err -> return failwith $"%s{what} falló: %s{err.GetString()}"
        | _ -> return doc
    }

/// Separa guitarra y bajo, los transcribe y devuelve el MIDI generado.
let generate (audioPath: string) (outDir: string) (bpmHint: float option) (log: string -> unit) : Async<Generated> =
    async {
        Directory.CreateDirectory(outDir) |> ignore

        let bpmArgs =
            match bpmHint with
            | Some bpm when bpm > 0.0 -> [ "--bpm"; bpm.ToString(Globalization.CultureInfo.InvariantCulture) ]
            | _ -> []

        use! doc = runScript "audio2midi.py" ([ audioPath; outDir ] @ bpmArgs) "La generación del MIDI" log
        let root = doc.RootElement
        let notes = root.GetProperty("notes")
        let count (name: string) =
            match notes.TryGetProperty(name) with
            | true, v -> v.GetInt32()
            | _ -> 0

        return
            { MidiPath = root.GetProperty("midi").GetString()
              GuitarNotes = count "guitar"
              BassNotes = count "bass"
              Tempo = root.GetProperty("tempo").GetDouble() }
    }

/// Separa el audio en todas sus pistas (voz, batería, bajo, guitarra, piano, otros) como OGG.
/// Devuelve (nombre, ruta) en el orden del modelo; las pistas casi mudas no vienen.
let separateAll (audioPath: string) (outDir: string) (log: string -> unit) : Async<(string * string) list> =
    async {
        Directory.CreateDirectory(outDir) |> ignore
        use! doc = runScript "audio2midi.py" [ audioPath; outDir; "--separate-only" ] "La separación de las pistas" log
        return
            [ for stem in doc.RootElement.GetProperty("stems").EnumerateObject() do
                  stem.Name, stem.Value.GetString() ]
    }

/// Mide cuánto hay que desplazar las notas del MIDI para que coincidan con el audio.
let detectOffset (midiPath: string) (audioPath: string) (log: string -> unit) : Async<DetectedOffset> =
    async {
        use! doc = runScript "desfase.py" [ midiPath; audioPath ] "La detección del desfase" log
        let root = doc.RootElement
        return
            { OffsetMs = root.GetProperty("offsetMs").GetDouble()
              SpreadMs = root.GetProperty("spreadMs").GetDouble()
              Steady = root.GetProperty("steady").GetBoolean()
              SectionCount = root.GetProperty("sectionCount").GetInt32()
              Confirmed = root.GetProperty("agrees").GetBoolean() }
    }
