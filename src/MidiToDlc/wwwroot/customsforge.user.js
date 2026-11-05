// ==UserScript==
// @name         MidiToDlc: rellenar CustomsForge
// @namespace    midi-to-dlc
// @version      1.1
// @description  Rellena el formulario de subida de CustomsForge con el archivo de texto de MidiToDlc. No acepta las normas ni publica: eso lo haces tú.
// @match        https://ignition4.customsforge.com/*
// @grant        none
// ==/UserScript==

(() => {
  const PANEL_ID = "midi-to-dlc-panel";
  const FIELD_DELAY_MS = 60;
  const TEXT_FIELDS = {
    "Artist": "artist",
    "Song title": "title",
    "Album": "album",
    "Album art URL": "album_art_url",
    "Year": "year",
    "Version": "version",
    "Duration": "duration",
    "Music video URL": "music_video_url",
    "Playthrough video URL": "playthrough_url",
    "Spotify URL": "spotify_url",
    "Windows download": "file_pc_link",
    "Mac download": "file_mac_link",
  };
  const SELECT_FIELDS = {
    "Audio type": "audio_type",
    "Lead": "arrangement-lead",
    "Alt Lead": "arrangement-alt_lead",
    "Rhythm": "arrangement-rhythm",
    "Alt Rhythm": "arrangement-alt_rhythm",
    "Bass": "arrangement-bass",
    "Alt Bass": "arrangement-alt_bass",
    "Lyrics": "has_lyrics",
  };
  const MAX_SUBGENRES = 6;
  const REQUIRED = ["Artist", "Song title", "Album", "Album art URL", "Year", "Version", "Duration", "Windows download"];

  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  function parse(text) {
    const values = {};
    const lines = text.replace(/^﻿/, "").split(/\r?\n/);
    const notesAt = lines.findIndex(l => /^Notes:/.test(l));
    (notesAt < 0 ? lines : lines.slice(0, notesAt)).forEach(line => {
      const at = line.indexOf(":");
      if (line.startsWith("#") || at < 0) return;
      values[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    });
    if (notesAt >= 0) values.Notes = [lines[notesAt].slice("Notes:".length), ...lines.slice(notesAt + 1)].join("\n").trim();
    return values;
  }

  const list = (text) => (text || "").split(";").map(s => s.trim().toLowerCase()).filter(Boolean);

  /* Etiquetas y requisitos de instrumento: casillas con el nombre en la primera línea */
  function tick(names) {
    const wanted = new Set(names);
    const done = [];
    document.querySelectorAll("input[type=checkbox]").forEach(box => {
      const name = (box.closest("label")?.innerText || "").split("\n")[0].trim();
      if (!wanted.has(name.toLowerCase()) || !writable(box)) return;
      if (!box.checked) box.click();
      if (box.checked) done.push(name);
    });
    return done;
  }

  /* El archivo trae candidatos: se usan los que existan en la lista de la página, en ese orden */
  function pickSubgenres(names) {
    let box = document.querySelector('input[placeholder="Search subgenres"]');
    while (box && !box.hasAttribute("x-data")) box = box.parentElement;
    if (!box) return [];
    const data = window.Alpine.$data(box);
    const matches = names
      .map(name => data.options.find(o => o.name.toLowerCase() === name))
      .filter(Boolean)
      .slice(0, MAX_SUBGENRES);
    const chosen = (option) => [...(data.subgenres || [])].some(s => s == option.id || s?.id == option.id || s?.name === option.name);
    matches.forEach(option => { if (!chosen(option)) data.toggleSubgenre(option); });
    return matches.filter(chosen).map(o => o.name);
  }

  function searchLinks(values) {
    const term = encodeURIComponent(`${values.Artist || ""} ${values["Song title"] || ""}`.trim());
    const links = document.createElement("div");
    links.style.cssText = "margin-top:8px;display:flex;gap:12px;";
    [["Buscar video en YouTube", `https://www.youtube.com/results?search_query=${term}`],
     ["Buscar en Spotify", `https://open.spotify.com/search/${term}`]].forEach(([text, href]) => {
      const a = document.createElement("a");
      a.textContent = text; a.href = href; a.target = "_blank"; a.rel = "noopener";
      a.style.color = "#e0a526";
      links.append(a);
    });
    return links;
  }

  function setValue(element, value) {
    element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    element.dispatchEvent(new FocusEvent("blur"));
  }

  /* Al importar el .rs2dlc la página bloquea los campos que llenó: esos mandan sobre el archivo */
  const writable = (element) => element && !element.disabled && !element.readOnly;

  /* Los campos vacíos del archivo no borran lo que ya esté escrito en la página */
  async function fill(values) {
    const problems = [];
    for (const [key, id] of Object.entries(TEXT_FIELDS)) {
      const element = document.getElementById(id);
      if (values[key] && writable(element)) { setValue(element, values[key]); await wait(FIELD_DELAY_MS); }
    }
    for (const [key, id] of Object.entries(SELECT_FIELDS)) {
      const element = document.getElementById(id);
      if (!values[key] || !writable(element)) continue;
      const wanted = values[key].toLowerCase();
      const option = [...element.options].find(o => o.text.trim().toLowerCase() === wanted);
      if (option) { setValue(element, option.value); await wait(FIELD_DELAY_MS); }
      else problems.push(`${key}: no existe «${values[key]}» en la lista`);
    }
    const notes = document.querySelector('textarea[placeholder="Add your notes here"]');
    if (values.Notes && notes) setValue(notes, values.Notes);
    await wait(FIELD_DELAY_MS);
    const subgenres = pickSubgenres(list(values.Subgenres));
    if (!subgenres.length) problems.push("Falta: subgénero");
    const ticked = tick([...list(values.Tags), ...list(values.Instruments)]);
    problems.push(...[...subgenres, ...ticked].map(name => `Marcado: ${name}`));
    await wait(FIELD_DELAY_MS);
    REQUIRED.forEach(key => {
      if (!document.getElementById(TEXT_FIELDS[key])?.value) problems.push(`Falta: ${key}`);
    });
    return problems;
  }

  function mount() {
    const present = document.getElementById(PANEL_ID);
    if (!location.pathname.startsWith("/cdlc/create")) { present?.remove(); return; }
    if (present) return;

    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:99999;width:300px;max-width:calc(100vw - 32px);padding:12px;border-radius:6px;background:#1b1f27;color:#f2f2f2;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.45);";
    const title = document.createElement("b");
    title.textContent = "MidiToDlc";
    const file = document.createElement("input");
    file.type = "file"; file.accept = ".txt"; file.style.cssText = "display:block;width:100%;margin:8px 0;";
    const area = document.createElement("textarea");
    area.placeholder = "O pega aquí el texto del archivo";
    area.rows = 3; area.style.cssText = "display:block;width:100%;box-sizing:border-box;margin-bottom:8px;color:#111;background:#fff;";
    const button = document.createElement("button");
    button.type = "button"; button.textContent = "Rellenar formulario";
    button.style.cssText = "padding:6px 10px;border:0;border-radius:4px;background:#e0a526;color:#111;font-weight:600;cursor:pointer;";
    const message = document.createElement("div");
    message.style.cssText = "margin-top:8px;white-space:pre-line;";

    file.addEventListener("change", async () => {
      if (file.files[0]) area.value = await file.files[0].text();
    });
    button.addEventListener("click", async () => {
      if (!area.value.trim()) { message.textContent = "Elige el archivo .txt o pega su texto."; return; }
      button.disabled = true;
      const values = parse(area.value);
      const problems = await fill(values);
      button.disabled = false;
      message.textContent = problems.join("\n") + "\n\nRevisa todo, acepta las normas y publica tú.";
      message.append(searchLinks(values));
    });

    panel.append(title, file, area, button, message);
    document.body.append(panel);
  }

  mount();
  // La página puede cambiar de sección sin recargarse
  document.addEventListener("livewire:navigated", mount);
})();
