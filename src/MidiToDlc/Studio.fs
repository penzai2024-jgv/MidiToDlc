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
      /// Las pistas de audio que suenan
      Audio: string list
      /// Las pistas son de la canción entera y hay que saltar hasta el inicio; el audio de las notas ya empieza ahí
      SeekAudio: bool
      FromS: float
      LengthS: float
      FileName: string
      Fade: bool }

let private jobs = ConcurrentDictionary<string, Job>()
let private finished = ConcurrentDictionary<string, string>()

let private inv (x: float) = x.ToString("0.###", CultureInfo.InvariantCulture)

/// Qué se oye: "original" (el audio de la canción) o "backing" (las pistas separadas sin la del instrumento)
let private audioFor (song: Library.Song) (choice: string) (without: string) =
    match choice with
    | "original" ->
        match Library.assetPath song "audio" with
        | Some path when File.Exists path -> [ path ]
        | _ -> failwith "Esta canción no tiene audio guardado. Agrégale el audio y vuelve a intentar."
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
        stems |> Array.filter (isOut >> not) |> Array.toList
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

let start (song: Library.Song) (audio: string) (without: string) (fromS: float) (lengthS: float) (fileName: string) (fade: bool) =
    if Double.IsNaN fromS || fromS < 0.0 then failwith "El inicio no es válido."
    if Double.IsNaN lengthS || lengthS <= 0.0 || lengthS > maxLengthS then failwith "La duración no es válida."
    let tracks = audioFor song audio without
    let id = Guid.NewGuid().ToString("N")
    let dir = Path.Combine(workRoot, id)
    Directory.CreateDirectory dir |> ignore
    let fromMidi = audio = "midi"
    let job =
        { Id = id; Dir = dir; Video = Path.Combine(dir, "video.h264")
          Audio = if fromMidi then [ Path.Combine(dir, "notes.wav") ] else tracks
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

let private audioFilter (job: Job) =
    let inputs = job.Audio |> List.mapi (fun i _ -> $"[%d{i + 1}:a]") |> String.concat ""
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
let listen (song: Library.Song) (audio: string) (without: string) (fromS: float) (lengthS: float) : Task<byte[]> =
    task {
        if Double.IsNaN fromS || fromS < 0.0 then failwith "El inicio no es válido."
        if Double.IsNaN lengthS || lengthS <= 0.0 || lengthS > maxListenS then failwith "La duración no es válida."
        let tracks = audioFor song audio without
        if tracks.IsEmpty then failwith "Ese audio lo toca el navegador."
        Directory.CreateDirectory workRoot |> ignore
        let target = Path.Combine(workRoot, Guid.NewGuid().ToString("N") + ".wav")
        try
            let inputs = tracks |> List.collect (fun path -> [ "-ss"; inv fromS; "-t"; inv lengthS; "-i"; path ])
            let mix =
                if tracks.Length > 1 then
                    let names = tracks |> List.mapi (fun i _ -> $"[%d{i}:a]") |> String.concat ""
                    [ "-filter_complex"; $"%s{names}amix=inputs=%d{tracks.Length}:normalize=0[a]"; "-map"; "[a]" ]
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
