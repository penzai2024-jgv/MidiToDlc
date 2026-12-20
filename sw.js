// Service worker de la versión web: responde las lecturas /api/... desde las canciones guardadas en IndexedDB
// (lo mismo que shouldInterceptRequest en MainActivity.java) y guarda la página para abrirla sin internet.
const CACHE = "miditodlc-1.1.0-beta.1";
const DB_NAME = "miditodlc", STORE = "files";
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function read(work) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = work(d.transaction(STORE, "readonly").objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const json = (data, status = 200) =>
  new Response(typeof data === "string" ? data : JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-cache" } });
const notFound = () => json({ ok: false }, 404);

/** Archivo con rangos: Safari los pide para el audio */
function file(blob, request, type = "application/octet-stream") {
  const size = blob.size;
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" };
  const m = /bytes=(\d*)-(\d*)/.exec(request.headers.get("Range") || "");
  if (m && size > 0 && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new Response(blob.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(blob, { status: 200, headers: { ...headers, "Content-Length": String(size) } });
}

async function songList() {
  const keys = await read((s) => s.getAllKeys(IDBKeyRange.bound("", "\uffff")));
  const songs = [];
  for (const key of keys.filter((k) => /^[^/]+\/song\.json$/.test(k))) {
    try {
      const blob = await read((s) => s.get(key));
      songs.push(JSON.parse(await blob.text()));
    } catch { /* canción ilegible: se salta */ }
  }
  // La más reciente primero
  songs.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  return songs;
}

async function api(path, request) {
  if (request.method !== "GET") return json({ ok: false, error: "Esto solo se puede hacer en el PC." }, 400);
  if (path === "/api/status") return fetch("status.json");
  if (path === "/api/songs") return json(await songList());
  let m = /^\/api\/songs\/([^/]+)\/(midi|stems)\/(\d{1,3})$/.exec(path);
  if (m && SAFE_ID.test(m[1])) {
    const blob = await read((s) => s.get(`${m[1]}/${m[2]}/${m[3]}`));
    return blob ? file(blob, request) : notFound();
  }
  m = /^\/api\/songs\/([^/]+)\/files\/(audio|art)$/.exec(path);
  if (m && SAFE_ID.test(m[1])) {
    const blob = await read((s) => s.get(`${m[1]}/files/${m[2]}`));
    return blob ? file(blob, request) : notFound();
  }
  m = /^\/api\/songs\/([^/]+)\/(lyrics|preview|tracks)$/.exec(path);
  if (m && SAFE_ID.test(m[1])) {
    const blob = await read((s) => s.get(`${m[1]}/${m[2]}.json`));
    return blob ? json(await blob.text()) : m[2] === "lyrics" ? json("[]") : notFound();
  }
  return json({ ok: false, error: "No disponible sin el PC." }, 404);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  const at = url.pathname.indexOf("/api/");
  if (at >= 0) {
    event.respondWith(api(url.pathname.slice(at), request).catch((e) => json({ ok: false, error: String(e) }, 500)));
    return;
  }
  if (request.method !== "GET") return;
  // La página: primero la red (para recibir arreglos), y sin internet lo guardado
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(request);
      if (fresh.ok && fresh.status === 200 && !request.headers.has("Range")) cache.put(request, fresh.clone());
      return fresh;
    } catch {
      return (await cache.match(request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
