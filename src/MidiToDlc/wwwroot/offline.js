// App de práctica del celular (MidiToDlc Práctica): la misma página, sin el PC.
// La app Android sirve las lecturas (GET) desde los paquetes .mtd; lo que la página le pediría calcular o guardar
// al PC se responde aquí con lo que ya viene calculado en el paquete. En el PC este archivo no hace nada.
// La versión web (iPhone) pone su propio window.AndroidApp en web-app.js y sirve las lecturas con sw.js.
(() => {
  const web = !!window.AndroidApp?.web;
  if (!window.AndroidApp || (!web && location.host !== "appassets.androidplatform.net")) return;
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
      if (window.Acoustic?.isOpen()) { window.Acoustic.back(); return true; }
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
    /** La app no pudo conectarse al PC (vuelve aquí con el motivo) */
    pcFailed(message) {
      const form = document.querySelector(".pc-connect");
      if (form) pcState(form, "off", "Sin conexión con el PC", message); else say(message, "warn");
    },
    /** Resultado de «Importar canción» */
    async imported(id, error) {
      if (error) { say(error, "warn"); return; }
      if (!id) return;
      await window.Library?.refresh?.();
      say("Canción importada. Ábrela para practicar.");
    },
  };

  /* ---------- Admin: usar el PC desde el sofá (con el PC prendido y MidiToDlc abierto) ---------- */
  const ADDRESS = /^[A-Za-z0-9.-]{1,64}(:\d{1,5})?$/;

  function adminForm() {
    const saved = window.AndroidApp.pcAddress?.() || "";
    const body = document.createElement("div");
    body.className = "pc-connect";
    body.innerHTML = `
      <p class="pc-lead">Crea canciones y videos desde aquí: el trabajo pesado lo hace el PC.
        En el PC abre MidiToDlc y toca <b>📱 Celular</b> (arriba a la derecha): ahí están la dirección y el PIN.</p>
      <div class="pc-state" id="pcState" data-state="idle" role="status">
        <b id="pcStateTitle">Sin conectar</b>
        <span id="pcMsg">El celular y el PC tienen que estar en la misma red Wi-Fi.</span>
      </div>
      <div class="pc-saved" id="pcSaved" hidden>
        <button type="button" class="btn go" id="pcOpen">Abrir el PC (ya enlazado)</button>
        <button type="button" class="btn ghost" id="pcForget">Olvidar este PC</button>
      </div>
      <form id="pcForm" class="pc-form">
        <div><label class="f" for="pcAddress">Dirección del PC</label>
          <input id="pcAddress" inputmode="url" autocomplete="off" placeholder="192.168.1.10:5179" required></div>
        <div><label class="f" for="pcPin">PIN de 6 cifras</label>
          <input id="pcPin" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456"></div>
        <button class="btn go" type="submit">Conectar al PC</button>
      </form>
      <p class="hint pc-back">Para volver a la práctica usa el botón Atrás del celular.</p>`;
    const $q = (sel) => body.querySelector(sel);
    $q("#pcAddress").value = saved.replace(/^https:\/\//, "");
    $q("#pcSaved").hidden = !saved;
    if (saved) pcState(body, "linked", "PC enlazado", `Último PC: ${saved.replace(/^https:\/\//, "")}. Ábrelo si MidiToDlc está abierto allá.`);
    $q("#pcForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const address = $q("#pcAddress").value.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      const pin = $q("#pcPin").value.trim();
      if (!ADDRESS.test(address)) { pcState(body, "off", "Revisa la dirección", "Escríbela tal como sale en el PC, por ejemplo 192.168.1.10:5179."); return; }
      if (!/^\d{6}$/.test(pin)) { pcState(body, "off", "Revisa el PIN", "El PIN son 6 números."); return; }
      pcState(body, "busy", "Buscando el PC…", `Conectando con ${address}.`);
      window.AndroidApp.connectPc(address, pin);
    });
    $q("#pcOpen").addEventListener("click", () => { pcState(body, "busy", "Abriendo el PC…", "Un momento."); window.AndroidApp.openPc(); });
    $q("#pcForget").addEventListener("click", () => {
      window.AndroidApp.forgetPc();
      $q("#pcSaved").hidden = true; $q("#pcAddress").value = "";
      pcState(body, "idle", "Sin conectar", "El celular y el PC tienen que estar en la misma red Wi-Fi.");
    });
    return body;
  }

  /* La tarjeta de estado: idle (sin conectar), busy (buscando), linked (enlazado) u off (falló) */
  function pcState(root, state, title, text) {
    const box = root.querySelector("#pcState");
    if (!box) return;
    box.dataset.state = state;
    root.querySelector("#pcStateTitle").textContent = title;
    root.querySelector("#pcMsg").textContent = text;
  }

  function openAdmin() {
    const dlg = document.getElementById("lanDlg");
    if (!dlg) return;
    document.getElementById("lanTitle").textContent = "Conectar con el PC";
    document.getElementById("lanBody").replaceChildren(adminForm());
    dlg.showModal();
  }

  /* ---------- Beta: reportar un fallo o una idea por correo ---------- */
  function openFeedback() {
    const dlg = document.getElementById("lanDlg");
    if (!dlg) return;
    const body = document.createElement("div");
    body.className = "pc-connect";
    const version = window.AndroidApp.appVersion?.() || "";
    body.innerHTML = `
      <p class="pc-lead">Cuéntanos qué falló o qué te gustaría. Se abre tu correo con el mensaje listo: lo revisas y lo envías tú.</p>
      <form id="fbForm" class="pc-form">
        <div><label class="f" for="fbKind">Tipo</label>
          <select id="fbKind"><option value="fallo">Algo falló</option><option value="mejora">Idea o mejora</option></select></div>
        <div><label class="f" for="fbText">¿Qué pasó o qué propones?</label>
          <textarea id="fbText" rows="6" maxlength="4000" required placeholder="Qué hacías, qué esperabas y qué pasó. Si es una canción, di cuál."></textarea></div>
        <button class="btn go" type="submit">Abrir el correo</button>
      </form>
      <p class="hint pc-back">Se agregan la versión de la app${version ? ` (${version.replace(/[<>&"]/g, "")})` : ""} y el modelo del celular, nada más. Para volver usa Atrás.</p>`;
    body.querySelector("#fbForm").addEventListener("submit", (e) => {
      e.preventDefault();
      window.AndroidApp.sendFeedback(body.querySelector("#fbKind").value, body.querySelector("#fbText").value);
      dlg.close();
    });
    document.getElementById("lanTitle").textContent = "Reportar fallo o idea";
    document.getElementById("lanBody").replaceChildren(body);
    dlg.showModal();
  }

  function init() {
    const head = document.querySelector("#library .lib-head");
    if (head && window.AndroidApp.sendFeedback) {
      const fb = Object.assign(document.createElement("button"), { type: "button", className: "btn mini", textContent: "🐞 Reportar" });
      fb.title = "Envía un fallo o una idea a quien hace la app";
      fb.addEventListener("click", openFeedback);
      head.append(fb);
    }
    if (head && window.AndroidApp.connectPc) {
      const admin = Object.assign(document.createElement("button"), { type: "button", className: "btn mini", textContent: "Admin · PC" });
      admin.title = "Conecta con el PC por Wi-Fi para crear canciones y videos desde el celular";
      admin.addEventListener("click", openAdmin);
      head.append(admin);
    }
    if (head) {
      const btn = Object.assign(document.createElement("button"), { type: "button", className: "btn mini", textContent: "Importar canción" });
      btn.title = "Abre un archivo .mtd que te pasaste desde el PC (por WhatsApp, Drive, cable…)";
      btn.addEventListener("click", () => window.AndroidApp.importPackage());
      head.append(btn);
    }
    const empty = document.getElementById("libEmpty");
    if (empty) empty.textContent = web
      ? "Todavía no hay canciones. Pide un archivo .mtd a quien tiene MidiToDlc en el PC (por WhatsApp, Drive, correo…) y tócalo en «Importar canción»."
      : "Todavía no hay canciones. En el PC abre una y toca «📲 Enviar al celular» con el cable conectado, o importa un archivo .mtd.";
    document.getElementById("library")?.removeAttribute("hidden");
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
})();
