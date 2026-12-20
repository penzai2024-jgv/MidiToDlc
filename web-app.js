// Versión web de MidiToDlc Práctica (iPhone y cualquier navegador): hace lo que en Android hace MainActivity.java.
// Las canciones (.mtd) se abren aquí y se guardan en IndexedDB; sw.js responde las lecturas /api/... desde ahí,
// y offline.js (el mismo de Android) responde lo demás. Nada sale del teléfono salvo el correo del reporte.
(() => {
  const VERSION = "1.1.0-beta.1";
  // web/build.ps1 lo llena con la variable de entorno MIDITODLC_FEEDBACK_EMAIL; vacío = sin botón de reporte
  const FEEDBACK_TO = "penzai2024@gmail.com".includes("@") ? "penzai2024@gmail.com" : "";
  const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
  const MAX_PACKAGE_BYTES = 600 * 1024 * 1024;   // igual que en Android: no llenar el teléfono
  const MAX_PACKAGE_FILES = 500;
  const DB_NAME = "miditodlc", STORE = "files";

  // ---------- IndexedDB: clave «id/ruta», valor Blob ----------
  let dbPromise = null;
  function db() {
    dbPromise ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function tx(mode, work) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const req = work(t.objectStore(STORE));
      t.oncomplete = () => resolve(req && "result" in req ? req.result : undefined);
      t.onerror = t.onabort = () => reject(t.error || new Error("No se pudo guardar en el teléfono"));
    });
  }
  const get = (key) => tx("readonly", (s) => s.get(key));
  const removeSong = (id) => tx("readwrite", (s) => s.delete(IDBKeyRange.bound(id + "/", id + "/\uffff")));

  // ---------- Zip (.mtd): índice central + inflado con DecompressionStream ----------
  async function unzip(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(buf.buffer);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("no es un zip");
    const count = view.getUint16(eocd + 10, true);
    if (count > MAX_PACKAGE_FILES) throw new Error("demasiados archivos");
    let p = view.getUint32(eocd + 16, true);
    const entries = [];
    let total = 0;
    for (let n = 0; n < count; n++) {
      if (view.getUint32(p, true) !== 0x02014b50) throw new Error("zip dañado");
      const method = view.getUint16(p + 10, true);
      const csize = view.getUint32(p + 20, true);
      const size = view.getUint32(p + 24, true);
      const nameLen = view.getUint16(p + 28, true), extraLen = view.getUint16(p + 30, true), commentLen = view.getUint16(p + 32, true);
      const local = view.getUint32(p + 42, true);
      const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith("/") || name.includes("..") || name.startsWith("/") || name.includes("\\")) continue;
      total += size;
      if (total > MAX_PACKAGE_BYTES) throw new Error("paquete demasiado grande");
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const raw = buf.subarray(start, start + csize);
      let data;
      if (method === 0) data = new Blob([raw]);
      else if (method === 8) data = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      else throw new Error("compresión no soportada");
      entries.push({ name, data });
    }
    return entries;
  }

  async function importFile(file) {
    const entries = await unzip(file);
    const meta = entries.find((e) => e.name === "song.json");
    if (!meta) throw new Error("falta song.json");
    const id = JSON.parse(await meta.data.text()).id;
    if (!SAFE_ID.test(id || "")) throw new Error("id inválido");
    await removeSong(id);
    await tx("readwrite", (s) => { for (const e of entries) s.put(e.data, `${id}/${e.name}`); });
    return id;
  }

  function importPackage() {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: ".mtd,application/zip,application/octet-stream" });
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) { window.Offline?.imported(null, null); return; }
      try {
        window.Offline?.imported(await importFile(file), null);
      } catch (e) {
        console.warn("importar", e);
        window.Offline?.imported(null, "Ese archivo no es un paquete de MidiToDlc (.mtd), o es demasiado grande.");
      }
    });
    input.click();
  }

  /** Igual que Android: guarda título, artista y ajustes dentro de song.json */
  async function saveSettings(id, body) {
    if (!SAFE_ID.test(id)) return;
    const blob = await get(`${id}/song.json`);
    if (!blob) return;
    try {
      const song = JSON.parse(await blob.text());
      const change = JSON.parse(body);
      song.title = change.title ?? song.title;
      song.artist = change.artist ?? song.artist;
      if ("settings" in change) song.settings = typeof change.settings === "string" ? change.settings : JSON.stringify(change.settings);
      await tx("readwrite", (s) => s.put(new Blob([JSON.stringify(song)], { type: "application/json" }), `${id}/song.json`));
    } catch (e) { console.warn("ajustes", e); }
  }

  function sendFeedback(kind, text) {
    const what = kind === "mejora" ? "Idea o mejora" : "Fallo";
    const body = `${(text || "").trim()}\n\n---\nApp: ${VERSION} (web)\nNavegador: ${navigator.userAgent}`;
    const query = `subject=${encodeURIComponent("[MidiToDlc beta] " + what)}&body=${encodeURIComponent(body)}`;
    location.href = "mailto:" + FEEDBACK_TO + "?" + query;
  }

  window.AndroidApp = {
    web: true,
    appVersion: () => VERSION + " (web)",
    importPackage,
    saveSettings: (id, body) => { saveSettings(id, body); },
    deleteSong: (id) => { if (SAFE_ID.test(id)) removeSong(id); },
    sendFeedback: FEEDBACK_TO ? sendFeedback : undefined,
    pcAddress: () => "",
  };

  // ---------- Service worker: sin él no hay canciones (responde /api/...) ----------
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("service worker", e));
    // La primera visita no la controla todavía: se recarga una vez, cuando ya está activo
    if (!navigator.serviceWorker.controller) {
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (sessionStorage.getItem("mtdReloaded")) return;
        sessionStorage.setItem("mtdReloaded", "1");
        location.reload();
      });
    }
  }
  // Que el navegador no borre las canciones para liberar espacio (Safari lo respeta en la app de inicio)
  navigator.storage?.persist?.().catch(() => {});
})();
