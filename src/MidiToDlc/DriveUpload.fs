/// Sube un paquete a Google Drive con rclone y devuelve un enlace que abre cualquiera que lo tenga.
module MidiToDlc.DriveUpload

open System
open System.ComponentModel
open System.Diagnostics
open System.IO
open System.Threading
open System.Threading.Tasks

let private remote = "MidiToDlc"
let private folder = "MidiToDlc"
let private timeLimit = TimeSpan.FromMinutes 10.0

/// winget deja aquí el programa, y una app ya abierta no ve el PATH nuevo.
let private program () =
    let installed =
        Path.Combine(Environment.GetFolderPath Environment.SpecialFolder.LocalApplicationData, "Microsoft", "WinGet", "Links", "rclone.exe")
    if File.Exists installed then installed else "rclone"

let private run (args: string list) : Task<string> =
    task {
        let info =
            ProcessStartInfo(
                program (),
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            )
        args |> List.iter info.ArgumentList.Add
        use proc = Process.Start info
        let output = proc.StandardOutput.ReadToEndAsync()
        let errors = proc.StandardError.ReadToEndAsync()
        use limit = new CancellationTokenSource(timeLimit)
        try
            do! proc.WaitForExitAsync limit.Token
        with :? OperationCanceledException ->
            proc.Kill true
            failwith "Google Drive tardó demasiado en responder."
        let! text = output
        let! problem = errors
        if proc.ExitCode <> 0 then failwith (problem.Trim())
        return text.Trim()
    }

/// La primera vez abre el navegador para iniciar sesión. Con drive.file, rclone solo ve lo que él mismo subió.
let private ensureLogin () =
    task {
        let! remotes = run [ "listremotes" ]
        if not (remotes.Contains(remote + ":")) then
            let! _ = run [ "config"; "create"; remote; "drive"; "scope=drive.file" ]
            ()
    }

/// Volver a subir el mismo nombre reemplaza el archivo y conserva el enlace.
let upload (path: string) : Task<Result<string, string>> =
    task {
        try
            do! ensureLogin ()
            let target = $"%s{remote}:%s{folder}/%s{Path.GetFileName path}"
            let! _ = run [ "copyto"; path; target ]
            let! link = run [ "link"; target ]
            return Ok link
        with
        | :? Win32Exception -> return Error "Falta rclone. Instálalo con: winget install Rclone.Rclone"
        | error -> return Error $"No se pudo subir a Drive: %s{error.Message}"
    }
