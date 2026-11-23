/* Pistas separadas (voz, bajo, batería…) hechas con StemKit, Moises o similar: se guardan con la canción
   y suenan en lugar del audio original, cada una con su volumen. */
window.Stems = (() => {
  const KINDS = [
    ["Voz", /voc|voz|voice|sing|vox/i],
    ["Bajo", /bass|bajo/i],
    ["Batería", /drum|bater|perc/i],
    ["Guitarra", /guit/i],
    ["Piano", /piano|key|tecl/i],
    ["Otros", /other|otro|rest|inst|accomp/i],
  ];
  const BASS = "Bajo";
  const LENGTH_WARN_S = 1.5;   // más diferencia que esto con el audio original: probablemente es otra versión
  const DEFAULT_VOL = 100;

  const $ = (id) => document.getElementById(id);
  let song = null;    // { id, stems: [nombres de archivo] }
  let mix = [];       // { name, vol, muted }, una por pista y en el mismo orden

  const guessName = (file) => (KINDS.find(([, re]) => re.test(file)) || ["Otros"])[0];
  const fileOf = (i) => song.stems[i];
  const freshMix = () => song.stems.map(file => ({ name: guessName(file), vol: DEFAULT_VOL, muted: false, solo: false }));
  const isBass = (m) => m.name.trim().toLowerCase() === BASS.toLowerCase();

  /* Con alguna en solo suenan solo esas (aunque estén silenciadas, como en una consola); si no, todas menos las silenciadas */
  const anySolo = () => mix.some(m => m.solo);
  const audible = (m) => anySolo() ? m.solo : !m.muted;

  function apply() {
    mix.forEach((m, i) => window.Preview.setStemLevel(i, audible(m) ? m.vol / 100 : 0));
    document.querySelectorAll("[data-stem-row]").forEach(row => row.classList.toggle("silent", !audible(mix[row.dataset.stemRow])));
  }

  /* ---------- Lista de la ficha: nombre de cada pista ---------- */
  function renderList() {
    const has = !!song?.stems.length;
    $("stemsBox").hidden = !song;
    $("stemsRemove").hidden = !has;
    $("stemsImportText").textContent = has ? "Importar otras pistas" : "Importar pistas separadas";
    $("stemsSeparate").hidden = !song?.hasAudio;
    $("stemsSeparate").textContent = has ? "Volver a separar el audio" : "Separar el audio de esta canción";
    $("stemsList").replaceChildren(...(has ? mix.map((m, i) => {
      const row = document.createElement("div");
      row.className = "stem-row";
      const name = document.createElement("input");
      name.type = "text"; name.value = m.name; name.setAttribute("list", "stemKinds");
      name.setAttribute("aria-label", `Nombre de la pista ${fileOf(i)}`);
      name.addEventListener("change", () => {
        mix[i].name = name.value.trim() || guessName(fileOf(i));
        name.value = mix[i].name;
        renderMixers();
        window.Library.touch();
      });
      const file = document.createElement("span");
      file.className = "stem-file"; file.textContent = fileOf(i); file.title = fileOf(i);
      row.append(name, file);
      return row;
    }) : []));
  }

  /* ---------- Mezclador: en la vista previa y en Aprende la canción ---------- */
  function renderMixers() {
    const has = !!song?.stems.length;
    $("pvStemMix").hidden = !has;
    $("lnStemsBox").hidden = !has;
    ["pvStemMix", "lnStemMix"].forEach(id => $(id).replaceChildren(...(has ? mixerRows() : [])));
    syncBassButtons();
  }

  function mixerRows() {
    const rows = mix.map((m, i) => {
      const row = document.createElement("div");
      row.className = "stem-mix-row"; row.dataset.stemRow = i;
      const label = document.createElement("span");
      label.className = "stem-mix-name"; label.textContent = m.name; label.title = fileOf(i);
      const vol = document.createElement("input");
      vol.type = "range"; vol.min = 0; vol.max = 100; vol.value = m.vol; vol.dataset.stemVol = i;
      vol.setAttribute("aria-label", `Volumen de ${m.name}`);
      vol.addEventListener("input", () => setVol(i, Number(vol.value), vol));
      const mute = document.createElement("button");
      mute.type = "button"; mute.className = "btn mini stem-mute"; mute.textContent = "M"; mute.dataset.stemMute = i;
      mute.title = `Silenciar ${m.name}`;
      mute.setAttribute("aria-label", `Silenciar ${m.name}`);
      mute.setAttribute("aria-pressed", String(m.muted));
      mute.addEventListener("click", () => setMuted(i, !mix[i].muted));
      const solo = document.createElement("button");
      solo.type = "button"; solo.className = "btn mini stem-solo"; solo.textContent = "S"; solo.dataset.stemSolo = i;
      solo.title = `Escuchar solo ${m.name} (puedes marcar varias)`;
      solo.setAttribute("aria-label", `Solo ${m.name}`);
      solo.setAttribute("aria-pressed", String(!!m.solo));
      solo.addEventListener("click", () => setSolo(i, !mix[i].solo));
      row.append(label, vol, solo, mute);
      return row;
    });
    const bass = document.createElement("button");
    bass.type = "button"; bass.className = "btn mini stem-no-bass"; bass.dataset.stemNoBass = "";
    bass.textContent = "Sin bajo original";
    bass.title = "Silencia la pista del bajo para tocarla tú";
    bass.addEventListener("click", toggleBass);
    return [...rows, bass];
  }

  function setVol(i, value, from) {
    mix[i].vol = value;
    document.querySelectorAll(`[data-stem-vol="${i}"]`).forEach(x => { if (x !== from) x.value = value; });
    syncBuild();
    apply();
    window.Library.touch();
  }

  function setMuted(i, muted) {
    mix[i].muted = muted;
    document.querySelectorAll(`[data-stem-mute="${i}"]`).forEach(b => b.setAttribute("aria-pressed", String(muted)));
    syncBassButtons();
    apply();
    window.Library.touch();
  }

  function setSolo(i, on) {
    mix[i].solo = on;
    document.querySelectorAll(`[data-stem-solo="${i}"]`).forEach(b => b.setAttribute("aria-pressed", String(on)));
    syncBassButtons();
    apply();
    window.Library.touch();
  }

  /* El atajo deja el bajo en silencio; si ya lo está, lo vuelve a poner */
  function toggleBass() {
    const basses = mix.map((m, i) => [m, i]).filter(([m]) => isBass(m));
    if (!basses.length) return;
    const silent = basses.every(([m]) => m.muted);
    basses.forEach(([, i]) => setMuted(i, !silent));
  }

  /* Qué cambia la mezcla respecto del original: "sin Bajo, Voz al 40 %" */
  function mixSummary() {
    if (anySolo()) return `solo ${mix.filter(m => m.solo).map(m => m.vol < 100 ? `${m.name} al ${m.vol} %` : m.name).join(", ")}`;
    const parts = mix.filter(m => m.muted || m.vol === 0).map(m => `sin ${m.name}`)
      .concat(mix.filter(m => !m.muted && m.vol > 0 && m.vol < 100).map(m => `${m.name} al ${m.vol} %`));
    return parts.length ? parts.join(", ") : "todas las pistas a volumen completo";
  }

  function syncBuild() {
    const has = !!song?.stems.length;
    $("stemsBuildLabel").hidden = !has;
    if (has) $("stemsBuildText").textContent = `Crear con mi mezcla de pistas (${mixSummary()})`;
  }

  function syncBassButtons() {
    syncBuild();
    const basses = mix.filter(isBass);
    const on = basses.length > 0 && basses.every(m => m.muted);
    document.querySelectorAll("[data-stem-no-bass]").forEach(b => {
      b.setAttribute("aria-pressed", String(on));
      b.disabled = !basses.length;
      b.title = basses.length ? "Silencia la pista del bajo para tocarla tú" : "Ninguna pista se llama «Bajo»: corrige el nombre en la ficha de la canción";
    });
  }

  function setInfo(text, kind) {
    $("stemsInfo").textContent = text;
    $("stemsInfo").className = "stems-info" + (kind ? " " + kind : "");
  }

  /* ---------- Importar y quitar ---------- */
  function mediaDuration(file) {
    return new Promise(resolve => {
      const url = URL.createObjectURL(file);
      const a = new Audio();
      const done = (d) => { URL.revokeObjectURL(url); resolve(Number.isFinite(d) ? d : null); };
      a.preload = "metadata";
      a.onloadedmetadata = () => done(a.duration);
      a.onerror = () => done(null);
      a.src = url;
    });
  }

  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

  /* Se alinean todas al inicio: si alguna dura bastante distinto del audio original, se avisa */
  async function lengthWarning(files) {
    const original = $("audio").files[0];
    const base = original ? await mediaDuration(original) : null;
    const lengths = await Promise.all(files.map(mediaDuration));
    const known = lengths.filter(d => d != null);
    const ref = base ?? (known.length ? Math.max(...known) : null);
    if (ref == null) return "";
    const off = files.map((f, i) => [f.name, lengths[i]]).filter(([, d]) => d != null && Math.abs(d - ref) > LENGTH_WARN_S);
    if (!off.length) return "";
    const which = off.map(([n, d]) => `${n} (${clock(d)})`).join(", ");
    return ` Ojo: ${which} no dura${off.length > 1 ? "n" : ""} lo mismo que ${base != null ? "el audio original" : "las demás"} (${clock(ref)}). Todas empiezan juntas al inicio; si no suenan a la par, quizá sean de otra versión de la canción.`;
  }

  async function importFiles() {
    const files = [...$("stemsFiles").files];
    $("stemsFiles").value = "";
    if (!files.length || !song) return;
    const bad = files.filter(f => !/\.(wav|mp3|ogg|flac)$/i.test(f.name));
    if (bad.length) { setInfo(`Solo wav, mp3, ogg o flac: ${bad.map(f => f.name).join(", ")} no sirve.`, "warn"); return; }
    setInfo(`Guardando ${files.length} ${files.length === 1 ? "pista" : "pistas"}…`);
    $("stemsImport").classList.add("busy");
    try {
      const warning = await lengthWarning(files);
      const fd = new FormData();
      files.forEach(f => fd.append("file", f));
      const res = await fetch(`/api/songs/${song.id}/stems`, { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudieron guardar las pistas.");
      song = null;   // así se vuelven a cargar aunque los archivos se llamen igual que antes
      window.Library.songChanged(data.song);
      window.Library.touch();
      setInfo(`Listo: al reproducir suenan estas ${files.length} pistas en lugar del audio original. Revisa que cada una tenga bien su nombre.${warning}`, warning ? "warn" : undefined);
    } catch (e) {
      setInfo(e.message || "No se pudieron guardar las pistas. ¿Se cerró MidiToDlc?", "warn");
    } finally {
      $("stemsImport").classList.remove("busy");
    }
  }

  /* Demucs sobre el audio guardado de la canción: el del DLC si se abrió desde Rocksmith */
  async function separateAudio() {
    if (!song?.hasAudio) return;
    const id = song.id;
    const button = $("stemsSeparate");
    button.disabled = true; $("stemsImport").classList.add("busy");
    const started = Date.now();
    const tick = () => setInfo(`Separando el audio de la canción en pistas… ${clock((Date.now() - started) / 1000)}. Tarda unos minutos; puedes seguir usando la página.`);
    tick();
    const timer = setInterval(tick, 1000);
    try {
      const res = await fetch(`/api/songs/${id}/stems/separate`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo separar el audio.");
      clearInterval(timer);
      if (song?.id === id) {
        song = null;   // así se vuelven a cargar aunque los archivos se llamen igual que antes
        window.Library.songChanged(data.song);
        window.Library.touch();
        setInfo(`Listo: ${data.song.stems.length} pistas sacadas del audio de la canción. Ya suenan en lugar del audio original.`);
      }
    } catch (e) {
      clearInterval(timer);
      if (song?.id === id) setInfo(e.message || "No se pudo separar el audio. ¿Se cerró MidiToDlc?", "warn");
    } finally {
      button.disabled = false; $("stemsImport").classList.remove("busy");
    }
  }

  async function removeAll() {
    if (!song) return;
    try {
      const res = await fetch(`/api/songs/${song.id}/stems`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      window.Library.songChanged((await res.json()).song);
      window.Library.touch();
      setInfo("Se quitaron las pistas: vuelve a sonar el audio original.");
    } catch {
      setInfo("No se pudieron quitar las pistas. ¿Se cerró MidiToDlc?", "warn");
    }
  }

  /* ---------- Lo que usan la biblioteca y la vista previa ---------- */
  function setSong(next) {
    const key = (s) => s ? `${s.id}|${!!(s.hasAudio ?? s.audioName)}|${(s.stems || []).join("|")}` : "";
    if (song && key(next) === key(song)) return;
    if (!next || next.id !== song?.id) setInfo("");
    song = next ? { id: next.id, stems: next.stems || [], hasAudio: !!next.audioName } : null;
    mix = song ? freshMix() : [];
    window.Preview.setStems(song ? song.stems.map((_, i) => `/api/songs/${song.id}/stems/${i}`) : []);
    renderList(); renderMixers(); apply();
  }

  /* Lo guardado se aplica por orden; si cambió la cantidad de pistas, las nuevas toman el nombre del archivo.
     Antes se guardaba solo la lista de pistas; ahora también si la canción se crea con la mezcla */
  function setState(saved) {
    if (!song) return;
    const tracks = Array.isArray(saved) ? saved : saved?.tracks;
    // Cada pista guarda su archivo: si las pistas cambiaron, un nombre viejo no cae en otra pista
    const byFile = Array.isArray(tracks) && tracks.every(t => t?.file);
    mix = freshMix().map((m, i) => {
      const s = !Array.isArray(tracks) ? null : byFile ? tracks.find(t => t.file === fileOf(i)) : tracks.length === song.stems.length ? tracks[i] : null;
      return s ? { name: String(s.name || m.name), vol: Number.isFinite(s.vol) ? s.vol : DEFAULT_VOL, muted: !!s.muted, solo: !!s.solo } : m;
    });
    $("stemsBuild").checked = !Array.isArray(saved) && !!saved?.build;
    renderList(); renderMixers(); apply();
  }

  const getState = () => song?.stems.length ? { tracks: mix.map((m, i) => ({ ...m, file: fileOf(i) })), build: $("stemsBuild").checked } : undefined;

  /* ---------- Crear la canción con la mezcla ---------- */
  const WAV_HEADER = 44;
  const PEAK_LIMIT = 0.99;   // si la suma se pasa, se baja todo un poco en lugar de saturar

  function toWav(buffer) {
    const channels = [0, 1].map(c => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)));
    let peak = 0;
    channels.forEach(data => { for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i])); });
    const scale = peak > PEAK_LIMIT ? PEAK_LIMIT / peak : 1;
    const frames = buffer.length, bytes = frames * 4;
    const view = new DataView(new ArrayBuffer(WAV_HEADER + bytes));
    const text = (at, s) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
    text(0, "RIFF"); view.setUint32(4, 36 + bytes, true); text(8, "WAVE");
    text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
    view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * 4, true);
    view.setUint16(32, 4, true); view.setUint16(34, 16, true);
    text(36, "data"); view.setUint32(40, bytes, true);
    let at = WAV_HEADER;
    for (let i = 0; i < frames; i++) {
      for (const data of channels) {
        const v = Math.max(-1, Math.min(1, data[i] * scale));
        view.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true);
        at += 2;
      }
    }
    return view.buffer;
  }

  /* El audio para "Crear canción": la mezcla, si se eligió; si no, null y se usa el audio original */
  async function buildAudio(title) {
    if (!song?.stems.length || !$("stemsBuild").checked) return null;
    const rendered = await window.Preview.renderStemMix();
    const name = `${(title || "cancion").replace(/[\\/:*?"<>|]+/g, "_")} (mezcla).wav`;
    return new File([toWav(rendered)], name, { type: "audio/wav" });
  }

  function init() {
    $("stemsFiles").addEventListener("change", importFiles);
    $("stemsRemove").addEventListener("click", removeAll);
    $("stemsSeparate").addEventListener("click", separateAudio);
    $("stemsBuild").addEventListener("change", () => window.Library.touch());
    const list = document.createElement("datalist");
    list.id = "stemKinds";
    KINDS.forEach(([name]) => { const o = document.createElement("option"); o.value = name; list.append(o); });
    document.body.append(list);
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return { setSong, setState, getState, buildAudio, mixSummary };
})();
