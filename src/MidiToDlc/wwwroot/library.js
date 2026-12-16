/* Biblioteca: cada MIDI que se carga queda guardado con su audio y sus ajustes, para volver a abrirlo tal como quedó. */
window.Library = (() => {
  const SAVE_DELAY_MS = 800;
  const PLAYING_SAVE_MS = 15000;
  const DELETE_CONFIRM_MS = 4000;
  const PSARC_POLL_MS = 1000;
  const PSARC_TYPING_MS = 200;
  const SORT_KEY = "midiToDlc.librarySort";
  const INSTRUMENTS = { lead: "Guitarra", rhythm: "Rítmica", bass: "Bajo" };
  // Notas por segundo de la parte más rápida: dónde empieza cada nivel de dificultad
  const DIFFICULTY_STEPS = [1.5, 2.5, 4, 6];
  const SORTS = {
    recent: () => 0,
    created: (a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""),
    title: (a, b) => songName(a).localeCompare(songName(b), "es"),
    artist: (a, b) => (a.artist || "~").localeCompare(b.artist || "~", "es") || songName(a).localeCompare(songName(b), "es"),
    level: (a, b) => a.difficulty - b.difficulty,
    score: (a, b) => achieved(b) - achieved(a),
  };
  const ASSETS = {
    audio: { field: "audioName", label: "Este audio", saving: "Guardando el audio…" },
    art: { field: "artName", label: "Esta portada", saving: "Guardando la portada…" },
  };

  let songs = [];
  let current = null;                          // la canción abierta
  const owners = { audio: null, art: null };   // de qué canción es el archivo elegido; null si se acaba de elegir
  let filling = false;                         // el archivo lo pone la biblioteca, no la persona
  let opening = false;
  let loading = false;
  let saveTimer = null;
  let notice = null;                           // aviso para cuando la canción termine de abrirse
  let psarcTimer = null;
  let editing = null;                          // { id, title, artist, note } mientras se edita una canción en la lista

  const songName = (song) => song.title || song.midiNames[0].replace(/\.(mid|midi)$/i, "");

  function setStatus(text, kind) {
    $("libStatus").replaceChildren(text);
    $("libStatus").className = "lib-status" + (kind ? " " + kind : "");
  }

  /* ---------- Lista ---------- */
  const parse = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
  const levelOf = (nps) => 1 + DIFFICULTY_STEPS.filter(s => nps >= s).length;
  const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);
  const instrumentName = (key) => INSTRUMENTS[key] || null;
  const achieved = (song) => Math.max(summary(song).best ?? -1, summary(song).last?.pct ?? -1);

  /* Qué instrumentos tiene, la última partida y el mejor resultado, de lo que guarda Aprende la canción */
  function summary(song) {
    if (song._summary?.settings === song.settings) return song._summary;
    const settings = parse(song.settings);
    const arrangements = settings.arrangements || {};
    const instruments = Object.keys(INSTRUMENTS).filter(k => arrangements[k]?.on).map(instrumentName);
    const learn = settings.preview?.learn || {};
    let last = null;
    const consider = (key, run) => { if (run?.date && (!last || run.date > last.date)) last = { ...run, instrument: instrumentName(key) }; };
    Object.entries(learn.history || {}).forEach(([key, runs]) => (runs || []).forEach(run => consider(key, run)));
    Object.entries(learn.last || {}).forEach(([key, run]) => consider(key, run));
    const bests = Object.entries(learn.best || {}).filter(([, n]) => typeof n === "number");
    const top = bests.sort((a, b) => b[1] - a[1])[0];
    song._summary = { settings: song.settings, instruments, last, best: top ? top[1] : null, bestInstrument: top ? instrumentName(top[0]) : null };
    return song._summary;
  }

  function badge(text, cls = "") {
    const b = document.createElement("span");
    b.className = "lib-badge " + cls;
    b.textContent = text;
    return b;
  }

  function thumb(src) {
    const box = document.createElement("div");
    box.className = "lib-thumb";
    if (src) {
      const img = document.createElement("img");
      img.src = src; img.alt = ""; img.loading = "lazy"; img.width = 48; img.height = 48;
      img.addEventListener("error", () => img.remove());
      box.append(img);
    }
    return box;
  }

  function scoreLine(song) {
    const { last, best, bestInstrument } = summary(song);
    const line = document.createElement("div");
    line.className = "lib-score";
    if (!last) {
      line.textContent = best != null ? `Mejor resultado: ${best}%${bestInstrument ? " · " + bestInstrument : ""}` : "Sin jugar";
      line.classList.toggle("done", (best ?? 0) >= 90);
      return line;
    }
    const when = new Date(last.date).toLocaleDateString("es", { day: "numeric", month: "short" });
    const how = last.waited ? " · con espera" : last.whole === false ? " · por partes" : "";
    line.textContent = `Última partida: ${last.waited ? "" : stars(last.stars || 0) + " "}${last.pct}%${last.instrument ? " · " + last.instrument : ""}${how} · ${when}` + (best != null && best > last.pct ? ` · mejor ${best}%` : "");
    line.classList.toggle("done", (best ?? 0) >= 90);
    return line;
  }

  function sortedSongs() {
    const words = $("libFilter").value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = songs.filter(s => words.every(w => `${songName(s)} ${s.artist} ${parse(s.settings).album || ""} ${s.note || ""}`.toLowerCase().includes(w)));
    const sort = SORTS[$("libSort").value] || SORTS.recent;
    return found.map((s, i) => [s, i]).sort(([a, i], [b, j]) => sort(a, b) || i - j).map(([s]) => s);
  }

  function createdText(iso) {
    const d = new Date(iso);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleString("es", { day: "numeric", month: "short", year: sameYear ? undefined : "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function rowInfo(song) {
    const settings = parse(song.settings);
    const parts = [];
    if (song.artist) parts.push(song.artist);
    // El álbum distingue las versiones de una misma canción (en vivo, unplugged, remasterizada…)
    if (settings.album && settings.album !== "Custom") parts.push(settings.year ? `${settings.album} (${settings.year})` : settings.album);
    parts.push(song.audioName ? "con audio" : "sin audio");
    if (settings.offset) parts.push(`desfase ${offsetText(settings.offset)}`);
    // Con la fecha y la hora se distingue la última versión de un MIDI que se generó varias veces
    if (song.createdAt) parts.push(`creada ${createdText(song.createdAt)}`);
    return parts.join(" · ");
  }

  function deleteButton(song) {
    const remove = document.createElement("button");
    remove.type = "button"; remove.className = "btn mini"; remove.textContent = "Eliminar";
    remove.setAttribute("aria-label", `Eliminar ${songName(song)}`);
    let armed = null;
    remove.addEventListener("click", async () => {
      if (!armed) {
        remove.textContent = "¿Seguro?";
        armed = setTimeout(() => { armed = null; remove.textContent = "Eliminar"; }, DELETE_CONFIRM_MS);
        return;
      }
      clearTimeout(armed);
      await fetch(`/api/songs/${song.id}`, { method: "DELETE" });
      if (current?.id === song.id) current = null;
      setStatus(`Se eliminó «${songName(song)}» de la biblioteca. Tus archivos originales y los .psarc no se tocan.`);
      await refresh();
    });
    return remove;
  }

  function downloadInfo(song) {
    const link = document.createElement("a");
    link.href = `/api/songs/${song.id}/customsforge`;
    link.download = "";
    link.click();
  }

  /* Solo con este botón el paquete queda en Drive, abierto a quien tenga el enlace */
  function driveButton(song) {
    const drive = document.createElement("button");
    drive.type = "button"; drive.className = "btn mini pc-only"; drive.textContent = "Subir a Drive";
    drive.title = "Subir el .psarc a Google Drive con un enlace abierto a quien lo tenga";
    drive.setAttribute("aria-label", `Subir a Google Drive ${songName(song)}`);
    drive.addEventListener("click", async () => {
      drive.disabled = true;
      drive.textContent = "Subiendo…";
      setStatus(`Subiendo «${songName(song)}» a Google Drive. La primera vez se abre el navegador para iniciar sesión.`);
      try {
        if (song.id === current?.id) await save();
        const res = await fetch(`/api/songs/${song.id}/drive`, { method: "POST" });
        const data = await res.json();
        if (!res.ok) { setStatus(data.error, "warn"); return; }
        downloadInfo(song);
        setStatus(`Subida. El enlace ya está en el archivo de datos que se descargó: ${data.link}`);
      } catch {
        setStatus("No se pudo subir a Drive. ¿Se cerró MidiToDlc?", "warn");
      } finally {
        drive.disabled = false;
        drive.textContent = "Subir a Drive";
      }
    });
    return drive;
  }

  /* El archivo sale de lo guardado: los últimos cambios de la canción abierta se guardan antes */
  function infoButton(song) {
    const info = document.createElement("button");
    info.type = "button"; info.className = "btn mini pc-only"; info.textContent = "Datos CF";
    info.title = "Crear el archivo de texto para CustomsForge";
    info.setAttribute("aria-label", `Crear datos para CustomsForge de ${songName(song)}`);
    info.addEventListener("click", async () => {
      if (song.id === current?.id) await save();
      downloadInfo(song);
      setStatus(`El archivo de «${songName(song)}» se descargó y también quedó en Documentos\\Rocksmith CDLC.`);
    });
    return info;
  }

  function noteLine(song) {
    const note = document.createElement("div");
    note.className = "lib-note";
    note.textContent = song.note;
    return note;
  }

  function editButton(song) {
    const edit = document.createElement("button");
    edit.type = "button"; edit.className = "btn mini"; edit.textContent = "Editar";
    edit.title = "Cambiar el nombre o el artista, o dejar una nota; la canción no se rehace";
    edit.setAttribute("aria-label", `Editar nombre y nota de ${songName(song)}`);
    edit.setAttribute("aria-expanded", String(editing?.id === song.id));
    edit.addEventListener("click", () => {
      editing = editing?.id === song.id ? null : { id: song.id, title: song.title || songName(song), artist: song.artist || "", note: song.note || "" };
      render();
      if (editing) $("libEditTitle")?.focus();
    });
    return edit;
  }

  function editField(id, label, value, key, multiline) {
    const wrap = document.createElement("div");
    const lbl = document.createElement("label");
    lbl.className = "f"; lbl.htmlFor = id; lbl.textContent = label;
    const input = document.createElement(multiline ? "textarea" : "input");
    if (!multiline) input.type = "text";
    else { input.rows = 3; input.placeholder = "Por ejemplo: el puente va más lento, ojo con el compás 34…"; }
    input.id = id; input.value = value; input.maxLength = multiline ? 4000 : 200; input.autocomplete = "off";
    input.addEventListener("input", () => { editing[key] = input.value; });
    wrap.append(lbl, input);
    return wrap;
  }

  function editPanel(song) {
    const panel = document.createElement("div");
    panel.className = "lib-edit";
    const keep = document.createElement("button");
    keep.type = "button"; keep.className = "btn mini go-mini"; keep.textContent = "Guardar";
    keep.addEventListener("click", () => saveDetails(song, keep));
    const cancel = document.createElement("button");
    cancel.type = "button"; cancel.className = "btn mini"; cancel.textContent = "Cancelar";
    cancel.addEventListener("click", () => { editing = null; render(); });
    const buttons = document.createElement("div");
    buttons.className = "lib-edit-btns";
    buttons.append(keep, cancel);
    panel.append(
      editField("libEditTitle", "Título", editing.title, "title"),
      editField("libEditArtist", "Artista", editing.artist, "artist"),
      editField("libEditNote", "Nota", editing.note, "note", true),
      buttons);
    panel.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { editing = null; render(); }
      else if (e.key === "Enter" && (e.target.tagName === "INPUT" || (e.target.tagName === "TEXTAREA" && e.ctrlKey))) { e.preventDefault(); saveDetails(song, keep); }
    });
    return panel;
  }

  /* Solo cambia el nombre, el artista y la nota: el MIDI, el audio y los ajustes quedan como estaban */
  async function saveDetails(song, button) {
    button.disabled = true;
    try {
      const res = await fetch(`/api/songs/${song.id}/details`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: editing.title, artist: editing.artist, note: editing.note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setStatus(data.error || "No se pudo guardar.", "warn"); button.disabled = false; return; }
      editing = null;
      const saved = data.song;
      if (current?.id === saved.id) {
        // El formulario de la canción abierta también cambia, para que su guardado automático no vuelva al nombre viejo
        $("title").value = saved.title; $("artist").value = saved.artist;
        remember({ ...saved, settings: current.settings });
      } else {
        const i = songs.findIndex(s => s.id === saved.id);
        if (i >= 0) songs[i] = saved;
        render();
      }
      setStatus(`Se guardó «${songName(saved)}».`);
    } catch {
      setStatus("No se pudo guardar. ¿Se cerró MidiToDlc?", "warn");
      button.disabled = false;
    }
  }

  function render() {
    $("library").hidden = false;
    const box = $("libList");
    $("libEmpty").hidden = songs.length > 0;
    $("libTools").hidden = songs.length < 2;
    const list = sortedSongs();
    // Hay canciones pero la búsqueda no encuentra ninguna: decirlo, en vez de dejar la lista en blanco
    $("libNone").hidden = !(songs.length && !list.length);
    $("libNoneWords").textContent = $("libFilter").value.trim();
    box.replaceChildren(...list.map(song => {
      const row = document.createElement("div");
      row.className = "lib-row" + (song.id === current?.id ? " open" : "");
      const info = document.createElement("div");
      info.className = "lib-info";
      const name = document.createElement("div");
      name.className = "lib-name"; name.textContent = songName(song); name.title = songName(song);
      const sub = document.createElement("div");
      sub.className = "lib-sub"; sub.textContent = rowInfo(song);
      const badges = document.createElement("div");
      badges.className = "lib-badges";
      summary(song).instruments.forEach(n => badges.append(badge(n)));
      // El recordatorio de Estudiar tema: repaso de hoy, atrasado o canción dominada
      const review = window.Study?.reviewBadge(parse(song.settings).preview?.learn?.study);
      if (review) badges.append(badge(review.text, review.cls));
      if (song.hasLyrics) badges.append(badge("Letra", "lyrics"));
      if (song.difficulty) {
        const level = levelOf(song.difficulty);
        badges.append(badge(`Dificultad ${"●".repeat(level)}${"○".repeat(5 - level)}`, "level"));
      }
      info.append(name, sub, badges, scoreLine(song));
      if (song.note) info.append(noteLine(song));
      const open = document.createElement("button");
      open.type = "button"; open.className = "btn mini"; open.textContent = song.id === current?.id ? "Abierta" : "Abrir";
      open.disabled = song.id === current?.id;
      open.setAttribute("aria-label", `Abrir ${songName(song)}`);
      open.addEventListener("click", () => openSong(song));
      const actions = document.createElement("div");
      actions.className = "lib-actions";
      const edit = editButton(song), remove = deleteButton(song);
      actions.append(open, edit, driveButton(song), infoButton(song), remove);
      row.append(thumb(song.artName ? `/api/songs/${song.id}/files/art` : null), info, actions);
      // En el celular toda la tarjeta se toca y abre la hoja de la canción
      row.addEventListener("click", (ev) => {
        if (!TOUCH.matches || ev.target.closest("button, a, input, select, textarea, label, .lib-edit")) return;
        showSongSheet(song, { edit, remove });
      });
      if (editing?.id === song.id) row.append(editPanel(song));
      return row;
    }));
  }

  /* ---------- Hoja de la canción (celular) ---------- */
  const TOUCH = matchMedia("(pointer: coarse)");
  const OPEN_WAIT_MS = 20000, OPEN_POLL_MS = 120;
  let sheet = null;   // { song, edit, remove } de la canción que muestra la hoja

  function showSongSheet(song, buttons) {
    sheet = { song, ...buttons };
    $("songSheetTitle").textContent = songName(song);
    $("songSheetSub").textContent = rowInfo(song);
    $("songSheetMsg").textContent = "";
    sheetBusy(false);
    $("songSheet").hidden = false;
    $("songPractice").focus();
  }

  function hideSongSheet() { $("songSheet").hidden = true; sheet = null; }

  function sheetBusy(on) {
    ["songPractice", "songAcoustic", "songStudy", "songRecord", "songEdit", "songDelete"].forEach(id => { $(id).disabled = on; });
  }

  /* Abre la canción (si no está abierta) y, ya cargada, hace lo que se pidió: practicar, estudiar o grabar */
  async function runWithSong(action) {
    const song = sheet?.song;
    if (!song) return;
    const ready = () => !loading && current?.id === song.id && !$("learnOpen").disabled;
    if (!ready()) {
      sheetBusy(true);
      $("songSheetMsg").textContent = `Abriendo «${songName(song)}»…`;
      if (current?.id !== song.id) await openSong(song);
      const until = performance.now() + OPEN_WAIT_MS;
      while (!ready() && performance.now() < until) await new Promise(r => setTimeout(r, OPEN_POLL_MS));
      if (!ready()) {
        sheetBusy(false);
        $("songSheetMsg").textContent = "No se pudo abrir la canción. ¿Se cerró MidiToDlc en el PC?";
        return;
      }
    }
    hideSongSheet();
    action();
  }

  function bindSongSheet() {
    $("songSheetClose").addEventListener("click", hideSongSheet);
    $("songSheet").addEventListener("click", (ev) => { if (ev.target === $("songSheet")) hideSongSheet(); });
    $("songPractice").addEventListener("click", () => runWithSong(() => $("learnOpen").click()));
    $("songAcoustic").addEventListener("click", () => runWithSong(() => $("acousticOpen").click()));
    $("songStudy").addEventListener("click", () => runWithSong(() => $("studyOpen").click()));
    $("songRecord").addEventListener("click", () => runWithSong(() => window.Learn.openForRecording()));
    $("songEdit").addEventListener("click", () => { const b = sheet?.edit; hideSongSheet(); b?.click(); });
    $("songDelete").addEventListener("click", () => { const b = sheet?.remove; hideSongSheet(); b?.click(); });
    document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !$("songSheet").hidden) hideSongSheet(); });
  }

  /* Ordenar con fichas (celular): las mismas opciones de la lista #libSort */
  function buildSortChips() {
    $("libChips").replaceChildren(...[...$("libSort").options].map(o => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn mini"; b.dataset.value = o.value;
      b.textContent = o.value === "created" ? "Nuevas" : o.textContent;
      b.addEventListener("click", () => { $("libSort").value = o.value; $("libSort").dispatchEvent(new Event("change")); });
      return b;
    }));
    syncSortChips();
  }
  function syncSortChips() {
    [...$("libChips").children].forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === $("libSort").value)));
  }

  async function refresh() {
    songs = await (await fetch("/api/songs")).json();
    render();
  }

  function remember(song) {
    current = song;
    const i = songs.findIndex(s => s.id === song.id);
    if (i >= 0) songs[i] = song; else songs.unshift(song);
    window.Stems?.setSong(song);
    render();
  }

  /* El servidor devolvió la canción abierta con algo cambiado (por ejemplo, sus pistas separadas) */
  function songChanged(song) {
    if (current?.id === song.id) remember({ ...song, title: current.title, artist: current.artist, settings: current.settings });
  }

  /* ---------- Archivos ---------- */
  function fillInput(id, files) {
    const dt = new DataTransfer();
    files.forEach(f => dt.items.add(f));
    filling = true;
    $(id).files = dt.files;
    $(id).dispatchEvent(new Event("change"));
    filling = false;
  }

  async function fetchFile(url, name) {
    // Sin caché: el MIDI puede haber cambiado en el editor de notas con la misma dirección
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Falta el archivo ${name} en la biblioteca.`);
    // Con poco espacio libre en el disco, blob() falla en archivos grandes; arrayBuffer() usa la memoria
    return new File([await res.arrayBuffer()], name);
  }

  async function loadAsset(kind, song) {
    const name = song[ASSETS[kind].field];
    fillInput(kind, name ? [await fetchFile(`/api/songs/${song.id}/files/${kind}`, name)] : []);
    owners[kind] = song.id;
  }

  async function storeAsset(kind) {
    const file = $(kind).files[0];
    const song = current;
    setStatus(ASSETS[kind].saving);
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/songs/${song.id}/files/${kind}`, { method: "POST", body: fd });
    if (!res.ok) { setStatus(`No se pudo guardar ${file.name}.`, "warn"); return; }
    const saved = (await res.json()).song;
    owners[kind] = saved.id;
    if (current?.id === saved.id) remember(saved);
    setStatus(`Guardado en «${songName(saved)}».`);
  }

  /* Un archivo nuevo con una canción abierta puede ser para otra: lo que ya está guardado no se reemplaza sin preguntar */
  function assetPicked(kind) {
    if (filling) return;
    owners[kind] = null;
    if (kind === "art") $("artUrl").value = "";
    if (!$(kind).files.length || !current) return;
    if (!current[ASSETS[kind].field]) { storeAsset(kind); return; }
    const keep = document.createElement("button");
    keep.type = "button"; keep.className = "btn mini"; keep.textContent = "Guardarlo en esta canción";
    keep.addEventListener("click", () => storeAsset(kind));
    const text = document.createElement("span");
    text.textContent = `${ASSETS[kind].label} aún no reemplaza al de «${songName(current)}». Si es de otra canción, carga su MIDI.`;
    $("libStatus").replaceChildren(text, keep);
    $("libStatus").className = "lib-status";
  }

  /* ---------- Buscar carátula y datos ---------- */
  async function lookup() {
    const term = `${$("artist").value} ${$("title").value}`.trim();
    if (!term) { setStatus("Escribe el título o el artista para buscar.", "warn"); return; }
    $("lookup").disabled = true;
    setStatus("Buscando…");
    try {
      const { results, error } = await (await fetch(`/api/lookup?term=${encodeURIComponent(term)}`)).json();
      $("lookupList").replaceChildren(...results.map(lookupRow));
      if (error) setStatus(error, "warn");
      else if (!results.length) setStatus("No la encontré. Prueba solo con el título o corrige el artista.", "warn");
      else setStatus("Elige la versión correcta de la canción.");
    } catch {
      setStatus("No se pudo buscar. ¿Se cerró MidiToDlc?", "warn");
    } finally {
      $("lookup").disabled = false;
    }
  }

  function lookupRow(result) {
    const row = document.createElement("div");
    row.className = "lookup-row";
    const art = document.createElement("img");
    art.src = result.artUrl; art.alt = ""; art.width = 48; art.height = 48;
    const info = document.createElement("div");
    info.className = "lib-info";
    const name = document.createElement("div");
    name.className = "lib-name"; name.textContent = `${result.artist} - ${result.title}`; name.title = name.textContent;
    const sub = document.createElement("div");
    sub.className = "lib-sub"; sub.textContent = [result.album, result.year].filter(Boolean).join(" · ");
    info.append(name, sub);
    const use = document.createElement("button");
    use.type = "button"; use.className = "btn mini"; use.textContent = "Usar";
    use.setAttribute("aria-label", `Usar ${name.textContent}`);
    use.addEventListener("click", () => useLookup(result, use));
    row.append(art, info, use);
    return row;
  }

  async function useLookup(result, button) {
    button.disabled = true;
    $("title").value = result.title; $("artist").value = result.artist;
    $("album").value = result.album;
    // iTunes suele dar el año de la reedición: el que ya escribiste se respeta
    if (!$("year").value || Number($("year").value) === new Date().getFullYear()) $("year").value = result.year;
    try {
      const res = await fetch(`/api/lookup/art?url=${encodeURIComponent(result.artUrl)}`);
      if (!res.ok) throw new Error();
      fillInput("art", [new File([await res.arrayBuffer()], "portada.jpg", { type: "image/jpeg" })]);
      owners.art = null;
      $("artUrl").value = result.artUrl;
      if (current) await storeAsset("art");
      setStatus("Datos y carátula listos. Revisa el álbum y el año: pueden ser los de una reedición.");
    } catch {
      setStatus("Los datos quedaron, pero no pude traer la carátula.", "warn");
    }
    $("lookupList").replaceChildren();
    touch();
  }

  /* Si ese audio ya se separó en «Generarlo desde el audio», la canción se queda con sus pistas
     para tocarla con ellas. Si no había separación, no pasa nada */
  async function adoptSeparated(id, audioName) {
    try {
      const fd = new FormData(); fd.append("audioName", audioName);
      const res = await fetch(`/api/songs/${id}/stems/adopt`, { method: "POST", body: fd });
      if (!res.ok) return;
      const data = await res.json();
      if (data.adopted) songChanged(data.song);
    } catch { /* la canción queda igual, sin pistas: se pueden separar luego desde Pistas */ }
  }

  /* Vuelve a abrir la canción con su MIDI editado; si está sonando, espera a que se detenga */
  let reloadTimer = null;
  function reloadEdited(id) {
    clearTimeout(reloadTimer);
    if (current?.id !== id) return;
    if (window.Preview.isPlaying()) { reloadTimer = setTimeout(() => reloadEdited(id), RELOAD_WAIT_MS); return; }
    const song = songs.find(s => s.id === id);
    if (song) openSong(song);
  }
  const RELOAD_WAIT_MS = 1000;

  /* ---------- Cargar y guardar ---------- */
  /* Registra los MIDI recién leídos y deja el formulario con esa canción. Devuelve sus ajustes, si los tiene */
  async function adopt(files) {
    const previous = current;
    current = null;   // si falla, lo que venga después no se puede guardar en la canción anterior
    const fresh = (kind) => $(kind).files.length > 0 && owners[kind] === null;
    const fd = new FormData();
    files.forEach(f => fd.append("midi", f));
    const res = await fetch("/api/songs", { method: "POST", body: fd });
    if (!res.ok) throw new Error("No se pudo guardar en la biblioteca.");
    const { song, isNew } = await res.json();
    remember(song);
    const switching = previous && previous.id !== song.id;
    if (isNew && switching) resetForm(fresh("audio"));
    if (!isNew) { $("title").value = song.title; $("artist").value = song.artist; }
    // Si falla un archivo la canción se abre igual: sus ajustes no se pueden perder por eso
    const failed = [];
    const newAudio = fresh("audio") ? $("audio").files[0].name : null;
    for (const kind of Object.keys(ASSETS)) {
      try {
        if (fresh(kind)) await storeAsset(kind);
        else if (owners[kind] !== song.id) await loadAsset(kind, song);
      } catch (e) {
        failed.push(`${ASSETS[kind].label}: ${e.message}`);
      }
    }
    if (newAudio && !current?.stems?.length) await adoptSeparated(song.id, newAudio);
    if (failed.length) setStatus(`No se pudo cargar. ${failed.join(" ")}`, "warn");
    else if (notice) setStatus(notice, "warn");
    else setStatus(isNew ? `«${$("title").value || songName(current)}» quedó guardada en tu biblioteca.` : `Abierta «${songName(current)}», con tus ajustes.`);
    notice = null;
    const settings = JSON.parse(song.settings);
    return settings.arrangements ? settings : null;
  }

  /* Una canción nueva no hereda lo que se ajustó para la anterior. El título se queda si viene del audio que se acaba de elegir */
  function resetForm(keepTitle) {
    if (!keepTitle) { $("title").value = ""; $("artist").value = ""; }
    $("album").value = "Custom"; $("year").value = new Date().getFullYear(); $("bpm").value = ""; $("dd").checked = true;
    $("version").value = "1.0"; $("artUrl").value = ""; $("lookupList").replaceChildren();
    ARRS.forEach(a => {
      $("tuning-" + a.key).selectedIndex = 0;
      if ($("std-" + a.key)) $("std-" + a.key).checked = false;
    });
    $("offset").value = 0;
    $("offset").dispatchEvent(new Event("input"));
  }

  function restoreForm(saved) {
    ["album", "year", "charter", "version", "artUrl", "bpm"].forEach(id => { if (saved[id] != null) $(id).value = saved[id]; });
    $("dd").checked = saved.dd !== false;
    ARRS.forEach(a => {
      const arr = saved.arrangements[a.key];
      if (!arr) return;
      if (arr.tuning) { addCustomTuning(arr.tuning); $("tuning-" + a.key).value = arr.tuning; }
      if (arr.part) $("part-" + a.key).value = arr.part;
      $("use-" + a.key).checked = arr.on && !!$("part-" + a.key).value;
      const std = $("std-" + a.key);
      if (std) std.checked = !!arr.std;
    });
    syncArrs();
    $("offset").value = saved.offset || 0;
    $("offset").dispatchEvent(new Event("input"));
  }

  function settings() {
    return {
      offset: Number($("offset").value) || 0,
      album: $("album").value, year: $("year").value, charter: $("charter").value, version: $("version").value, artUrl: $("artUrl").value, bpm: $("bpm").value,
      dd: $("dd").checked,
      arrangements: Object.fromEntries(ARRS.map(a => [a.key, {
        on: $("use-" + a.key).checked, part: $("part-" + a.key).value, tuning: $("tuning-" + a.key).value,
        std: !!$("std-" + a.key)?.checked,
      }])),
      preview: window.Preview.getState(),
    };
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!current || !parts.length || loading) return;
    const song = { ...current, title: $("title").value.trim(), artist: $("artist").value.trim(), settings: JSON.stringify(settings()) };
    current = song;
    const i = songs.findIndex(s => s.id === song.id);
    if (i >= 0) {
      const changed = rowInfo(songs[i]) !== rowInfo(song) || songName(songs[i]) !== songName(song);
      songs[i] = song;
      if (changed) render();
    }
    // keepalive: tiene que llegar aunque se esté cerrando la página
    return fetch(`/api/songs/${song.id}/settings`, {
      method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: song.title, artist: song.artist, settings: settings() }),
    }).catch(() => setStatus("No se pudieron guardar los últimos ajustes. ¿Se cerró MidiToDlc?", "warn"));
  }

  function touch() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_DELAY_MS);
  }

  /* Mientras se carga otro MIDI el formulario está a medias: guardarlo pisaría los ajustes de la canción */
  function beforeLoad() {
    save();
    loading = true;
  }

  /* Ya está todo en su sitio: los valores por defecto del MIDI nuevo también se guardan */
  function loaded() {
    loading = false;
    touch();
    if (opening) {
      opening = false;
      $("previewBlock").scrollIntoView({ block: "start" });
    }
  }

  async function openSong(song) {
    save();
    loading = true;
    setStatus(`Abriendo «${songName(song)}»…`);
    try {
      const midis = await Promise.all(song.midiNames.map((name, i) => fetchFile(`/api/songs/${song.id}/midi/${i}`, name)));
      // Si el audio falla, adopt lo vuelve a intentar y avisa; las notas y los ajustes se abren igual
      for (const kind of Object.keys(ASSETS)) await loadAsset(kind, song).catch(() => { owners[kind] = null; fillInput(kind, []); });
      opening = true;
      fillInput("midi", midis);
    } catch (e) {
      opening = false;
      loading = false;
      setStatus(e.message, "warn");
    }
  }

  /* ---------- Canciones de Rocksmith ---------- */
  function psarcRow(entry) {
    const row = document.createElement("div");
    row.className = "lib-row psarc-row";
    const info = document.createElement("div");
    info.className = "lib-info";
    const name = document.createElement("div");
    name.className = "lib-name"; name.textContent = entry.title; name.title = entry.path;
    const sub = document.createElement("div");
    sub.className = "lib-sub";
    const minutes = `${Math.floor(entry.seconds / 60)}:${String(Math.round(entry.seconds % 60)).padStart(2, "0")}`;
    sub.textContent = [entry.artist, entry.album, entry.year || "", entry.seconds ? minutes : "", entry.hasAudio ? "" : "sin audio"].filter(Boolean).join(" · ");
    const badges = document.createElement("div");
    badges.className = "lib-badges";
    entry.arrangements.forEach(a => badges.append(badge(a)));
    if (entry.hasLyrics) badges.append(badge("Letra", "lyrics"));
    info.append(name, sub, badges);
    const open = document.createElement("button");
    open.type = "button"; open.className = "btn mini"; open.textContent = "Abrir";
    open.setAttribute("aria-label", `Abrir ${entry.title}`);
    open.addEventListener("click", () => openPsarc(entry, open));
    row.append(thumb(`/api/psarc/art?${new URLSearchParams({ path: entry.path, key: entry.key })}`), info, open);
    return row;
  }

  /* En la búsqueda solo se puede ordenar por título o artista: lo demás se sabe al abrirla */
  function sortPsarc(list) {
    const by = $("libSort").value;
    if (by !== "title" && by !== "artist") return list;
    const text = (e) => (by === "title" ? e.title : `${e.artist} ${e.title}`).toLowerCase();
    return [...list].sort((a, b) => text(a).localeCompare(text(b), "es"));
  }

  async function psarcSearch() {
    clearTimeout(psarcTimer);
    const query = new URLSearchParams({ q: $("psarcQuery").value, folder: $("psarcFolder").value });
    const data = await (await fetch(`/api/psarc?${query}`)).json();
    if (!$("psarcFolder").value) $("psarcFolder").value = data.folder;
    $("psarcList").replaceChildren(...sortPsarc(data.songs).map(psarcRow));
    if (data.error) $("psarcInfo").textContent = data.error;
    else if (data.scanning) $("psarcInfo").textContent = `Leyendo la carpeta: ${data.scanned} de ${data.total} archivos.`;
    else if (!data.count) $("psarcInfo").textContent = "No hay canciones que coincidan.";
    else $("psarcInfo").textContent = data.count > data.songs.length ? `${data.count} canciones. Se ven las primeras ${data.songs.length}: escribe para buscar.` : `${data.count} ${data.count === 1 ? "canción" : "canciones"}.`;
    if (data.scanning && $("psarcBox").open) psarcTimer = setTimeout(psarcSearch, PSARC_POLL_MS);
  }

  async function openPsarc(entry, button) {
    button.disabled = true;
    button.textContent = "Abriendo…";
    setStatus(`Sacando las notas y el audio de «${entry.title}»…`);
    try {
      const res = await fetch("/api/psarc/open", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: entry.path, key: entry.key }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo abrir la canción.");
      if (data.audioError) notice = `«${entry.title}» se abrió sin audio: ${data.audioError}.`;
      await openSong(data.song);
    } catch (e) {
      setStatus(`No se pudo abrir «${entry.title}». ${e.message}`, "warn");
    }
    button.disabled = false;
    button.textContent = "Abrir";
  }

  /* Guarda una copia en otro tono (-1 = medio tono abajo) y la abre: suena solo el sintetizador */
  async function transpose(semitones) {
    if (!current) { setStatus("Primero abre o guarda la canción en la biblioteca.", "warn"); return; }
    await save();
    setStatus("Creando la copia en el tono nuevo…");
    try {
      const res = await fetch(`/api/songs/${current.id}/transpose?semitones=${semitones}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo cambiar el tono.");
      await refresh();
      notice = `${data.isNew ? "Se guardó" : "Ya tenías"} «${songName(data.song)}»: suena solo el sintetizador, porque el audio original sigue en el tono de antes.`;
      await openSong(data.song);
    } catch (e) {
      setStatus(`No se pudo cambiar el tono. ${e.message}`, "warn");
    }
  }

  function markAudioFresh() { owners.audio = null; }
  const isFilling = () => filling;

  function init() {
    Object.keys(ASSETS).forEach(kind => $(kind).addEventListener("change", () => assetPicked(kind)));
    $("lookup").addEventListener("click", lookup);
    // Casi todo se cambia con un clic o en un campo; las notas siguientes solo se guardan si ya hay una canción
    ["input", "change", "click"].forEach(ev => $("form").addEventListener(ev, touch));
    $("offset").addEventListener("input", touch);
    setInterval(() => { if (window.Preview.isPlaying()) touch(); }, PLAYING_SAVE_MS);
    window.addEventListener("pagehide", save);
    // El editor de notas (otra pestaña) guardó cambios en el MIDI: si es la canción abierta, se vuelve a leer
    window.addEventListener("storage", (ev) => {
      if (ev.key !== "midiEdited" || !ev.newValue) return;
      let edited = null;
      try { edited = JSON.parse(ev.newValue).song; } catch { return; }
      reloadEdited(edited);
    });
    $("libNew").addEventListener("click", () => { save(); location.reload(); });
    try { $("libSort").value = localStorage.getItem(SORT_KEY) || "recent"; } catch {}
    if (!$("libSort").value) $("libSort").value = "recent";
    buildSortChips();
    bindSongSheet();
    $("libSort").addEventListener("change", () => {
      syncSortChips();
      try { localStorage.setItem(SORT_KEY, $("libSort").value); } catch {}
      render();
      if ($("psarcBox").open) psarcSearch().catch(() => {});
    });
    $("libFilter").addEventListener("input", render);
    $("libNoneClear").addEventListener("click", () => { $("libFilter").value = ""; render(); $("libFilter").focus(); });
    refresh().catch(() => setStatus("No se pudo leer la biblioteca.", "warn"));
    const search = () => psarcSearch().catch(() => { $("psarcInfo").textContent = "No se pudo buscar. ¿Se cerró MidiToDlc?"; });
    $("psarcBox").addEventListener("toggle", () => { if ($("psarcBox").open) search(); });
    $("psarcFolder").addEventListener("change", search);
    let typing = null;
    $("psarcQuery").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(search, PSARC_TYPING_MS); });
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return { refresh, adopt, restoreForm, beforeLoad, loaded, markAudioFresh, isFilling, touch, transpose, songChanged, save, currentId: () => current?.id ?? null,
    openById: (id) => { const s = songs.find(x => x.id === id); return s ? openSong(s) : Promise.resolve(); } };
})();
