// App de práctica del celular (MidiToDlc Práctica): la misma página, sin el PC.
// La app Android sirve las lecturas (GET) desde los paquetes .mtd; lo que la página le pediría calcular o guardar
// al PC se responde aquí con lo que ya viene calculado en el paquete. En el PC este archivo no hace nada.
(() => {
  if (location.host !== "appassets.androidplatform.net" || !window.AndroidApp) return;
  document.documentElement.classList.add("offline-app");

  const PC_ONLY = "Esto se hace en el PC. Cámbialo allá y vuelve a enviar la canción al celular.";
  const realFetch = window.fetch.bind(window);
  let openingId = null;   // la canción cuyos MIDI se están abriendo: sus pistas y su digitación vienen en el paquete

  const reply = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

  async function stored(id, name) {
    const res = await realFetch(`/api/songs/${id}/${name}`);
    return res.ok ? res.json() : null;
  }

  async function songById(id) {
    const list = await (await realFetch("/api/songs")).json();
    return list.find(s => s.id === id) || null;
  }

  async function preview(body) {
    const id = openingId || window.Library?.currentId?.();
    const saved = id && await stored(id, "preview");
    if (!saved?.response) return reply({ ok: false, error: "Esta canción vino sin tablatura. Envíala de nuevo desde el PC." });
    const asked = body instanceof FormData ? body.get("arrangements") : null;
    if (asked !== saved.arrangements) return reply({ ok: false, error: "Esa combinación de arreglos o afinación no viene en el paquete. " + PC_ONLY });
    return reply(saved.response);
  }

  async function answer(path, method, body) {
    let m;
    if (method === "GET" && (m = /^\/api\/songs\/([^/]+)\/midi\/0$/.exec(path))) { openingId = m[1]; return null; }
    if (method === "GET") return null;
    if (path === "/api/tracks") {
      const tracks = openingId && await stored(openingId, "tracks");
      return tracks ? reply(tracks) : reply({ error: "Esta canción vino sin sus pistas. Envíala de nuevo desde el PC." }, 400);
    }
    if (path === "/api/songs" && method === "POST") {
      const song = openingId && await songById(openingId);
      return song ? reply({ song, isNew: false }) : reply({ error: PC_ONLY }, 400);
    }
    if (path === "/api/preview") return preview(body);
    if ((m = /^\/api\/songs\/([^/]+)\/settings$/.exec(path))) {
      window.AndroidApp.saveSettings(m[1], typeof body === "string" ? body : "{}");
      return reply({ ok: true });
    }
    if (method === "DELETE" && (m = /^\/api\/songs\/([^/]+)$/.exec(path))) {
      window.AndroidApp.deleteSong(m[1]);
      return reply({ ok: true });
    }
    return reply({ ok: false, error: PC_ONLY }, 400);
  }

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    const method = (init.method || (typeof input === "string" ? "GET" : input.method) || "GET").toUpperCase();
    if (url.host === location.host && url.pathname.startsWith("/api/")) {
      const own = await answer(url.pathname, method, init.body);
      if (own) return own;
    }
    return realFetch(input, init);
  };

  function say(text, kind) {
    const box = document.getElementById("libStatus");
    if (!box) return;
    box.textContent = text;
    box.className = "lib-status" + (kind ? " " + kind : "");
  }

  window.Offline = {
    /** Botón atrás de Android: cierra lo que esté abierto, como Esc. false = no había nada, la app se cierra */
    back() {
      const learn = document.getElementById("learn");
      const study = document.getElementById("study");
      if ((learn && !learn.hidden) || (study && !study.hidden)) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return true;
      }
      const dialog = document.querySelector("dialog[open]");
      if (dialog) { dialog.close(); return true; }
      return false;
    },
    /** Llegaron canciones nuevas por el cable mientras la app estaba abierta */
    songsChanged() {
      window.Library?.refresh?.();
      say("Llegaron canciones nuevas desde el PC.");
    },
    /** Resultado de «Importar canción» */
    async imported(id, error) {
      if (error) { say(error, "warn"); return; }
      if (!id) return;
      await window.Library?.refresh?.();
      say("Canción importada. Ábrela para practicar.");
    },
  };

  function init() {
    const head = document.querySelector("#library .lib-head");
    if (head) {
      const btn = Object.assign(document.createElement("button"), { type: "button", className: "btn mini", textContent: "Importar canción" });
      btn.title = "Abre un archivo .mtd que te pasaste desde el PC (por WhatsApp, Drive, cable…)";
      btn.addEventListener("click", () => window.AndroidApp.importPackage());
      head.append(btn);
    }
    const empty = document.getElementById("libEmpty");
    if (empty) empty.textContent = "Todavía no hay canciones. En el PC abre una y toca «📲 Enviar al celular» con el cable conectado, o importa un archivo .mtd.";
    document.getElementById("library")?.removeAttribute("hidden");
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
})();
