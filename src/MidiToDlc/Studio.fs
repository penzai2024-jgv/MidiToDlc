/// Estudio de videos (solo en este PC): el navegador dibuja la canción tocada sola y la manda ya
/// comprimida (H.264); aquí ffmpeg le pone el audio elegido y deja el MP4 en Documentos.
module MidiToDlc.Studio

open System
open System.Collections.Concurrent
open System.Globalization
open System.IO
open System.Text.RegularExpressions
open System.Threading.Tasks

let private workRoot = Path.Combine(Path.GetTempPath(), "MidiToDlc", "studio")
let videosRoot =
    Path.Combine(Environment.GetFolderPath Environment.SpecialFolder.MyDocuments, "Rocksmith CDLC", "Videos")

let fps = 30
let private maxLengthS = 20.0 * 60.0
let private fadeInS = 0.3
let private fadeOutS = 1.0

type Job =
    { Id: string
      Dir: string
      Video: string
      /// Las pistas de audio que suenan y el volumen de cada una (1 = como viene)
      Audio: string list
      Gains: float list
      /// Las pistas son de la canción entera y hay que saltar hasta el inicio; el audio de las notas ya empieza ahí
      SeekAudio: bool
      FromS: float
      LengthS: float
      FileName: string
      Fade: bool }

let private jobs = ConcurrentDictionary<string, Job>()
let private finished = ConcurrentDictionary<string, string>()

let private inv (x: float) = x.ToString("0.###", CultureInfo.InvariantCulture)

let private maxGain = 2.0   // 100 en la barra = como viene; 200 = el doble

/// Qué se oye, con el volumen de cada pista: "original" (el audio de la canción), "stems" (todas las pistas
/// separadas, cada una con su volumen) o "backing" (las pistas separadas sin la del instrumento)
let private audioFor (song: Library.Song) (choice: string) (without: string) (volumes: float list) : (string * float) list =
    match choice with
    | "original" ->
        match Library.assetPath song "audio" with
        | Some path when File.Exists path -> [ path, 1.0 ]
        | _ -> failwith "Esta canción no tiene audio guardado. Agrégale el audio y vuelve a intentar."
    | "stems" ->
        let stems = Library.stemPaths song
        if stems.Length = 0 then
            failwith "Esta canción no tiene pistas separadas. Sepáralas en la vista previa (Pistas) y vuelve a intentar."
        let gainOf i =
            match List.tryItem i volumes with
            | Some v when not (Double.IsNaN v) -> max 0.0 (min maxGain (v / 100.0))
            | _ -> 1.0
        let mixed = stems |> Array.toList |> List.mapi (fun i path -> path, gainOf i) |> List.filter (fun (_, g) -> g > 0.0)
        if mixed.IsEmpty then failwith "Todas las pistas quedaron en silencio: sube el volumen de alguna."
        mixed
    | "backing" ->
        let stems = Library.stemPaths song
        if stems.Length = 0 then
            failwith "Esta canción no tiene pistas separadas. Sepáralas en la vista previa (Pistas) y vuelve a intentar."
        // Las de Demucs se llaman bass/guitar; las que sube la persona pueden decir "Bajo", "Guitarra"…
        let words = match without with | "bass" -> [ "bass"; "bajo" ] | _ -> [ "guitar"; "guitarra" ]
        let isOut (path: string) =
            let name = Path.GetFileNameWithoutExtension(Library.stemName path).ToLowerInvariant()
            words |> List.exists name.Contains
        if not (stems |> Array.exists isOut) then
            failwith "No encontré la pista de ese instrumento entre las separadas, así que no se puede quitar."
        stems |> Array.filter (isOut >> not) |> Array.toList |> List.map (fun p -> p, 1.0)
    | "midi" -> []   // lo manda el navegador ya tocado, con `saveAudio`
    | _ -> failwith "Ese audio no existe."

let private safeName (text: string) =
    let clean = Regex.Replace(text, @"[\/:*?""<>|\x00-\x1f]", "").Trim().TrimEnd('.')
    if String.IsNullOrWhiteSpace clean then "Video" else clean.Substring(0, min clean.Length 120)

/// Sin pisar otro video con el mismo nombre
let private freePath (name: string) =
    Directory.CreateDirectory videosRoot |> ignore
    let first = Path.Combine(videosRoot, name + ".mp4")
    if not (File.Exists first) then first
    else
        Seq.initInfinite (fun i -> Path.Combine(videosRoot, $"%s{name} (%d{i + 2}).mp4"))
        |> Seq.find (File.Exists >> not)

let start (song: Library.Song) (audio: string) (without: string) (volumes: float list) (fromS: float) (lengthS: float) (fileName: string) (fade: bool) =
    if Double.IsNaN fromS || fromS < 0.0 then failwith "El inicio no es válido."
    if Double.IsNaN lengthS || lengthS <= 0.0 || lengthS > maxLengthS then failwith "La duración no es válida."
    let tracks = audioFor song audio without volumes
    let id = Guid.NewGuid().ToString("N")
    let dir = Path.Combine(workRoot, id)
    Directory.CreateDirectory dir |> ignore
    let fromMidi = audio = "midi"
    let job =
        { Id = id; Dir = dir; Video = Path.Combine(dir, "video.h264")
          Audio = if fromMidi then [ Path.Combine(dir, "notes.wav") ] else List.map fst tracks
          Gains = if fromMidi then [ 1.0 ] else List.map snd tracks
          SeekAudio = not fromMidi
          FromS = fromS; LengthS = lengthS; FileName = safeName fileName; Fade = fade }
    jobs[id] <- job
    id

let private tryJob (id: string) =
    match jobs.TryGetValue id with
    | true, j -> Some j
    | _ -> None

let private cleanup (job: Job) =
    jobs.TryRemove job.Id |> ignore
    try Directory.Delete(job.Dir, true) with _ -> ()

/// Un pedazo más del video comprimido, en orden
let append (id: string) (body: Stream) : Task<bool> =
    task {
        match tryJob id with
        | None -> return false
        | Some job ->
            use file = new FileStream(job.Video, FileMode.Append, FileAccess.Write)
            do! body.CopyToAsync file
            return true
    }

/// El audio de las notas del MIDI, ya tocado por el navegador desde el inicio del video
let saveAudio (id: string) (body: Stream) : Task<bool> =
    task {
        match tryJob id with
        | Some job when not job.SeekAudio ->
            use file = File.Create job.Audio.Head
            do! body.CopyToAsync file
            return true
        | _ -> return false
    }

let cancel (id: string) = tryJob id |> Option.iter cleanup

/// Cada entrada con su volumen y luego todas juntas: "[1:a]volume=0.5[v0];[2:a]…[v0][2:a]amix=…"
let private mixInputs (first: int) (gains: float list) =
    let labelled =
        gains |> List.mapi (fun i g ->
            let input = $"[%d{i + first}:a]"
            if g = 1.0 then "", input else $"%s{input}volume=%s{inv g}[v%d{i}];", $"[v%d{i}]")
    let volumes = labelled |> List.map fst |> String.concat ""
    let inputs = labelled |> List.map snd |> String.concat ""
    volumes, inputs

let private audioFilter (job: Job) =
    let volumes, inputs = mixInputs 1 job.Gains
    let inputs = volumes + inputs
    let mix = if job.Audio.Length > 1 then $"amix=inputs=%d{job.Audio.Length}:normalize=0:duration=longest," else ""
    let fades =
        if job.Fade then
            $"afade=t=in:d=%s{inv fadeInS},afade=t=out:st=%s{inv (max 0.0 (job.LengthS - fadeOutS))}:d=%s{inv fadeOutS},"
        else ""
    $"%s{inputs}%s{mix}%s{fades}aresample=48000[a]"

/// Le pone el audio al video y lo deja en Documentos\Rocksmith CDLC\Videos; devuelve la ruta
let finish (id: string) : Task<string> =
    task {
        let job = tryJob id |> Option.defaultWith (fun () -> failwith "Ese video ya no existe. Vuelve a generarlo.")
        try
            if not (File.Exists job.Video) || FileInfo(job.Video).Length = 0L then failwith "No llegó el video."
            if not (job.Audio |> List.forall File.Exists) then failwith "No llegó el audio de las notas."
            let target = freePath job.FileName
            let seek = if job.SeekAudio then [ "-ss"; inv job.FromS ] else []
            let audioInputs =
                job.Audio |> List.collect (fun path -> seek @ [ "-t"; inv job.LengthS; "-i"; path ])
            let args =
                [ "-hide_banner"; "-nostdin"; "-loglevel"; "error"; "-y"
                  "-fflags"; "+genpts"; "-framerate"; string fps; "-f"; "h264"; "-i"; job.Video ]
                @ audioInputs
                @ [ "-filter_complex"; audioFilter job; "-map"; "0:v"; "-map"; "[a]"
                    "-c:v"; "copy"; "-c:a"; "aac"; "-b:a"; "192k"; "-t"; inv job.LengthS
                    "-movflags"; "+faststart"; target ]
            use proc = PhoneVideo.startTool "ffmpeg" args
            let errors = proc.StandardError.ReadToEndAsync()
            do! proc.WaitForExitAsync()
            if proc.ExitCode <> 0 then
                do (try File.Delete target with _ -> ())
                let! detail = errors
                failwithf "ffmpeg no pudo crear el video: %s" (detail.Trim())
            finished[id] <- target
            return target
        finally
            cleanup job
    }

let private maxListenS = 30.0

/// Un pedazo corto del audio elegido (la canción o las pistas sin el instrumento), para oírlo antes de generar
let listen (song: Library.Song) (audio: string) (without: string) (volumes: float list) (fromS: float) (lengthS: float) : Task<byte[]> =
    task {
        if Double.IsNaN fromS || fromS < 0.0 then failwith "El inicio no es válido."
        if Double.IsNaN lengthS || lengthS <= 0.0 || lengthS > maxListenS then failwith "La duración no es válida."
        let mixed = audioFor song audio without volumes
        let tracks = List.map fst mixed
        if tracks.IsEmpty then failwith "Ese audio lo toca el navegador."
        Directory.CreateDirectory workRoot |> ignore
        let target = Path.Combine(workRoot, Guid.NewGuid().ToString("N") + ".wav")
        try
            let inputs = tracks |> List.collect (fun path -> [ "-ss"; inv fromS; "-t"; inv lengthS; "-i"; path ])
            let mix =
                let volumes, names = mixInputs 0 (List.map snd mixed)
                if tracks.Length > 1 then
                    [ "-filter_complex"; $"%s{volumes}%s{names}amix=inputs=%d{tracks.Length}:normalize=0[a]"; "-map"; "[a]" ]
                elif volumes <> "" then
                    // Una sola pista con su volumen: la salida de ese filtro es la del audio
                    [ "-filter_complex"; volumes.TrimEnd(';').Replace("[v0]", "[a]"); "-map"; "[a]" ]
                else []
            let args =
                [ "-hide_banner"; "-nostdin"; "-loglevel"; "error"; "-y" ] @ inputs @ mix
                @ [ "-ac"; "2"; "-ar"; "44100"; "-c:a"; "pcm_s16le"; target ]
            use proc = PhoneVideo.startTool "ffmpeg" args
            let errors = proc.StandardError.ReadToEndAsync()
            do! proc.WaitForExitAsync()
            if proc.ExitCode <> 0 then
                let! detail = errors
                failwithf "ffmpeg no pudo preparar el audio: %s" (detail.Trim())
            return! File.ReadAllBytesAsync target
        finally
            try File.Delete target with _ -> ()
    }

// ---------- Voz y batería sacadas del audio: notas para que suenen en el audio del MIDI ----------
/// Una pista que se saca de las separadas: dónde se guardan sus notas, cómo se reconoce y con qué modo se transcribe
type StemPart =
    { File: string
      Words: string list
      Mode: string
      Name: string }

let voicePart = { File = "voz.json"; Words = [ "vocal"; "voz"; "voice" ]; Mode = "--voice"; Name = "voz" }
let drumsPart = { File = "bateria.json"; Words = [ "drum"; "bateria"; "batería" ]; Mode = "--drums"; Name = "batería" }

let private partPath (song: Library.Song) (part: StemPart) = Path.Combine(Library.root, song.Id, part.File)

/// La pista entre las separadas (las de Demucs se llaman vocals/drums; una subida puede decir "voz", "batería")
let partStem (song: Library.Song) (part: StemPart) =
    Library.stemPaths song
    |> Array.tryFind (fun path ->
        let name = Path.GetFileNameWithoutExtension(Library.stemName path).ToLowerInvariant()
        part.Words |> List.exists name.Contains)

let loadPart (song: Library.Song) (part: StemPart) : float[][] =
    let path = partPath song part
    if File.Exists path then
        try Text.Json.JsonSerializer.Deserialize<float[][]>(File.ReadAllText path) with _ -> [||]
    else [||]

let savePart (song: Library.Song) (part: StemPart) (notes: float[][]) =
    File.WriteAllText(partPath song part, Text.Json.JsonSerializer.Serialize notes)

let filePath (id: string) =
    match finished.TryGetValue id with
    | true, path when File.Exists path -> Some path
    | _ -> None

let reveal (id: string) =
    match filePath id with
    | Some path ->
        Diagnostics.Process.Start(Diagnostics.ProcessStartInfo("explorer.exe", $"/select,\"{path}\"", UseShellExecute = true)) |> ignore
        true
    | None -> false

// ---------- Videos pedidos desde el celular: los dibuja este PC en un Edge (o Chrome) sin ventana ----------
/// Cómo va: "working", "done" o "error"; al terminar, el trabajo del video y su nombre
type RemoteStatus =
    { State: string
      Message: string
      Progress: float
      Job: string
      Name: string }

type private Remote =
    { Id: string
      Params: string
      Profile: string
      mutable Browser: Diagnostics.Process option
      mutable Status: RemoteStatus
      mutable LastReport: DateTime }

let private remotes = ConcurrentDictionary<string, Remote>()
// Si el navegador oculto deja de avisar este tiempo, se da por caído
let private remoteSilenceS = 120.0

let private browserPath () =
    let roots =
        [ Environment.SpecialFolder.ProgramFilesX86; Environment.SpecialFolder.ProgramFiles; Environment.SpecialFolder.LocalApplicationData ]
        |> List.map Environment.GetFolderPath
    [ for root in roots do
          yield Path.Combine(root, "Microsoft", "Edge", "Application", "msedge.exe")
          yield Path.Combine(root, "Google", "Chrome", "Application", "chrome.exe") ]
    |> List.tryFind File.Exists

/// Edge se relanza a sí mismo: el proceso que se abrió ya no es el navegador. Se cierra por su canal de
/// control (solo en 127.0.0.1, con el puerto que el propio navegador anota en su carpeta de perfil).
let private closeBrowser (profile: string) =
    task {
        let portFile = Path.Combine(profile, "DevToolsActivePort")
        if File.Exists portFile then
            let lines = File.ReadAllLines portFile
            if lines.Length >= 2 then
                use socket = new Net.WebSockets.ClientWebSocket()
                use timeout = new Threading.CancellationTokenSource(5000)
                do! socket.ConnectAsync(Uri($"ws://127.0.0.1:%s{lines[0].Trim()}%s{lines[1].Trim()}"), timeout.Token)
                let message = Text.Encoding.UTF8.GetBytes """{"id":1,"method":"Browser.close"}"""
                do! socket.SendAsync(ArraySegment message, Net.WebSockets.WebSocketMessageType.Text, true, timeout.Token)
    }

let private stopBrowser (remote: Remote) =
    remote.Browser |> Option.iter (fun p -> try (if not p.HasExited then p.Kill true); p.Dispose() with _ -> ())
    remote.Browser <- None
    let profile = remote.Profile
    Task.Run(fun () ->
        task {
            try do! closeBrowser profile with e -> printfn "No se pudo cerrar el navegador del video: %s" e.Message
            // El navegador tarda un momento en soltar sus archivos
            let mutable left = 5
            while left > 0 && Directory.Exists profile do
                do! Task.Delay 2000
                try Directory.Delete(profile, true) with _ -> ()
                left <- left - 1
        } :> Task) |> ignore

let private working (remote: Remote) = remote.Status.State = "working"

/// Empieza un video con los ajustes que eligió el celular; devuelve su número
let remoteStart (paramsJson: string) (baseUrl: string) =
    if remotes.Values |> Seq.exists working then failwith "El PC ya está haciendo un video. Espera a que termine."
    let browser = browserPath () |> Option.defaultWith (fun () -> failwith "El PC necesita Microsoft Edge o Google Chrome para dibujar el video.")
    let id = Guid.NewGuid().ToString("N")
    let profile = Path.Combine(workRoot, "navegador-" + id)
    Directory.CreateDirectory profile |> ignore
    let remote =
        { Id = id; Params = paramsJson; Profile = profile; Browser = None
          Status = { State = "working"; Message = "Abriendo la canción en el PC…"; Progress = 0.0; Job = ""; Name = "" }
          LastReport = DateTime.Now }
    remotes[id] <- remote
    let info = Diagnostics.ProcessStartInfo(browser, UseShellExecute = false, CreateNoWindow = true)
    for a in [ "--headless=new"; $"--user-data-dir=%s{profile}"; "--no-first-run"; "--no-default-browser-check"
               "--disable-extensions"; "--mute-audio"; "--autoplay-policy=no-user-gesture-required"
               "--remote-debugging-address=127.0.0.1"; "--remote-debugging-port=0"
               $"%s{baseUrl}/?estudio=%s{id}" ] do
        info.ArgumentList.Add a
    try
        remote.Browser <- Some(Diagnostics.Process.Start info)
    with e ->
        remotes.TryRemove id |> ignore
        failwithf "No se pudo abrir el navegador del PC: %s" e.Message
    id

let private tryRemote (id: string) =
    match remotes.TryGetValue id with
    | true, r -> Some r
    | _ -> None

/// Lo que eligió el celular, para el navegador oculto
let remoteParams (id: string) = tryRemote id |> Option.map (fun r -> r.Params)

/// El navegador oculto avisa cómo va; al terminar (bien o mal) se cierra
let remoteReport (id: string) (status: RemoteStatus) =
    match tryRemote id with
    | Some remote when working remote ->
        remote.Status <- status
        remote.LastReport <- DateTime.Now
        if not (working remote) then stopBrowser remote
        true
    | _ -> false

let remoteStatus (id: string) =
    tryRemote id
    |> Option.map (fun remote ->
        if working remote && (DateTime.Now - remote.LastReport).TotalSeconds > remoteSilenceS then
            remote.Status <- { remote.Status with State = "error"; Message = "El PC dejó de responder mientras hacía el video. Vuelve a intentarlo." }
            stopBrowser remote
        remote.Status)

let remoteCancel (id: string) =
    tryRemote id
    |> Option.iter (fun remote ->
        if remote.Status.Job <> "" then cancel remote.Status.Job
        if working remote then
            remote.Status <- { remote.Status with State = "error"; Message = "Se canceló el video." }
        stopBrowser remote)
