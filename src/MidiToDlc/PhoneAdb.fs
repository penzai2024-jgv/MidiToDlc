/// El celular Android por cable USB, con adb (viene con scrcpy): se abre la cámara en modo video, se toca su botón
/// para empezar y terminar, y el video que quedó en el celular se trae al PC. El celular graba con su propia app,
/// así que no hay latencia ni pérdida de calidad: lo que llega es el archivo original.
module MidiToDlc.PhoneAdb

open System
open System.Collections.Concurrent
open System.Diagnostics
open System.IO
open System.Text.RegularExpressions
open System.Threading
open System.Threading.Tasks

let private cameraFolder = "/sdcard/DCIM/Camera"
let private openWaitMs = 2500        // lo que tarda la cámara en abrir y quedar lista
let private settleMs = 700           // entre dos medidas del archivo para saber si terminó de escribirse
let private fileTimeoutS = 30.0      // cuánto se espera a que aparezca el video al detener

/// adb: junto a scrcpy (instalado con winget), en el PATH o donde winget deja los accesos directos
let private findTool (exe: string) =
    let local = Environment.GetFolderPath Environment.SpecialFolder.LocalApplicationData
    let packages = Path.Combine(local, "Microsoft", "WinGet", "Packages")
    let fromScrcpy =
        if Directory.Exists packages then
            Directory.GetDirectories(packages, "Genymobile.scrcpy*")
            |> Seq.collect (fun d -> Directory.GetFiles(d, exe, SearchOption.AllDirectories))
            |> Seq.sortDescending
            |> List.ofSeq
        else []
    let path = Environment.GetEnvironmentVariable "PATH" |> Option.ofObj |> Option.defaultValue ""
    fromScrcpy
    @ [ for d in path.Split(';', StringSplitOptions.RemoveEmptyEntries) -> Path.Combine(d.Trim('"'), exe) ]
    @ [ Path.Combine(local, "Microsoft", "WinGet", "Links", exe) ]
    |> List.tryFind File.Exists

let private adbPath () =
    findTool "adb.exe" |> Option.defaultWith (fun () -> failwith "Falta adb. Instala scrcpy con: winget install Genymobile.scrcpy")

/// Corre adb y devuelve lo que escribió
let private adb (args: string list) =
    let info = ProcessStartInfo(adbPath (), CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true)
    for a in args do info.ArgumentList.Add a
    use proc = Process.Start info
    let errors = proc.StandardError.ReadToEndAsync()
    let output = proc.StandardOutput.ReadToEnd()
    proc.WaitForExit()
    if proc.ExitCode <> 0 then failwithf "adb: %s" (errors.Result.Trim())
    output

let private shell (command: string) = adb [ "shell"; command ]

/// Corre adb dándole un archivo por la entrada estándar (exec-in: sin conversiones, el binario llega tal cual)
let private adbWithFile (args: string list) (localPath: string) =
    let info = ProcessStartInfo(adbPath (), CreateNoWindow = true, UseShellExecute = false, RedirectStandardInput = true,
                                RedirectStandardOutput = true, RedirectStandardError = true)
    for a in args do info.ArgumentList.Add a
    use proc = Process.Start info
    let errors = proc.StandardError.ReadToEndAsync()
    let output = proc.StandardOutput.ReadToEndAsync()
    do
        use file = File.OpenRead localPath
        file.CopyTo proc.StandardInput.BaseStream
        proc.StandardInput.Close()
    proc.WaitForExit()
    let said = (output.Result + " " + errors.Result).Trim()
    // content write avisa los errores por escrito aunque termine con código 0
    if proc.ExitCode <> 0 || said.Contains "Exception" || said.Contains "Error" then failwithf "adb: %s" said

type Device = { Serial: string; Model: string }

/// El celular conectado, o por qué no se puede usar
let device () =
    let lines =
        (adb [ "devices"; "-l" ]).Split('\n')
        |> Array.map (fun l -> l.Trim())
        |> Array.filter (fun l -> l <> "" && not (l.StartsWith "List of devices"))
    let ready = lines |> Array.tryFind (fun l -> Regex.IsMatch(l, @"^\S+\s+device\b"))
    match ready with
    | Some line ->
        let model = Regex.Match(line, @"model:(\S+)")
        Ok { Serial = line.Split(' ').[0]; Model = (if model.Success then model.Groups[1].Value.Replace('_', ' ') else "Android") }
    | None when lines |> Array.exists (fun l -> l.Contains "unauthorized") ->
        Error "El celular pide permiso: desbloquéalo y acepta «Permitir depuración USB»."
    | None ->
        Error "No veo el celular. Conéctalo por USB con la depuración USB activa (la misma que usa scrcpy)."

/// Entrega un paquete de canción a la app de práctica (por su InboxProvider, que solo acepta lo que llega por adb)
/// y la abre para que lo importe. No se usa Android/data: Android a veces le niega a la propia app el acceso a esa carpeta.
let sendToApp (appId: string) (localPath: string) =
    match device () with
    | Error why -> Error why
    | Ok d ->
        try
            if not ((shell $"pm path %s{appId}").Contains "package:") then
                Error "Falta la app MidiToDlc Práctica en el celular: instálala con el script build.ps1 de la carpeta android (opción -Install)."
            else
                let name = $"""cancion-%s{DateTime.Now.ToString "yyyyMMddHHmmss"}.mtd"""
                adbWithFile [ "exec-in"; "content"; "write"; "--uri"; $"content://%s{appId}.inbox/%s{name}" ] localPath |> ignore
                adb [ "shell"; $"am start -n %s{appId}/.MainActivity" ] |> ignore
                Ok d.Model
        with e -> Error e.Message

let private dcim = "/sdcard/DCIM"

type PhoneVideoFile = { Path: string; Name: string; Folder: string; Size: int64; Date: string }

/// Los videos de todas las carpetas de DCIM (Camera, o como se haya renombrado), del más nuevo al más viejo
let videos () =
    (shell $"ls -lt {dcim}/*/*.mp4 2>/dev/null").Split('\n')
    |> Array.choose (fun l ->
        let m = Regex.Match(l.TrimEnd(), @"\s(\d+)\s+(\d{4}-\d\d-\d\d \d\d:\d\d)\s+(/.+\.mp4)$", RegexOptions.IgnoreCase)
        if m.Success then
            let path = m.Groups[3].Value
            Some { Path = path; Name = Path.GetFileName path; Folder = Path.GetFileName(Path.GetDirectoryName path); Size = int64 m.Groups[1].Value; Date = m.Groups[2].Value }
        else None)

/// El video más nuevo, con su ruta completa
let private newestVideo () =
    videos () |> Array.tryHead |> Option.map (fun v -> v.Path) |> Option.defaultValue ""

let private sizeOf (path: string) =
    match Int64.TryParse((shell $"stat -c %%s '{path}' 2>/dev/null").Trim()) with
    | true, n -> n
    | _ -> -1L

type private Control = { Text: string; Id: string; X: int; Y: int }

/// Lo que muestra la pantalla: cada control con su texto, su id y su centro
let private screen () =
    shell "uiautomator dump /sdcard/mididlc-ui.xml >/dev/null 2>&1" |> ignore
    let xml = shell "cat /sdcard/mididlc-ui.xml; rm -f /sdcard/mididlc-ui.xml"
    let attr (node: string) (name: string) =
        let m = Regex.Match(node, name + "=\"([^\"]*)\"")
        if m.Success then m.Groups[1].Value else ""
    Regex.Matches(xml, "<node [^>]*>")
    |> Seq.choose (fun m ->
        let b = Regex.Match(attr m.Value "bounds", @"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
        if b.Success then
            let v (i: int) = int b.Groups[i].Value
            Some { Text = attr m.Value "text"; Id = attr m.Value "resource-id"; X = (v 1 + v 3) / 2; Y = (v 2 + v 4) / 2 }
        else None)
    |> List.ofSeq

let private shutterOf (controls: Control list) =
    controls |> List.tryFind (fun c -> Regex.IsMatch(c.Id, "shutter|record", RegexOptions.IgnoreCase))

let private videoTabOf (controls: Control list) =
    controls |> List.tryFind (fun c -> Regex.IsMatch(c.Text, "^v[ií]deo$", RegexOptions.IgnoreCase))

/// La pestaña del modo elegido queda centrada sobre el botón de grabar
let private inVideoMode (controls: Control list) =
    match shutterOf controls, videoTabOf controls with
    | Some shutter, Some tab -> abs (tab.X - shutter.X) < 60
    | Some _, None -> true      // sin pestañas a la vista: la cámara abrió directo para video
    | _ -> false

type private Session =
    { mutable Shutter: (int * int) option
      mutable Before: string           // el video más nuevo antes de esta toma
      mutable Model: string }

let private session = { Shutter = None; Before = ""; Model = "" }

/// Abre la cámara en modo video y deja ubicado su botón
let prepare () =
    match device () with
    | Error why -> Error why
    | Ok d ->
        try
            shell "am force-stop com.android.camera" |> ignore
            shell "input keyevent KEYCODE_WAKEUP" |> ignore
            // Si la carpeta de la cámara se renombró o se borró, la cámara puede no guardar: se vuelve a crear
            shell $"mkdir -p {cameraFolder}" |> ignore
            // El aviso «Utilizar USB para…» queda encima de todo: se cierra antes de abrir la cámara
            if (shell "dumpsys window | grep mCurrentFocus").Contains "UsbDetails" then
                shell "input keyevent KEYCODE_BACK" |> ignore
            // NEW_TASK + CLEAR_TASK: si se abrió la galería desde la cámara, se quedaría encima tapándola
            shell "am start -f 0x10008000 -a android.media.action.VIDEO_CAMERA" |> ignore
            Thread.Sleep openWaitMs
            // La cámara abre en el último modo usado: si no es Video, se toca esa pestaña
            let mutable controls = screen ()
            if not (inVideoMode controls) then
                match videoTabOf controls with
                | Some tab ->
                    shell $"input tap {tab.X} {tab.Y}" |> ignore
                    Thread.Sleep 1200
                    controls <- screen ()
                | None -> ()
            match shutterOf controls with
            | None -> Error "Abrí la cámara pero no encontré su botón de grabar. Desbloquea el celular y vuelve a conectar."
            | Some _ when not (inVideoMode controls) -> Error "No pude poner la cámara en modo Video. Ponla tú en Video y vuelve a conectar."
            | Some shutter ->
                session.Shutter <- Some(shutter.X, shutter.Y)
                session.Before <- newestVideo ()
                session.Model <- d.Model
                Ok d.Model
        with e -> Error e.Message

let private tap () =
    match session.Shutter with
    | Some(x, y) -> shell $"input tap {x} {y}" |> ignore
    | None -> failwith "Primero conecta el celular."

/// Qué ventana tiene el celular al frente
let private focus () =
    (shell "dumpsys window | grep mCurrentFocus").Trim()

let private cameraInFront () = (focus ()).Contains "com.android.camera"

/// Al conectar el cable, Android suele abrir encima «Utilizar USB para…»: se cierra con Atrás.
/// Si aun así la cámara no está al frente, se vuelve a abrir en modo video.
let private bringCamera () =
    if not (cameraInFront ()) then
        shell "input keyevent KEYCODE_BACK" |> ignore
        Thread.Sleep 600
        if not (cameraInFront ()) then
            match prepare () with
            | Ok _ -> ()
            | Error why -> failwith why

/// Empieza a grabar en el celular
let start () =
    bringCamera ()
    tap ()

type Fetch =
    { mutable State: string     // "waiting", "pulling", "done", "error"
      mutable Video: string     // nombre en la carpeta de trabajo de PhoneVideo
      mutable Error: string }

let private fetches = ConcurrentDictionary<string, Fetch>()

let fetch (id: string) =
    match fetches.TryGetValue id with
    | true, f -> Some f
    | _ -> None

let private pull (f: Fetch) (phonePath: string) =
    f.State <- "pulling"
    let local, path = PhoneVideo.newFile (Path.GetExtension phonePath)
    adb [ "pull"; phonePath; path ] |> ignore
    f.Video <- local
    session.Before <- phonePath
    f.State <- "done"

let private startPull (phonePath: string) =
    let id = Guid.NewGuid().ToString("N")
    let f = { State = "pulling"; Video = ""; Error = "" }
    fetches[id] <- f
    Task.Run(fun () ->
        try pull f phonePath
        with e ->
            f.Error <- e.Message
            f.State <- "error")
    |> ignore
    id

/// Trae un video elegido de la lista (solo de DCIM y solo .mp4)
let pullVideo (phonePath: string) =
    if isNull phonePath || not (phonePath.StartsWith(dcim + "/")) || not (phonePath.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase)) || phonePath.Contains "'" || phonePath.Contains ".." then
        Error "Ese video no está en la cámara del celular."
    else
        match device () with
        | Error why -> Error why
        | Ok _ -> Ok(startPull phonePath)

/// Espera el video que el celular guarda al detener, hasta que el archivo deja de crecer
let private awaitNewVideo () =
    let until = DateTime.UtcNow.AddSeconds fileTimeoutS
    let mutable name = ""
    while name = "" && DateTime.UtcNow < until do
        Thread.Sleep settleMs
        let newest = newestVideo ()
        if newest <> "" && newest <> session.Before then name <- newest
    if name = "" then failwith "El celular no guardó ningún video nuevo. ¿Estaba la cámara en modo Video?"
    let mutable last = -2L
    let mutable size = sizeOf name
    while size <> last do
        last <- size
        Thread.Sleep settleMs
        size <- sizeOf name
    name

/// Termina la toma y trae el video en cuanto el celular acaba de guardarlo
let stop () =
    tap ()
    let id = Guid.NewGuid().ToString("N")
    let f = { State = "waiting"; Video = ""; Error = "" }
    fetches[id] <- f
    Task.Run(fun () ->
        try
            pull f (awaitNewVideo ())
        with e ->
            f.Error <- e.Message
            f.State <- "error")
    |> ignore
    id

let private testClipMs = 3000       // lo que dura la toma de prueba: un poco más que lo que tarda la cámara en arrancar

/// Graba una toma corta de prueba, la trae al PC y la borra del celular para no llenar su galería.
/// Devuelve su nombre en la carpeta de trabajo de PhoneVideo.
let testClip () =
    if session.Shutter.IsNone then
        match prepare () with
        | Error why -> failwith why
        | Ok _ -> ()
    bringCamera ()
    session.Before <- newestVideo ()
    tap ()
    Thread.Sleep testClipMs
    tap ()
    let phonePath = awaitNewVideo ()
    let local, path = PhoneVideo.newFile (Path.GetExtension phonePath)
    adb [ "pull"; phonePath; path ] |> ignore
    // Se borra de la galería (MediaStore) y del disco; solo esta toma, que se acaba de confirmar como nueva
    shell $"content delete --uri content://media/external/video/media --where \"_data='{phonePath}'\"; rm -f '{phonePath}'" |> ignore
    session.Before <- newestVideo ()
    local

/// Trae el video más nuevo de la cámara aunque no se haya grabado desde aquí: para la toma hecha a mano en el celular
let pullNewest () =
    match device () with
    | Error why -> Error why
    | Ok _ ->
        match newestVideo () with
        | "" -> Error "El celular no tiene videos en su cámara."
        | path -> Ok {| id = startPull path; name = Path.GetFileName path |}

let private turns = set [ "0"; "90"; "180"; "270" ]

/// Abre scrcpy para ver la pantalla del celular en el PC, girada como está el celular de verdad
/// (acostado, la vista sale de lado si no se gira). Si ya estaba abierto, se cierra y se abre con el giro nuevo.
let mirror (orientation: string) =
    let turn = if turns.Contains orientation then orientation else "0"
    match findTool "scrcpy.exe" with
    | Some exe ->
        for running in Process.GetProcessesByName "scrcpy" do
            try running.Kill(); running.WaitForExit 2000 |> ignore with _ -> ()
        let info = ProcessStartInfo(exe, WorkingDirectory = Path.GetDirectoryName exe, UseShellExecute = false, CreateNoWindow = true)
        for a in [ "--no-audio"; "--stay-awake"; "--window-title=Celular"; $"--orientation={turn}" ] do info.ArgumentList.Add a
        Process.Start info |> ignore
        Ok()
    | None -> Error "No encontré scrcpy. Instálalo con: winget install Genymobile.scrcpy"
