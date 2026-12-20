package com.miditodlc.practica;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.net.URL;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * MidiToDlc Práctica: la página de «Aprende la canción» dentro de un WebView, sin el PC.
 * La página se sirve desde los assets en https://appassets.androidplatform.net (origen seguro: así el
 * micrófono y la interfaz USB funcionan) y las lecturas de /api/... salen de los paquetes .mtd guardados
 * en files/songs/(id)/. Lo que la página escribe (POST) lo resuelve offline.js dentro de la página.
 */
public class MainActivity extends Activity {
    private static final String TAG = "MidiToDlc";
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final int REQUEST_MEDIA = 1;
    private static final int REQUEST_IMPORT = 2;
    private static final Pattern SAFE_ID = Pattern.compile("[A-Za-z0-9_-]{1,80}");
    private static final Pattern SONG_PATH = Pattern.compile("^/api/songs/([^/]+)/(midi|stems)/(\\d{1,3})$");
    private static final Pattern SONG_FILE = Pattern.compile("^/api/songs/([^/]+)/files/(audio|art)$");
    private static final Pattern SONG_JSON = Pattern.compile("^/api/songs/([^/]+)/(lyrics|preview|tracks)$");
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    // Admin: la app abre la página del PC por Wi-Fi (HTTPS con el certificado propio del PC)
    private static final Pattern PC_ADDRESS = Pattern.compile("^[A-Za-z0-9.-]{1,64}(:\\d{1,5})?$");
    private static final Pattern PIN = Pattern.compile("^\\d{6}$");
    private static final String PC_PORT = "5179";
    private static final String PREFS = "pc", KEY_ADDRESS = "address", KEY_CERT = "cert";
    // Los videos del Estudio que hizo el PC se guardan en Películas/MidiToDlc (salen en la galería)
    private static final String VIDEO_FOLDER = "MidiToDlc";
    private static final Pattern UNSAFE_NAME = Pattern.compile("[\\\\/:*?\"<>|\\p{Cntrl}]+");
    private static final int TIMEOUT_MS = 20000;
    // Beta: los fallos y las ideas llegan por correo a quien hace la app (destinatario fijo, la página no lo elige)
    private static final String FEEDBACK_EMAIL = "penzai2024@gmail.com";
    // Un paquete .mtd normal pesa pocas decenas de MB: más que esto se rechaza para no llenar el celular
    private static final long MAX_PACKAGE_BYTES = 600L * 1024 * 1024;
    private static final int MAX_PACKAGE_FILES = 500;

    private WebView web;
    private File songsDir;
    private File inboxDir;
    private PermissionRequest pendingPermission;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean pairing;   // se acaba de escribir el PIN: el certificado que presente el PC queda como el suyo
    private TextToSpeech voice;          // la profe de Guitarra acústica: el WebView no trae voz propia
    private volatile boolean voiceReady;
    private static MainActivity current;   // la pantalla abierta, para avisarle que llegó un paquete

    /** Llegó un paquete por adb: si la app está abierta, aparece en la lista sin tener que volver a entrar */
    static void inboxChanged() {
        MainActivity a = current;
        if (a != null && a.web != null && a.unpackInbox() > 0)
            a.web.evaluateJavascript("window.Offline && window.Offline.songsChanged()", null);
    }

    @Override
    protected void onDestroy() {
        if (current == this) current = null;
        if (voice != null) voice.shutdown();
        super.onDestroy();
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // Memoria interna: Android/data a veces le niega el acceso a la propia app (ver InboxProvider)
        songsDir = new File(getFilesDir(), "songs");
        songsDir.mkdirs();
        inboxDir = InboxProvider.inbox(this);
        current = this;
        unpackInbox();

        startVoice();
        // Solo la versión de prueba (build.ps1 -Debug) se deja inspeccionar desde el PC
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        setContentView(web);
        hideSystemBars();
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "AndroidApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri url = req.getUrl();
                if (isPc(url)) return null;   // la página del PC la carga el WebView tal cual
                if (!HOST.equals(url.getHost())) return notFound(); // sin internet: nada sale del celular
                String path = url.getPath() == null ? "/" : url.getPath();
                try {
                    if (path.startsWith("/api/")) return api(path, req);
                    return asset(path);
                } catch (Exception e) {
                    return notFound();
                }
            }

            /** El PC usa un certificado hecho por él mismo: se acepta solo el de ese PC, el que había al enlazarlo */
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                Uri url = Uri.parse(error.getUrl());
                String print = fingerprint(error.getCertificate());
                Log.w(TAG, "certificado de " + url.getHost() + ":" + url.getPort() + " pc=" + isPc(url) + " huella=" + (print != null) + " enlazando=" + pairing);
                if (!isPc(url) || print == null) {
                    handler.cancel();
                    if (isPc(url)) backHome("No se pudo leer el certificado del PC. Vuelve a intentarlo.");
                    return;
                }
                String known = prefs().getString(KEY_CERT, "");
                if (pairing) {
                    prefs().edit().putString(KEY_CERT, print).apply();
                    pairing = false;
                    handler.proceed();
                } else if (print.equals(known)) {
                    handler.proceed();
                } else {
                    handler.cancel();
                    backHome("El certificado del PC cambió (pasa si cambió su dirección). Vuelve a conectar con el PIN.");
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, android.webkit.WebResourceError error) {
                Log.w(TAG, "error " + error.getErrorCode() + " " + error.getDescription() + " en " + req.getUrl().getHost() + ":" + req.getUrl().getPort() + req.getUrl().getPath());
                if (req.isForMainFrame() && isPc(req.getUrl()))
                    backHome("No se pudo conectar con el PC (" + req.getUrl().getHost() + ":" + req.getUrl().getPort() + ": "
                        + error.getDescription() + "). Revisa que esté prendido, con MidiToDlc abierto y en la misma red Wi-Fi.");
            }
        });
        // «Descargar» del menú del video: lo guarda la app (el WebView no descarga nada por su cuenta)
        web.setDownloadListener((url, agent, disposition, mime, length) ->
            saveFromPc(url, "MidiToDlc " + System.currentTimeMillis() + ".mp4"));
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                askMedia(request);
            }
        });
        web.loadUrl(HOME);
    }

    /** La voz del teléfono en español, de América si la hay; si no está instalada, la profe solo escribe */
    private void startVoice() {
        voice = new TextToSpeech(this, status -> main.post(() -> {
            if (status != TextToSpeech.SUCCESS || voice == null) return;
            for (Locale l : new Locale[] { new Locale("es", "CO"), new Locale("es", "US"), new Locale("es", "MX"), new Locale("es") }) {
                if (voice.setLanguage(l) >= TextToSpeech.LANG_AVAILABLE) { voiceReady = true; break; }
            }
            if (voiceReady) web.evaluateJavascript("window.Acoustic && window.Acoustic.voiceReady()", null);
        }));
        voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) { }
            @Override public void onDone(String id) { voiceEnded(id); }
            @Override @SuppressWarnings("deprecation") public void onError(String id) { voiceEnded(id); }
            @Override public void onStop(String id, boolean interrupted) { voiceEnded(id); }
        });
    }

    private void voiceEnded(String id) {
        main.post(() -> web.evaluateJavascript("window.Voice && window.Voice.ended(" + JSONObject.quote(id) + ")", null));
    }

    @Override
    protected void onPause() {
        if (voice != null) voice.stop();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Si llegó un paquete por USB mientras la app estaba abierta, aparece al volver a ella
        if (web != null && unpackInbox() > 0) web.evaluateJavascript("window.Offline && window.Offline.songsChanged()", null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    /** Pantalla completa: la pista ocupa todo y las barras de Android salen deslizando desde el borde */
    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    /** Atrás: primero cierra lo que esté abierto en la página (como Esc); si no hay nada, sale */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        // En la página del PC, Atrás vuelve a la práctica
        String now = web.getUrl();
        if (now != null && !HOST.equals(Uri.parse(now).getHost())) { web.loadUrl(HOME); return; }
        web.evaluateJavascript("window.Offline ? window.Offline.back() : false", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    // ---------- Admin: el PC por Wi-Fi ----------

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private String pcAddress() {
        return prefs().getString(KEY_ADDRESS, "");
    }

    private boolean isPc(Uri url) {
        String pc = pcAddress();
        if (pc.isEmpty() || url == null || !"https".equals(url.getScheme())) return false;
        return pc.equalsIgnoreCase(url.getHost() + ":" + url.getPort());
    }

    /** SHA-256 del certificado que presenta el PC */
    @SuppressWarnings("deprecation")
    private static String fingerprint(SslCertificate cert) {
        if (cert == null) return null;
        try {
            byte[] der;
            if (Build.VERSION.SDK_INT >= 29) {
                X509Certificate x = cert.getX509Certificate();
                if (x == null) return null;
                der = x.getEncoded();
            } else {
                der = SslCertificate.saveState(cert).getByteArray("x509-certificate");
                if (der == null) return null;
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(der)) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private void backHome(String message) {
        pairing = false;
        web.loadUrl(HOME);
        // La página tarda un momento en cargar: el aviso se muestra cuando ya está
        main.postDelayed(() -> web.evaluateJavascript("window.Offline && window.Offline.pcFailed("
            + JSONObject.quote(message) + ")", null), 1500);
    }

    // ---------- Videos del PC: guardarlos en el celular ----------

    /** Baja el video del PC enlazado (con su certificado y la sesión del PIN) y lo guarda en Películas/MidiToDlc */
    private void saveFromPc(String url, String name) {
        Uri uri = Uri.parse(url);
        if (!isPc(uri)) {
            tellStudio("Solo se pueden guardar videos del PC enlazado.", false);
            return;
        }
        String file = UNSAFE_NAME.matcher(name == null ? "" : name).replaceAll("_").trim();
        if (file.isEmpty()) file = "MidiToDlc " + System.currentTimeMillis();
        if (!file.toLowerCase().endsWith(".mp4")) file += ".mp4";
        String cookie = CookieManager.getInstance().getCookie(url);
        String target = file;
        tellStudio("Guardando «" + target + "» en el celular…", true);
        new Thread(() -> {
            try {
                tellStudio("Listo: «" + target + "» quedó en " + download(url, cookie, target) + ".", true);
            } catch (Exception e) {
                Log.w(TAG, "no se pudo guardar el video", e);
                tellStudio("No se pudo guardar el video en el celular: " + e.getMessage(), false);
            }
        }).start();
    }

    private String download(String url, String cookie, String file) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(url).openConnection();
        try {
            conn.setSSLSocketFactory(pinnedSsl().getSocketFactory());
            // El nombre no se revisa: el certificado tiene que ser exactamente el del PC enlazado
            conn.setHostnameVerifier((host, session) -> true);
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            if (cookie != null) conn.setRequestProperty("Cookie", cookie);
            int code = conn.getResponseCode();
            if (code != 200) throw new IOException("el PC respondió " + code);
            try (InputStream in = conn.getInputStream()) {
                return Build.VERSION.SDK_INT >= 29 ? saveToMovies(in, file) : saveToAppMovies(in, file);
            }
        } finally {
            conn.disconnect();
        }
    }

    /** Solo acepta el certificado que el PC presentó al enlazarlo */
    private SSLContext pinnedSsl() throws Exception {
        String known = prefs().getString(KEY_CERT, "");
        if (known.isEmpty()) throw new IOException("vuelve a conectar con el PC usando el PIN");
        X509TrustManager pinned = new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                throw new CertificateException("no se usa");
            }
            @Override public void checkServerTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                if (chain == null || chain.length == 0 || !known.equals(sha256(chain[0])))
                    throw new CertificateException("el certificado del PC cambió: vuelve a conectar con el PIN");
            }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        };
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(null, new TrustManager[] { pinned }, null);
        return ssl;
    }

    private static String sha256(X509Certificate cert) throws CertificateException {
        try {
            StringBuilder hex = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(cert.getEncoded())) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception e) {
            throw new CertificateException(e);
        }
    }

    /** Android 10 o más: Películas/MidiToDlc, sin pedir permisos */
    private String saveToMovies(InputStream in, String file) throws IOException {
        ContentValues v = new ContentValues();
        v.put(MediaStore.Video.Media.DISPLAY_NAME, file);
        v.put(MediaStore.Video.Media.MIME_TYPE, "video/mp4");
        v.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/" + VIDEO_FOLDER);
        v.put(MediaStore.Video.Media.IS_PENDING, 1);
        Uri item = getContentResolver().insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
        if (item == null) throw new IOException("Android no dejó crear el archivo");
        try (OutputStream out = getContentResolver().openOutputStream(item)) {
            if (out == null) throw new IOException("Android no dejó escribir el archivo");
            copy(in, out);
        } catch (IOException e) {
            getContentResolver().delete(item, null, null);
            throw e;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.Video.Media.IS_PENDING, 0);
        getContentResolver().update(item, done, null, null);
        return "Películas/" + VIDEO_FOLDER + " (también sale en la galería)";
    }

    /** Android 8 y 9: la carpeta de películas de la propia app (sin permisos) */
    private String saveToAppMovies(InputStream in, String file) throws IOException {
        File dir = new File(getExternalFilesDir(Environment.DIRECTORY_MOVIES), VIDEO_FOLDER);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no se pudo crear la carpeta");
        File out = new File(dir, file);
        try (OutputStream o = new FileOutputStream(out)) {
            copy(in, o);
        }
        return out.getAbsolutePath();
    }

    /** Cuenta cómo va el guardado: aviso de Android (se ve aunque la página esté en otra parte) y en la página */
    private void tellStudio(String message, boolean ok) {
        main.post(() -> Toast.makeText(this, message, Toast.LENGTH_LONG).show());
        main.post(() -> web.evaluateJavascript("window.StudioSaved && window.StudioSaved("
            + JSONObject.quote(message) + "," + ok + ")", null));
    }

    // ---------- Micrófono y cámara ----------

    private void askMedia(PermissionRequest request) {
        List<String> needed = new ArrayList<>();
        for (String r : request.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && !granted(Manifest.permission.RECORD_AUDIO))
                needed.add(Manifest.permission.RECORD_AUDIO);
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && !granted(Manifest.permission.CAMERA))
                needed.add(Manifest.permission.CAMERA);
        }
        if (needed.isEmpty()) { request.grant(request.getResources()); return; }
        pendingPermission = request;
        requestPermissions(needed.toArray(new String[0]), REQUEST_MEDIA);
    }

    private boolean granted(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code != REQUEST_MEDIA || pendingPermission == null) return;
        PermissionRequest request = pendingPermission;
        pendingPermission = null;
        List<String> allowed = new ArrayList<>();
        for (String r : request.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && granted(Manifest.permission.RECORD_AUDIO)) allowed.add(r);
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && granted(Manifest.permission.CAMERA)) allowed.add(r);
        }
        if (allowed.isEmpty()) request.deny(); else request.grant(allowed.toArray(new String[0]));
    }

    // ---------- Lo que pide la página ----------

    private WebResourceResponse asset(String path) {
        if (path.equals("/") || path.isEmpty()) path = "/index.html";
        if (path.contains("..")) return notFound();
        try {
            return response(mime(path), 200, getAssets().open("www" + path), null);
        } catch (IOException e) {
            return notFound();
        }
    }

    private WebResourceResponse api(String path, WebResourceRequest req) throws IOException {
        if (!"GET".equals(req.getMethod())) return json("{\"ok\":false,\"error\":\"Esto solo se puede hacer en el PC.\"}", 400);
        if (path.equals("/api/status")) return response("application/json", 200, getAssets().open("www/status.json"), null);
        if (path.equals("/api/songs")) return json(songList().toString(), 200);
        Matcher m = SONG_PATH.matcher(path);
        if (m.matches()) return file(songFile(m.group(1), m.group(2) + "/" + m.group(3)), req);
        m = SONG_FILE.matcher(path);
        if (m.matches()) return file(songFile(m.group(1), "files/" + m.group(2)), req);
        m = SONG_JSON.matcher(path);
        if (m.matches()) {
            File f = songFile(m.group(1), m.group(2) + ".json");
            return f != null && f.isFile() ? response("application/json", 200, new FileInputStream(f), null) : "lyrics".equals(m.group(2)) ? json("[]", 200) : notFound();
        }
        return json("{\"ok\":false,\"error\":\"No disponible sin el PC.\"}", 404);
    }

    private File songFile(String id, String rest) {
        if (!SAFE_ID.matcher(id).matches()) return null;
        return new File(new File(songsDir, id), rest);
    }

    /** Las canciones guardadas, la más reciente primero, con el mismo formato que /api/songs del PC */
    private JSONArray songList() {
        File[] dirs = songsDir.listFiles(f -> f.isDirectory() && !f.getName().startsWith("."));
        JSONArray list = new JSONArray();
        if (dirs == null) return list;
        Arrays.sort(dirs, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        for (File d : dirs) {
            try {
                list.put(new JSONObject(readText(new File(d, "song.json"))));
            } catch (Exception ex) { Log.e(TAG, "canción ilegible " + d, ex); }
        }
        return list;
    }

    /**
     * Archivo con soporte de rangos. Se entrega siempre desde el principio: el WebView lee el pedido de rango y salta
     * él mismo hasta el comienzo, y también pone el Content-Length. Si se recorta aquí, salta dos veces.
     */
    private WebResourceResponse file(File f, WebResourceRequest req) throws IOException {
        if (f == null || !f.isFile()) return notFound();
        long size = f.length();
        Map<String, String> headers = new HashMap<>();
        headers.put("Accept-Ranges", "bytes");
        String range = req.getRequestHeaders().get("Range");
        if (range == null) range = req.getRequestHeaders().get("range");
        Matcher m = range == null ? null : RANGE.matcher(range);
        if (m != null && m.find() && size > 0 && !(m.group(1).isEmpty() && m.group(2).isEmpty())) {
            long start = m.group(1).isEmpty() ? Math.max(0, size - Long.parseLong(m.group(2))) : Long.parseLong(m.group(1));
            long end = m.group(1).isEmpty() || m.group(2).isEmpty() ? size - 1 : Math.min(size - 1, Long.parseLong(m.group(2)));
            if (start > end || start >= size) return json("{}", 416);
            headers.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
            return response(mime(f.getName()), 206, new FileInputStream(f), headers);
        }
        return response(mime(f.getName()), 200, new FileInputStream(f), headers);
    }

    private static WebResourceResponse response(String mime, int status, InputStream body, Map<String, String> headers) {
        Map<String, String> h = headers == null ? new HashMap<>() : headers;
        h.put("Cache-Control", "no-cache");
        String reason = status == 200 ? "OK" : status == 206 ? "Partial Content" : status == 404 ? "Not Found" : "Error";
        String encoding = mime.startsWith("text/") || mime.contains("json") ? "utf-8" : null;
        return new WebResourceResponse(mime, encoding, status, reason, h, body);
    }

    private static WebResourceResponse json(String text, int status) {
        return response("application/json", status, new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)), null);
    }

    private static WebResourceResponse notFound() {
        return json("{\"ok\":false}", 404);
    }

    private static String mime(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".html")) return "text/html";
        if (n.endsWith(".js")) return "text/javascript";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".json") || n.endsWith(".webmanifest")) return "application/json";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private static String readText(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            copy(in, out);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    // ---------- Paquetes .mtd ----------

    /** Abre los paquetes que el PC dejó en inbox/ por USB; devuelve cuántos quedaron listos */
    private int unpackInbox() {
        File[] files = inboxDir.listFiles((d, name) -> name.toLowerCase().endsWith(".mtd"));
        if (files == null) return 0;
        int ok = 0;
        for (File f : files) {
            try (InputStream in = new FileInputStream(f)) {
                unpack(in);
                ok++;
            } catch (Exception ex) {
                Log.e(TAG, "no se pudo abrir " + f, ex);
                // Un paquete dañado se descarta igual, para no intentar abrirlo en cada arranque
            }
            f.delete();
        }
        return ok;
    }

    /** Descomprime un paquete en una carpeta temporal y la pone en su sitio solo si quedó completo */
    private String unpack(InputStream raw) throws IOException {
        File tmp = new File(songsDir, ".nuevo-" + System.nanoTime());
        tmp.mkdirs();
        try (ZipInputStream zip = new ZipInputStream(new FilterInputStream(raw) { @Override public void close() { } })) {
            ZipEntry e;
            long total = 0;
            int count = 0;
            byte[] buf = new byte[64 * 1024];
            while ((e = zip.getNextEntry()) != null) {
                String name = e.getName();
                if (e.isDirectory() || name.contains("..") || name.startsWith("/") || name.contains("\\")) continue;
                if (++count > MAX_PACKAGE_FILES) throw new IOException("demasiados archivos");
                File out = new File(tmp, name);
                out.getParentFile().mkdirs();
                try (OutputStream o = new FileOutputStream(out)) {
                    int n;
                    while ((n = zip.read(buf)) > 0) {
                        total += n;
                        if (total > MAX_PACKAGE_BYTES) throw new IOException("paquete demasiado grande");
                        o.write(buf, 0, n);
                    }
                }
            }
            String id = new JSONObject(readText(new File(tmp, "song.json"))).getString("id");
            if (!SAFE_ID.matcher(id).matches()) throw new IOException("id inválido");
            File dest = new File(songsDir, id);
            deleteTree(dest);
            if (!tmp.renameTo(dest)) throw new IOException("no se pudo guardar");
            return id;
        } catch (Exception ex) {
            deleteTree(tmp);
            throw ex instanceof IOException ? (IOException) ex : new IOException(ex);
        }
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != REQUEST_IMPORT) return;
        if (result != RESULT_OK || data == null || data.getData() == null) { notifyImport(null, null); return; }
        Uri uri = data.getData();
        new Thread(() -> {
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                String id = unpack(in);
                main.post(() -> notifyImport(id, null));
            } catch (Exception e) {
                main.post(() -> notifyImport(null, "Ese archivo no es un paquete de MidiToDlc (.mtd)."));
            }
        }).start();
    }

    private void notifyImport(String id, String error) {
        String js = "window.Offline && window.Offline.imported(" + JSONObject.quote(id == null ? "" : id) + ","
            + JSONObject.quote(error == null ? "" : error) + ")";
        web.evaluateJavascript(js, null);
    }

    /** Lo que la página puede pedirle a la app */
    private final class Bridge {
        @JavascriptInterface
        public boolean canSpeak() {
            return voiceReady;
        }

        @JavascriptInterface
        public void speak(String text, String id) {
            if (!voiceReady || text == null) return;
            voice.speak(text, TextToSpeech.QUEUE_FLUSH, null, id);
        }

        @JavascriptInterface
        public void stopSpeaking() {
            if (voiceReady) voice.stop();
        }

        @JavascriptInterface
        public void importPackage() {
            main.post(() -> {
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("*/*");
                startActivityForResult(pick, REQUEST_IMPORT);
            });
        }

        @JavascriptInterface
        public String pcAddress() {
            return MainActivity.this.pcAddress();
        }

        /** Enlaza el PC: guarda su dirección y entra con el PIN; el certificado que presente queda como el suyo */
        @JavascriptInterface
        public void connectPc(String address, String pin) {
            if (address == null || pin == null) return;
            String a = address.trim().toLowerCase();
            if (!PC_ADDRESS.matcher(a).matches() || !PIN.matcher(pin.trim()).matches()) return;
            String full = a.contains(":") ? a : a + ":" + PC_PORT;
            main.post(() -> {
                prefs().edit().putString(KEY_ADDRESS, full).remove(KEY_CERT).apply();
                pairing = true;
                // El PIN va en el fragmento (#): no viaja en la dirección ni queda en registros del PC
                web.loadUrl("https://" + full + "/lan.html#pin=" + pin.trim());
            });
        }

        /** Abre el PC ya enlazado (la sesión del PIN dura un año) */
        @JavascriptInterface
        public void openPc() {
            String pc = MainActivity.this.pcAddress();
            if (pc.isEmpty()) return;
            main.post(() -> { pairing = false; web.loadUrl("https://" + pc + "/"); });
        }

        @JavascriptInterface
        public void saveVideo(String url, String name) {
            main.post(() -> saveFromPc(url, name));
        }

        @JavascriptInterface
        public void forgetPc() {
            main.post(() -> {
                prefs().edit().clear().apply();
                CookieManager.getInstance().removeAllCookies(null);
            });
        }

        /** Versión de la app, para mostrarla y ponerla en los reportes */
        @JavascriptInterface
        public String appVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "";
            }
        }

        /** Abre el correo del celular con el reporte listo; el usuario lo revisa y decide si lo envía */
        @JavascriptInterface
        public void sendFeedback(String kind, String text) {
            String what = "mejora".equals(kind) ? "Idea o mejora" : "Fallo";
            String body = (text == null ? "" : text.trim()) + "\n\n---\nApp: " + appVersion()
                + "\nAndroid: " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
                + "\nCelular: " + Build.MANUFACTURER + " " + Build.MODEL;
            Intent mail = new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:"));
            mail.putExtra(Intent.EXTRA_EMAIL, new String[] { FEEDBACK_EMAIL });
            mail.putExtra(Intent.EXTRA_SUBJECT, "[MidiToDlc beta] " + what);
            mail.putExtra(Intent.EXTRA_TEXT, body);
            main.post(() -> {
                try {
                    startActivity(Intent.createChooser(mail, "Enviar el reporte con…"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "No hay app de correo. Escribe a " + FEEDBACK_EMAIL, Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void deleteSong(String id) {
            File dir = songFile(id, "");
            if (dir != null) deleteTree(dir);
        }

        /** Guarda en el paquete el título, el artista y los ajustes, como hace el PC al cambiarlos */
        @JavascriptInterface
        public void saveSettings(String id, String body) {
            File f = songFile(id, "song.json");
            if (f == null || !f.isFile()) return;
            try {
                JSONObject song = new JSONObject(readText(f));
                JSONObject change = new JSONObject(body);
                song.put("title", change.optString("title", song.optString("title")));
                song.put("artist", change.optString("artist", song.optString("artist")));
                if (change.has("settings")) song.put("settings", change.get("settings").toString());
                try (OutputStream o = new FileOutputStream(f)) { o.write(song.toString().getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception ignored) { /* si falla, la próxima vez se abre con los ajustes del PC */ }
        }
    }
}
