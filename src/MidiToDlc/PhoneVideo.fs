/// Video grabado con el celular: se alinea con la capa del juego comparando su sonido con el de la canción,
/// y ffmpeg pone la capa (con transparencia) encima del video del celular.
module MidiToDlc.PhoneVideo

open System
open System.Collections.Concurrent
open System.Diagnostics
open System.IO
open System.Numerics
open System.Text.RegularExpressions
open System.Threading.Tasks

let private workRoot = Path.Combine(Path.GetTempPath(), "MidiToDlc", "videos")
let private rate = 8000              // muestras por segundo para comparar el sonido
let private hop = 80                 // 10 ms por cuadro de energía
let private refineS = 0.06           // el ajuste fino busca ±60 ms alrededor del grueso (que va de a 50 ms)
let private refineWindowS = 30.0     // con 30 s de sonido basta para el ajuste fino
let private minConfidence = 6.0      // cuántas desviaciones sobre el promedio debe sobresalir el pico

/// ffmpeg y ffprobe: junto al programa, en el PATH o donde los deja winget
let private findTool (name: string) =
    let exe = name + ".exe"
    let path = Environment.GetEnvironmentVariable "PATH" |> Option.ofObj |> Option.defaultValue ""
    [ yield Path.Combine(AppContext.BaseDirectory, exe)
      yield! path.Split(';', StringSplitOptions.RemoveEmptyEntries) |> Seq.map (fun d -> Path.Combine(d.Trim('"'), exe))
      yield Path.Combine(Environment.GetFolderPath Environment.SpecialFolder.LocalApplicationData, "Microsoft", "WinGet", "Links", exe) ]
    |> List.tryFind File.Exists
    |> Option.defaultWith (fun () -> failwith "Falta ffmpeg. Instálalo con: winget install Gyan.FFmpeg")

let private startTool (name: string) (args: string seq) =
    let info =
        ProcessStartInfo(findTool name, CreateNoWindow = true, UseShellExecute = false,
                         RedirectStandardOutput = true, RedirectStandardError = true)
    for a in args do info.ArgumentList.Add a
    Process.Start info

/// Guarda un video subido y devuelve su nombre en la carpeta de trabajo
/// Un archivo nuevo en la carpeta de trabajo: su nombre (lo que se pasa entre páginas) y su ruta
let newFile (ext: string) =
    Directory.CreateDirectory workRoot |> ignore
    let ext = if Regex.IsMatch(ext, "^\.[A-Za-z0-9]{2,5}$") then ext.ToLowerInvariant() else ".bin"
    let name = Guid.NewGuid().ToString("N") + ext
    name, Path.Combine(workRoot, name)

let save (body: Stream) (ext: string) : Task<string> =
    task {
        let name, path = newFile ext
        use file = File.Create path
        do! body.CopyToAsync file
        return name
    }

let private pathOf (name: string) =
    let clean = Path.GetFileName(name: string)
    let path = Path.Combine(workRoot, clean)
    if clean = name && File.Exists path then path else failwith "No encontré el video subido. Vuelve a importarlo."

/// El sonido en mono, a 8 kHz
let private readAudio (path: string) : float32[] =
    use proc = startTool "ffmpeg" [ "-hide_banner"; "-nostdin"; "-loglevel"; "error"; "-i"; path; "-vn"; "-ac"; "1"; "-ar"; string rate; "-f"; "f32le"; "-" ]
    let errors = proc.StandardError.ReadToEndAsync()
    use buffer = new MemoryStream()
    proc.StandardOutput.BaseStream.CopyTo buffer
    proc.WaitForExit()
    let bytes = buffer.ToArray()
    if bytes.Length < rate * 4 then failwithf "Uno de los videos no tiene sonido. %s" errors.Result
    let samples = Array.zeroCreate<float32> (bytes.Length / 4)
    Buffer.BlockCopy(bytes, 0, samples, 0, samples.Length * 4)
    samples

/// Cuánto sube la energía cada 10 ms: los golpes de la canción, que se reconocen aunque el sonido pase por cables y micrófonos
let private onsets (samples: float32[]) =
    let frames = samples.Length / hop
    let energy =
        Array.init frames (fun i ->
            let mutable sum = 0.0
            for j in i * hop .. i * hop + hop - 1 do sum <- sum + float samples[j] * float samples[j]
            log (1e-9 + sum))
    let rise = Array.init frames (fun i -> if i = 0 then 0.0 else max 0.0 (energy[i] - energy[i - 1]))
    let mean = Array.average rise
    rise |> Array.map (fun v -> v - mean)

let private fft (a: Complex[]) (invert: bool) =
    let n = a.Length
    let mutable j = 0
    for i in 1 .. n - 1 do
        let mutable bit = n >>> 1
        while j &&& bit <> 0 do
            j <- j ^^^ bit
            bit <- bit >>> 1
        j <- j ^^^ bit
        if i < j then
            let t = a[i]
            a[i] <- a[j]
            a[j] <- t
    let mutable len = 2
    while len <= n do
        let angle = 2.0 * Math.PI / float len * (if invert then 1.0 else -1.0)
        let wlen = Complex(cos angle, sin angle)
        for i in 0 .. len .. n - 1 do
            let mutable w = Complex.One
            for k in 0 .. len / 2 - 1 do
                let u = a[i + k]
                let v = a[i + k + len / 2] * w
                a[i + k] <- u + v
                a[i + k + len / 2] <- u - v
                w <- w * wlen
        len <- len <<< 1

/// Cuadros (de 10 ms) que el celular va adelante de la capa, y qué tan claro sobresale ese resultado
let private coarseLag (layer: float[]) (phone: float[]) =
    let mutable n = 1
    while n < layer.Length + phone.Length do n <- n <<< 1
    let a = Array.init n (fun i -> if i < layer.Length then Complex(layer[i], 0.0) else Complex.Zero)
    let b = Array.init n (fun i -> if i < phone.Length then Complex(phone[i], 0.0) else Complex.Zero)
    fft a false
    fft b false
    let c = Array.init n (fun i -> Complex.Conjugate a[i] * b[i])
    fft c true
    let scores = c |> Array.map (fun v -> v.Real)
    let best = scores |> Array.indexed |> Array.maxBy snd |> fst
    let mean = Array.average scores
    let spread = sqrt (scores |> Array.averageBy (fun s -> (s - mean) * (s - mean)))
    let lag = if best > n / 2 then best - n else best
    lag, (if spread > 0.0 then (scores[best] - mean) / spread else 0.0)

/// Afina a la muestra comparando la onda en un tramo donde suenan los dos
let private refine (layer: float32[]) (phone: float32[]) (lag: int) =
    let reach = int (refineS * float rate)
    let length = int (refineWindowS * float rate)
    // Tramo de la capa que, corrido, cae dentro del video del celular
    let first = max 0 (-lag + reach)
    let last = min layer.Length (phone.Length - lag - reach)
    if last - first < rate then lag
    else
        let start = first + max 0 ((last - first - length) / 2)
        let stop = min last (start + length)
        let score d =
            let mutable sum = 0.0
            for t in start .. stop - 1 do sum <- sum + float layer[t] * float phone[t + lag + d]
            sum
        lag + ([ -reach .. reach ] |> List.maxBy score)

let private fluxHop = 400            // 50 ms por cuadro de bandas
let private fluxSize = 1024
let private fluxBands = 48
let private fluxFrameS = float fluxHop / float rate

/// Cuánto sube la energía en cada banda de frecuencia cada 50 ms. Reconoce la canción aunque encima suene
/// fuerte el instrumento de quien toca (por golpes de energía solos, el instrumento la tapa).
let private bandFlux (samples: float32[]) : float[][] =
    let frames = max 0 ((samples.Length - fluxSize) / fluxHop)
    let window = Array.init fluxSize (fun i -> 0.5 - 0.5 * cos (2.0 * Math.PI * float i / float (fluxSize - 1)))
    let edges = Array.init (fluxBands + 1) (fun i -> 60.0 * Math.Pow(3800.0 / 60.0, float i / float fluxBands))
    let binOf (hz: float) = int (hz * float fluxSize / float rate)
    let ranges = Array.init fluxBands (fun b -> binOf edges[b], max (binOf edges[b] + 1) (binOf edges[b + 1]))
    let level =
        Array.init frames (fun f ->
            let buf = Array.init fluxSize (fun i -> Complex(float samples[f * fluxHop + i] * window[i], 0.0))
            fft buf false
            Array.init fluxBands (fun b ->
                let lo, hi = ranges[b]
                let mutable sum = 0.0
                for k in lo .. hi - 1 do sum <- sum + buf[k].Magnitude
                log (1e-6 + sum)))
    let rise = Array.init frames (fun f -> Array.init fluxBands (fun b -> if f = 0 then 0.0 else max 0.0 (level[f][b] - level[f - 1][b])))
    let means = Array.init fluxBands (fun b -> if frames = 0 then 0.0 else rise |> Array.averageBy (fun r -> r[b]))
    rise
    |> Array.map (fun r ->
        let c = Array.init fluxBands (fun b -> r[b] - means[b])
        let norm = sqrt (c |> Array.sumBy (fun v -> v * v))
        if norm > 0.0 then c |> Array.map (fun v -> v / norm) else c)

/// Espectro de cada banda, rellenado a n, para correlacionar con FFT
let private bandSpectra (feat: float[][]) (first: int) (count: int) (n: int) =
    Array.init fluxBands (fun b ->
        let a = Array.init n (fun i -> if i < count && first + i < feat.Length then Complex(feat[first + i][b], 0.0) else Complex.Zero)
        fft a false
        a)

/// Similitud de b contra a para cada corrimiento: c[k] = suma de a[k + t]·b[t] en todas las bandas
let private crossScores (a: Complex[][]) (b: Complex[][]) (n: int) =
    let c = Array.init n (fun i ->
        let mutable acc = Complex.Zero
        for band in 0 .. fluxBands - 1 do acc <- acc + a[band][i] * Complex.Conjugate(b[band][i])
        acc)
    fft c true
    c |> Array.map (fun v -> v.Real)

let private zScore (scores: float[]) (best: int) =
    let mean = Array.average scores
    let spread = sqrt (scores |> Array.averageBy (fun s -> (s - mean) * (s - mean)))
    if spread > 0.0 then (scores[best] - mean) / spread else 0.0

/// Segundos que la canción va más adelante en el video del celular que en la capa del juego
let align (layerPath: string) (phonePath: string) =
    let layer = readAudio layerPath
    let phone = readAudio phonePath
    let lf, pf = bandFlux layer, bandFlux phone
    let mutable n = 1
    while n < lf.Length + pf.Length do n <- n <<< 1
    // c[k] alto: la capa en k coincide con el celular en 0 (el celular va k cuadros atrás)
    let scores = crossScores (bandSpectra lf 0 lf.Length n) (bandSpectra pf 0 pf.Length n) n
    let best = scores |> Array.indexed |> Array.maxBy snd |> fst
    if zScore scores best < minConfidence then
        failwith "No pude alinear los videos: en el del celular casi no se oye la canción. Revisa que la salida de la interfaz llegue al micrófono del celular."
    let frames = if best > n / 2 then best - n else best
    float (refine layer phone (-frames * fluxHop)) / float rate

let private windowFrames = 160      // 8 s de video por ventana
let private stepFrames = 60         // una ventana cada 3 s
let private sameJumpS = 0.12        // ventanas seguidas con el mismo desfase son el mismo tramo

/// Un tramo del video que corresponde, sin saltos, a un tramo de la canción (Song < 0: la canción aún no empezaba)
type Segment = { Phone: float; Song: float; Length: float }

/// Dónde cae cada parte del video dentro de la canción: si se repitió o se saltó una parte al grabar,
/// cada tramo encuentra su lugar por separado (cada 3 s se busca en toda la canción).
let segments (songAudioPath: string) (phoneName: string) =
    let song = bandFlux (readAudio songAudioPath)
    let phone = bandFlux (readAudio (pathOf phoneName))
    let mutable n = 1
    while n < song.Length + windowFrames do n <- n <<< 1
    let songSpec = bandSpectra song 0 song.Length n
    let span = max 0 (song.Length - windowFrames)
    let found =
        [| for w in 0 .. stepFrames .. max 0 (phone.Length - windowFrames) do
               let scores = crossScores songSpec (bandSpectra phone w windowFrames n) n |> Array.truncate (span + 1)
               let best = scores |> Array.indexed |> Array.maxBy snd |> fst
               yield w, best |]
    let seconds (frames: int) = float frames * fluxFrameS
    // Se agrupan las ventanas seguidas con el mismo desfase (canción − video)
    let groups = ResizeArray<ResizeArray<int * int>>()
    for (w, s) in found do
        let jump = seconds (s - w)
        match Seq.tryLast groups with
        | Some g when abs (seconds (snd g[0] - fst g[0]) - jump) <= sameJumpS -> g.Add((w, s))
        | _ -> groups.Add(ResizeArray [ (w, s) ])
    // Un tramo vale si tiene varias ventanas seguidas; una suelta es ruido (un solo, un silencio)
    let solid = groups |> Seq.filter (fun g -> g.Count >= 2) |> Seq.toList
    if solid.IsEmpty then
        failwith "No reconocí la canción en el video del celular. Revisa que la salida de la interfaz llegue al micrófono del celular."
    let merged = ResizeArray<int * float>()   // (cuadro del video donde empieza, desfase en s)
    for g in solid do
        let jump = g |> Seq.averageBy (fun (w, s) -> seconds (s - w))
        match Seq.tryLast merged with
        | Some(_, last) when abs (last - jump) <= sameJumpS -> ()
        | _ -> merged.Add((fst g[0], jump))
    let total = seconds phone.Length + float fluxSize / float rate
    [ for i in 0 .. merged.Count - 1 do
          let start = if i = 0 then 0.0 else seconds (fst merged[i])
          let stop = if i + 1 < merged.Count then seconds (fst merged[i + 1]) else total
          let jump = snd merged[i]
          if stop > start then yield { Phone = start; Song = start + jump; Length = stop - start } ]

type private Size = { W: int; H: int; Duration: float }

/// Tamaño como se ve (girado si el celular lo grabó de lado) y duración
let private probe (path: string) =
    use proc =
        startTool "ffprobe" [ "-v"; "error"; "-select_streams"; "v:0"; "-show_entries"; "stream=width,height:stream_side_data=rotation:format=duration"; "-of"; "json"; path ]
    let json = proc.StandardOutput.ReadToEnd()
    proc.WaitForExit()
    use doc = Text.Json.JsonDocument.Parse json
    let stream = doc.RootElement.GetProperty("streams")[0]
    let w, h = stream.GetProperty("width").GetInt32(), stream.GetProperty("height").GetInt32()
    let rotation =
        match stream.TryGetProperty "side_data_list" with
        | true, list -> list.EnumerateArray() |> Seq.tryPick (fun d -> match d.TryGetProperty "rotation" with | true, r -> Some(r.GetDouble()) | _ -> None)
        | _ -> None
        |> Option.defaultValue 0.0
    let sideways = abs (int rotation) % 180 = 90
    let duration =
        match doc.RootElement.TryGetProperty "format" with
        | true, f ->
            match f.TryGetProperty "duration" with
            | true, d ->
                match Double.TryParse(d.GetString(), Globalization.NumberStyles.Float, Globalization.CultureInfo.InvariantCulture) with
                | true, v -> v
                | _ -> 0.0   // un WebM grabado en el navegador no dice cuánto dura
            | _ -> 0.0
        | _ -> 0.0
    if sideways then { W = h; H = w; Duration = duration } else { W = w; H = h; Duration = duration }

let private even (v: float) = int (Math.Floor(v / 2.0)) * 2

type Job =
    { mutable State: string          // "aligning", "mixing", "done", "error"
      mutable Progress: float
      mutable OffsetS: float
      mutable File: string
      mutable Error: string
      mutable Clipped: float         // qué parte del sonido del celular llegó saturada (0 a 1)
      Audio: string }                // "pc": el de la capa (canción + instrumento); "phone": el del celular

/// Qué fracción de las muestras del celular está pegada al máximo: si la salida de la interfaz entra
/// muy fuerte al micrófono del celular, el sonido se rompe ya en el celular y aquí no se puede arreglar
/// Lo que mide volumedetect de ffmpeg: n_samples, max_volume, mean_volume (dB), histogram_0db…
let private volumeStats (path: string) =
    use proc = startTool "ffmpeg" [ "-hide_banner"; "-nostdin"; "-i"; path; "-vn"; "-af"; "volumedetect"; "-f"; "null"; "-" ]
    let log = proc.StandardError.ReadToEnd()
    proc.WaitForExit()
    fun (key: string) ->
        // ffmpeg puede informar dos veces (la primera en cero): vale la última
        let found = Regex.Matches(log, key + @":\s*(-?[0-9.]+)")
        if found.Count > 0 then Some(Double.Parse(found[found.Count - 1].Groups[1].Value, Globalization.CultureInfo.InvariantCulture)) else None

let private clippedShare (path: string) =
    let stat = volumeStats path
    let number key = stat key |> Option.defaultValue 0.0
    let samples = number "n_samples"
    if samples > 0.0 && number "max_volume" >= -0.1 then number "histogram_0db" / samples else 0.0

type Check =
    { HasAudio: bool        // el video trae pista de sonido
      PeakDb: float         // el pico del sonido, en dB (−91 = silencio digital)
      MeanDb: float
      Clipped: float        // fracción de muestras pegadas al máximo
      Frame: string }       // un cuadro del video, en JPEG como data URL ("" si no se pudo)

/// Revisa una toma de prueba: si se oye algo y cómo se ve. Luego la borra.
let check (name: string) =
    let path = pathOf name
    try
        let stat = volumeStats path
        let samples = stat "n_samples" |> Option.defaultValue 0.0
        let peak = stat "max_volume" |> Option.defaultValue -91.0
        let framePath = Path.ChangeExtension(path, ".jpg")
        // A mitad de la toma: al principio algunas cámaras entregan cuadros oscuros mientras ajustan la luz
        use proc = startTool "ffmpeg" [ "-hide_banner"; "-nostdin"; "-y"; "-ss"; "1.5"; "-i"; path; "-frames:v"; "1"; "-vf"; "scale=640:-2"; "-q:v"; "4"; framePath ]
        proc.StandardError.ReadToEnd() |> ignore
        proc.WaitForExit()
        let frame =
            if File.Exists framePath then
                let bytes = File.ReadAllBytes framePath
                File.Delete framePath
                "data:image/jpeg;base64," + Convert.ToBase64String bytes
            else ""
        { HasAudio = samples > 0.0
          PeakDb = peak
          MeanDb = stat "mean_volume" |> Option.defaultValue -91.0
          Clipped = (if samples > 0.0 && peak >= -0.1 then (stat "histogram_0db" |> Option.defaultValue 0.0) / samples else 0.0)
          Frame = frame }
    finally
        try File.Delete path with _ -> ()

let private jobs = ConcurrentDictionary<string, Job>()

let job (id: string) =
    match jobs.TryGetValue id with
    | true, j -> Some j
    | _ -> None

let private uniqueOutput (name: string) =
    let folder = Path.Combine(Environment.GetFolderPath Environment.SpecialFolder.UserProfile, "Downloads")
    Directory.CreateDirectory folder |> ignore
    let clean = Regex.Replace(name, "[<>:\"/\\\\|?*]", "").Trim()
    let clean = if clean = "" then "Video" else clean
    Seq.initInfinite (fun i -> if i = 0 then $"{clean}.mp4" else $"{clean} ({i + 1}).mp4")
    |> Seq.map (fun n -> Path.Combine(folder, n))
    |> Seq.find (File.Exists >> not)

/// La capa (WebM con transparencia) va encima del video del celular, que se ve completo.
/// Si los formatos no coinciden (celular vertical y capa horizontal), la capa cabe entera y va abajo.
/// El sonido es el del celular o, con pcAudio, el que grabó el PC con la capa: corre con ella y dura lo que el video.
let private targetPeakDb = -1.0       // el sonido del PC se sube hasta aquí, sin pasarse
let private maxBoostDb = 24.0

/// Cuánto subir el sonido del PC para que su pico quede en targetPeakDb (nunca se baja)
let private boostDb (path: string) =
    match volumeStats path "max_volume" with
    | Some peak when peak > -90.0 -> max 0.0 (min maxBoostDb (targetPeakDb - peak))
    | _ -> 0.0

let private compose (layerPath: string) (phonePath: string) (offset: float) (pcAudio: bool) (target: string) (j: Job) =
    let phone, layer = probe phonePath, probe layerPath
    let aspect = float layer.W / float layer.H
    let w, h = even (float phone.W), even (float phone.H)
    let lw, lh =
        if float w / float h > aspect then even (float h * aspect), h
        else w, even (float w / aspect)
    let inv = Globalization.CultureInfo.InvariantCulture
    let seek = if offset < 0.0 then [ "-ss"; (-offset).ToString("0.000", inv) ] else []
    let delay = offset.ToString("0.000", inv)
    let shift = if offset > 0.0 then $"setpts=PTS+{delay}/TB," else ""
    let filter =
        $"[0:v]scale={w}:{h},setsar=1[base];" +
        $"[1:v]format=yuva420p,{shift}scale={lw}:{lh}:flags=lanczos[layer];" +
        "[base][layer]overlay=(W-w)/2:H-h:eof_action=pass:format=auto,format=yuv420p[v]"
    let delayMs = int (Math.Round(offset * 1000.0))
    let length = phone.Duration.ToString("0.000", inv)
    let filter, audioMap =
        if pcAudio then
            let wait = if delayMs > 0 then $"adelay={delayMs}:all=1," else ""
            let gain = (boostDb layerPath).ToString("0.00", inv)
            filter + $";[1:a]volume={gain}dB,{wait}apad,atrim=0:{length},asetpts=N/SR/TB[a]", "[a]"
        else filter, "0:a?"
    let args =
        [ "-hide_banner"; "-nostdin"; "-loglevel"; "error"; "-y"; "-i"; phonePath ]
        @ seek @ [ "-c:v"; "libvpx-vp9"; "-i"; layerPath
                   "-filter_complex"; filter; "-map"; "[v]"; "-map"; audioMap
                   "-c:v"; "libx264"; "-preset"; "fast"; "-crf"; "18"; "-g"; "60"
                   "-c:a"; "aac"; "-b:a"; "320k"; "-movflags"; "+faststart"
                   "-progress"; "pipe:1"; "-nostats"; target ]
    use proc = startTool "ffmpeg" args
    let errors = proc.StandardError.ReadToEndAsync()
    let mutable line = proc.StandardOutput.ReadLine()
    while not (isNull line) do
        if line.StartsWith "out_time_us=" && phone.Duration > 0.0 then
            match Int64.TryParse(line.Substring 12) with
            | true, us -> j.Progress <- min 0.99 (float us / 1e6 / phone.Duration)
            | _ -> ()
        line <- proc.StandardOutput.ReadLine()
    proc.WaitForExit()
    if proc.ExitCode <> 0 then
        (try File.Delete target with _ -> ())
        failwithf "ffmpeg no pudo mezclar los videos: %s" (errors.Result.Trim())

/// Empieza a mezclar en segundo plano; se consulta con `job`
let start (layerName: string) (phoneName: string) (name: string) (audio: string) =
    let layerPath, phonePath = pathOf layerName, pathOf phoneName
    let pcAudio = audio = "pc"
    let id = Guid.NewGuid().ToString("N")
    let j = { State = "aligning"; Progress = 0.0; OffsetS = 0.0; File = ""; Error = ""; Clipped = 0.0; Audio = (if pcAudio then "pc" else "phone") }
    jobs[id] <- j
    Task.Run(fun () ->
        try
            if not pcAudio then j.Clipped <- (try clippedShare phonePath with _ -> 0.0)
            j.OffsetS <- align layerPath phonePath
            j.State <- "mixing"
            let target = uniqueOutput name
            compose layerPath phonePath j.OffsetS pcAudio target j
            j.File <- target
            j.Progress <- 1.0
            j.State <- "done"
            // El video del celular era una copia: el original sigue en el celular
            (try File.Delete phonePath with _ -> ())
        with e ->
            j.Error <- e.Message
            j.State <- "error")
    |> ignore
    id

/// Abre el Explorador con el video ya marcado
let reveal (id: string) =
    match job id with
    | Some j when j.State = "done" && File.Exists j.File ->
        Process.Start(ProcessStartInfo("explorer.exe", $"/select,\"{j.File}\"", UseShellExecute = true)) |> ignore
        true
    | _ -> false
