package com.miditodlc.practica;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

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
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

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

    private WebView web;
    private File songsDir;
    private File inboxDir;
    private PermissionRequest pendingPermission;
    private final Handler main = new Handler(Looper.getMainLooper());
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
                if (!HOST.equals(url.getHost())) return notFound(); // sin internet: nada sale del celular
                String path = url.getPath() == null ? "/" : url.getPath();
                try {
                    if (path.startsWith("/api/")) return api(path, req);
                    return asset(path);
                } catch (Exception e) {
                    return notFound();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                askMedia(request);
            }
        });
        web.loadUrl(HOME);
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
        web.evaluateJavascript("window.Offline ? window.Offline.back() : false", handled -> {
            if (!"true".equals(handled)) finish();
        });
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

    /** Archivo con soporte de rangos: el audio de las pistas separadas se adelanta y atrasa sin leerlo entero */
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
            RandomAccessFile raf = new RandomAccessFile(f, "r");
            raf.seek(start);
            headers.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
            headers.put("Content-Length", String.valueOf(end - start + 1));
            return response(mime(f.getName()), 206, new Slice(raf, end - start + 1), headers);
        }
        headers.put("Content-Length", String.valueOf(size));
        return response(mime(f.getName()), 200, new FileInputStream(f), headers);
    }

    /** Un trozo de un archivo abierto: lo que se lee para responder un pedido de rango */
    private static final class Slice extends InputStream {
        private final RandomAccessFile raf;
        private long left;

        Slice(RandomAccessFile raf, long length) { this.raf = raf; this.left = length; }

        @Override public int read() throws IOException {
            if (left <= 0) return -1;
            left--;
            return raf.read();
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = raf.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }

        @Override public void close() throws IOException { raf.close(); }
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
            while ((e = zip.getNextEntry()) != null) {
                String name = e.getName();
                if (e.isDirectory() || name.contains("..") || name.startsWith("/") || name.contains("\\")) continue;
                File out = new File(tmp, name);
                out.getParentFile().mkdirs();
                try (OutputStream o = new FileOutputStream(out)) { copy(zip, o); }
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
        public void importPackage() {
            main.post(() -> {
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("*/*");
                startActivityForResult(pick, REQUEST_IMPORT);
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
