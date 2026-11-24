/// Acceso desde el celular por Wi-Fi: HTTPS con un certificado propio (el micrófono del navegador
/// solo funciona en páginas seguras) y un PIN para que nadie más de la red pueda entrar.
module MidiToDlc.Lan

open System
open System.IO
open System.Net
open System.Net.NetworkInformation
open System.Net.Sockets
open System.Security.Cryptography
open System.Security.Cryptography.X509Certificates
open System.Text.Json
open System.Threading.Tasks
open Microsoft.AspNetCore.Http

let private folder =
    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MidiToDlc")

let private certPath = Path.Combine(folder, "lan-cert.pfx")
let private certHostsPath = Path.Combine(folder, "lan-cert-hosts.txt")
let private keysPath = Path.Combine(folder, "lan-keys.json")

let CookieName = "mtd_lan"
let private MaxFailedLogins = 5
let private LockoutSeconds = 60.0

/// Direcciones IPv4 de las tarjetas de red conectadas que tienen puerta de enlace (Wi-Fi o cable).
let addresses () =
    NetworkInterface.GetAllNetworkInterfaces()
    |> Array.filter (fun n ->
        n.OperationalStatus = OperationalStatus.Up
        && n.NetworkInterfaceType <> NetworkInterfaceType.Loopback
        && n.GetIPProperties().GatewayAddresses |> Seq.exists (fun g -> g.Address.AddressFamily = AddressFamily.InterNetwork))
    |> Array.collect (fun n ->
        n.GetIPProperties().UnicastAddresses
        |> Seq.filter (fun a -> a.Address.AddressFamily = AddressFamily.InterNetwork)
        |> Seq.map (fun a -> string a.Address)
        |> Array.ofSeq)
    |> Array.distinct

let private newCertificate (hosts: string[]) =
    use key = RSA.Create 2048
    let req = CertificateRequest("CN=MidiToDlc (red local)", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
    let san = SubjectAlternativeNameBuilder()
    san.AddDnsName "localhost"
    san.AddDnsName Environment.MachineName
    for h in hosts do san.AddIpAddress(IPAddress.Parse h)
    req.CertificateExtensions.Add(san.Build())
    req.CertificateExtensions.Add(X509BasicConstraintsExtension(false, false, 0, false))
    let usages = OidCollection()
    usages.Add(Oid "1.3.6.1.5.5.7.3.1") |> ignore // autenticación de servidor
    req.CertificateExtensions.Add(X509EnhancedKeyUsageExtension(usages, false))
    use cert = req.CreateSelfSigned(DateTimeOffset.Now.AddDays -1.0, DateTimeOffset.Now.AddYears 2)
    cert.Export(X509ContentType.Pfx)

/// El certificado se guarda y se vuelve a crear solo si cambiaron las direcciones del PC o está por vencer.
let certificate (hosts: string[]) =
    Directory.CreateDirectory folder |> ignore
    let wanted = hosts |> Array.sort |> String.concat ","
    let stored = if File.Exists certHostsPath then File.ReadAllText certHostsPath else ""
    let load () = X509CertificateLoader.LoadPkcs12FromFile(certPath, null)
    let fresh =
        if File.Exists certPath && stored = wanted then
            let c = load ()
            if c.NotAfter > DateTime.Now.AddDays 7.0 then Some c
            else
                c.Dispose()
                None
        else None
    match fresh with
    | Some c -> c
    | None ->
        File.WriteAllBytes(certPath, newCertificate hosts)
        File.WriteAllText(certHostsPath, wanted)
        load ()

[<CLIMutable>]
type Keys = { Pin: string; Token: string }

/// PIN de 6 cifras y la clave de la cookie; se guardan para que el celular no tenga que volver a entrar.
let keys =
    lazy (
        let parsed =
            try
                if File.Exists keysPath then
                    let k = JsonSerializer.Deserialize<Keys>(File.ReadAllText keysPath)
                    if isNull (box k) || String.IsNullOrEmpty k.Pin || String.IsNullOrEmpty k.Token then None else Some k
                else None
            with _ -> None
        match parsed with
        | Some k -> k
        | None ->
            let k = { Pin = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6")
                      Token = Convert.ToHexString(RandomNumberGenerator.GetBytes 32) }
            Directory.CreateDirectory folder |> ignore
            File.WriteAllText(keysPath, JsonSerializer.Serialize k)
            k)

let isLocal (ctx: HttpContext) =
    match ctx.Connection.RemoteIpAddress with
    | null -> true
    | ip -> IPAddress.IsLoopback ip

let private sameText (a: string) (b: string) =
    CryptographicOperations.FixedTimeEquals(Text.Encoding.UTF8.GetBytes a, Text.Encoding.UTF8.GetBytes b)

let private hasCookie (ctx: HttpContext) =
    match ctx.Request.Cookies.TryGetValue CookieName with
    | true, v -> sameText v keys.Value.Token
    | _ -> false

let private failed = Collections.Concurrent.ConcurrentDictionary<string, int * DateTime>()

/// POST /lan/login con el campo "pin": si es correcto deja la cookie por un año.
let login (ctx: HttpContext) : Task<IResult> =
    task {
        let who = string ctx.Connection.RemoteIpAddress
        match failed.TryGetValue who with
        | true, (n, since) when n >= MaxFailedLogins && (DateTime.Now - since).TotalSeconds < LockoutSeconds ->
            return Results.Json({| error = "Demasiados intentos. Espera un minuto." |}, statusCode = 429)
        | _ ->
            let! form = ctx.Request.ReadFormAsync()
            let pin = (string form["pin"]).Trim()
            if pin.Length = 6 && sameText pin keys.Value.Pin then
                failed.TryRemove who |> ignore
                ctx.Response.Cookies.Append(
                    CookieName, keys.Value.Token,
                    CookieOptions(HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict,
                                  Expires = DateTimeOffset.Now.AddYears 1))
                return Results.Ok {| ok = true |}
            else
                failed.AddOrUpdate(who, (1, DateTime.Now), fun _ (n, _) -> (n + 1, DateTime.Now)) |> ignore
                return Results.Json({| error = "PIN incorrecto." |}, statusCode = 401)
    }

/// QR en SVG con la dirección y el PIN detrás de "#": el fragmento no viaja al servidor ni queda en registros.
let qrSvg (url: string) =
    use gen = new QRCoder.QRCodeGenerator()
    use data = gen.CreateQrCode($"%s{url}/lan.html#pin=%s{keys.Value.Pin}", QRCoder.QRCodeGenerator.ECCLevel.M)
    (new QRCoder.SvgQRCode(data)).GetGraphic(6, "#000000", "#ffffff", true)

let private openPaths =
    set [ "/lan.html"; "/lan/login"; "/favicon.ico"; "/manifest.webmanifest"; "/icon.svg" ]

/// Lo que llega desde otro equipo de la red necesita la cookie del PIN; lo del propio PC pasa directo.
let guard (ctx: HttpContext) (next: RequestDelegate) : Task =
    if isLocal ctx || hasCookie ctx || openPaths.Contains(ctx.Request.Path.Value) then
        next.Invoke ctx
    elif ctx.Request.Path.StartsWithSegments(PathString "/api") then
        ctx.Response.StatusCode <- 401
        Task.CompletedTask
    else
        ctx.Response.Redirect "/lan.html"
        Task.CompletedTask
