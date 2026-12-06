/* Editor de notas: una pista del MIDI de una canción de la biblioteca, encima de lo que suena en su pista separada.
   Se escucha la pista y las notas juntas, y las notas que no suenan de verdad se marcan para borrarlas.
   El tiempo es el del audio: una nota suena en su inicio + el desfase de la canción. */
(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const songId = params.get("song"), midiIndex = Number(params.get("midi") || 0), partId = params.get("part");

  const NAMES = ["Do", "Do#", "Re", "Mib", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "Sib", "Si"];
  const noteName = (p) => NAMES[p % 12] + (Math.floor(p / 12) - 1);
  const STEM_NAMES = { vocals: "Voz", guitar: "Guitarra", bass: "Bajo", drums: "Batería", piano: "Piano", other: "Otros" };
  const KEYS_W = 52, RULER_H = 26, LOOKAHEAD_S = 0.3, SCHEDULE_MS = 60;
  const MIN_ZOOM = 20, MAX_ZOOM = 1200;   // píxeles por segundo
  const css = getComputedStyle(document.documentElement);
  const C = Object.fromEntries(["ground", "panel", "panel-2", "line", "line-strong", "ink", "ink-2", "ink-3", "go", "bad", "note", "ok"]
    .map(n => [n, css.getPropertyValue("--" + n).trim()]));

  let song = null, part = null, offsetS = 0, beats = [];
  let notes = [];                 // { ms, dur, pitch, vel, start, end, gone }
  let history = [];               // índices marcados, en orden, para deshacer
  let lowPitch = 28, highPitch = 60;
  let zoom = 120, viewStart = 0, duration = 1;
  let ctx = null, stemGain = null, midiGain = null, buffer = null, bufferUrl = null, source = null, synthReady = false;
  const track = { name: "", program: null, bass: false, drum: false };
  let playing = false, startCtx = 0, startPos = 0, pausedPos = 0, nextNote = 0, timer = null, raf = null;
  let hover = -1;

  const status = (text, kind = "") => { $("status").textContent = text; $("status").className = kind; };
  const fail = (text) => { $("msg").textContent = text; $("msg").hidden = false; $("who").textContent = ""; };
  const position = () => playing ? startPos + (ctx.currentTime - startCtx) : pausedPos;
  const fmt = (s) => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`; };
  const marked = () => notes.filter(n => n.gone).length;

  /* ---------- Carga ---------- */
  async function load() {
    if (!songId || !partId) { fail("Abre el editor con doble clic en una pista del visor de MIDI."); return; }
    const list = await (await fetch("/api/songs")).json();
    song = list.find(s => s.id === songId);
    if (!song) { fail("Esa canción ya no está en la biblioteca."); return; }
    // El desfase llega en la dirección: el de la app puede ser más nuevo que el guardado
    const given = params.get("offset");
    if (given != null && Number.isFinite(Number(given))) offsetS = Number(given) / 1000;
    else try { offsetS = (Number(JSON.parse(song.settings).offset) || 0) / 1000; } catch { offsetS = 0; }
    await loadNotes();
    if (!part) return;
    fillStems();
    const edit = await fetch(`/api/songs/${songId}/midi/${midiIndex}/edit`, { cache: "no-store" }).then(r => r.json()).catch(() => ({}));
    $("restore").hidden = !edit.edited;
    const at = Number(params.get("t"));
    if (at > 0) { pausedPos = at; viewStart = Math.max(0, at - 2); }
    $("play").disabled = false;
    draw();
  }

  /* Las notas salen del mismo lector que usa el visor, para que los tiempos coincidan con los de la canción */
  async function loadNotes() {
    // Sin caché: después de guardar, la misma dirección trae el MIDI nuevo
    const blob = await (await fetch(`/api/songs/${songId}/midi/${midiIndex}`, { cache: "no-store" })).blob();
    const fd = new FormData();
    fd.append("midi", new File([blob], song.midiNames[midiIndex] || "cancion.mid"));
    const res = await fetch("/api/tracks", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) { fail(data.error || "No pude leer el MIDI."); return; }
    part = data[0].parts.find(p => p.id === partId) || data[0].drums.find(p => p.id === partId);
    if (!part) {
      pause();
      notes = []; history = [];
      $("play").disabled = $("save").disabled = $("undo").disabled = true;
      fail("Esa pista ya no tiene notas en el MIDI. Si no era eso lo que querías, usa «Volver al MIDI original».");
      return;
    }
    beats = data[0].beats;
    Object.assign(track, { name: part.name, program: part.program, bass: part.looksLikeBass });
    notes = part.events.map(([ms, dur, pitch, vel]) => ({ ms, dur, pitch, vel, start: ms / 1000 + offsetS, end: (ms + Math.max(dur, 30)) / 1000 + offsetS, gone: false }));
    history = [];
    lowPitch = Math.max(0, part.minPitch - 2);
    highPitch = Math.min(127, part.maxPitch + 2);
    duration = Math.max(1, ...notes.map(n => n.end)) + 2;
    $("who").textContent = `${song.artist ? song.artist + " – " : ""}${song.title} · ${part.name} · ${notes.length} notas`;
    document.title = `${part.name} · Editor de notas`;
    updateButtons();
  }

  function fillStems() {
    const options = song.stems.map((name, i) => {
      const key = name.replace(/\.[^.]+$/, "");
      return { value: `/api/songs/${songId}/stems/${i}`, label: STEM_NAMES[key] || key, key };
    });
    if (song.audioName) options.push({ value: `/api/songs/${songId}/files/audio`, label: "Canción completa", key: "audio" });
    options.push({ value: "", label: "Nada (solo las notas)", key: "none" });
    $("stem").replaceChildren(...options.map(o => new Option(o.label, o.value)));
    const want = part.looksLikeBass || /baj|bass/i.test(part.name) ? "bass" : "guitar";
    const pick = options.find(o => o.key === want) || options[0];
    $("stem").value = pick.value;
    if (!song.stems.length) status("Esta canción no tiene pistas separadas: se oye la canción completa. Sepáralas desde «Pistas separadas» para oír solo el instrumento.", "warn");
  }

  /* ---------- Sonido ---------- */
  async function ensureAudio() {
    if (!ctx) {
      ctx = new AudioContext();
      stemGain = ctx.createGain(); stemGain.connect(ctx.destination);
      midiGain = ctx.createGain(); midiGain.connect(ctx.destination);
      applyVolumes();
      window.Sampler.setTracks([track]);
      window.Sampler.load(ctx, midiGain).then(() => { synthReady = true; }).catch(() => status("No cargó el banco de sonidos: las notas suenan con un tono simple.", "warn"));
    }
    if (ctx.state === "suspended") await ctx.resume();
    const url = $("stem").value;
    if (url && url !== bufferUrl) {
      status("Cargando la pista…");
      const data = await (await fetch(url)).arrayBuffer();
      const decoded = await ctx.decodeAudioData(data);
      // Si mientras cargaba se eligió otra pista, se carga esa
      if ($("stem").value !== url) return ensureAudio();
      buffer = decoded;
      bufferUrl = url;
      duration = Math.max(duration, buffer.duration);
      status("Clic en una nota para marcarla para borrar. Clic en un espacio vacío para ir a ese momento.");
    }
    if (!url) { buffer = null; bufferUrl = null; }
  }

  const muted = (id) => $(id).getAttribute("aria-pressed") === "true";

  function applyVolumes() {
    if (!stemGain) return;
    stemGain.gain.value = muted("muteStem") ? 0 : Number($("stemVol").value) / 100;
    midiGain.gain.value = muted("muteMidi") ? 0 : Number($("midiVol").value) / 100;
  }

  /* Para comparar a oído: callar la pista para oír solo las notas, o al revés */
  function toggleMute(id) {
    $(id).setAttribute("aria-pressed", String(!muted(id)));
    applyVolumes();
    const stem = muted("muteStem"), midi = muted("muteMidi");
    status(stem && midi ? "Todo en silencio." : stem ? "Solo se oyen las notas del MIDI." : midi ? "Solo se oye la pista." : "Se oyen la pista y las notas.");
  }

  /* Un tono simple mientras carga el banco de sonidos (o si no carga) */
  function beep(at, dur, pitch, vel) {
    const osc = ctx.createOscillator(), env = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (pitch - 69) / 12);
    const peak = 0.25 * vel / 127;
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, at + Math.max(0.08, dur));
    osc.connect(env); env.connect(midiGain);
    osc.start(at); osc.stop(at + dur + 0.05);
    beeps.add(osc);
    osc.onended = () => beeps.delete(osc);
  }

  const beeps = new Set();   // tonos simples ya programados: se cortan al pausar o saltar
  function silenceBeeps() {
    beeps.forEach(osc => { try { osc.stop(); } catch {} });
    beeps.clear();
  }

  function schedule() {
    const now = position(), until = now + LOOKAHEAD_S;
    while (nextNote < notes.length && notes[nextNote].start < until) {
      const n = notes[nextNote++];
      if (n.gone || n.start < now - 0.05) continue;
      const at = startCtx + (n.start - startPos), dur = Math.max(0.05, n.end - n.start);
      if (synthReady) window.Sampler.note(track, at, dur, n.pitch, n.vel); else beep(at, dur, n.pitch, n.vel);
    }
    if (now >= duration) pause();
  }

  async function play() {
    $("play").disabled = true;
    try { await ensureAudio(); }
    catch (e) { status(`No pude cargar la pista: ${e.message}`, "warn"); $("play").disabled = false; return; }
    $("play").disabled = false;
    startPos = pausedPos >= duration - 0.5 ? 0 : pausedPos;
    startCtx = ctx.currentTime + 0.05;
    if (buffer && startPos < buffer.duration) {
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(stemGain);
      source.start(startCtx, startPos);
    }
    try { localStorage.setItem("editorPlaying", String(Date.now())); } catch {}   // la pestaña de la app se calla
    nextNote = notes.findIndex(n => n.start >= startPos);
    if (nextNote < 0) nextNote = notes.length;
    playing = true;
    $("play").textContent = "❚❚ Pausa";
    timer = setInterval(schedule, SCHEDULE_MS);
    schedule();
    tick();
  }

  function pause() {
    if (!playing) return;
    pausedPos = position();
    playing = false;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    try { source?.stop(); } catch {}
    source = null;
    if (synthReady) window.Sampler.silence();
    silenceBeeps();
    $("play").textContent = "▶ Tocar";
    draw();
  }

  function seek(s) {
    const was = playing;
    pause();
    pausedPos = Math.max(0, Math.min(duration, s));
    if (was) play(); else draw();
  }

  function tick() {
    if (!playing) return;
    const pos = position(), w = $("roll").clientWidth - KEYS_W;
    // La vista sigue a la reproducción: cuando la línea llega cerca del borde, pasa la página
    if (pos > viewStart + w / zoom * 0.85 || pos < viewStart) viewStart = Math.max(0, pos - w / zoom * 0.15);
    draw();
    raf = requestAnimationFrame(tick);
  }

  /* ---------- Dibujo ---------- */
  function fit() {
    const canvas = $("roll"), dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { g, w, h };
  }

  const rowH = (h) => (h - RULER_H) / (highPitch - lowPitch + 1);
  const xOf = (s) => KEYS_W + (s - viewStart) * zoom;
  const yOf = (pitch, h) => RULER_H + (highPitch - pitch) * rowH(h);

  function noteRect(n, h) {
    const x = xOf(n.start), r = rowH(h);
    return { x, y: yOf(n.pitch, h) + 1, w: Math.max(3, (n.end - n.start) * zoom - 1), h: Math.max(3, r - 2) };
  }

  function draw() {
    if (!part) return;
    const { g, w, h } = fit();
    const r = rowH(h), viewEnd = viewStart + (w - KEYS_W) / zoom, pos = position();
    g.fillStyle = C.ground; g.fillRect(0, 0, w, h);
    // Filas: las de las notas naturales un poco más claras, y una línea en cada Do
    for (let p = lowPitch; p <= highPitch; p++) {
      const y = yOf(p, h);
      if (![1, 3, 6, 8, 10].includes(p % 12)) { g.fillStyle = C.panel; g.fillRect(KEYS_W, y, w - KEYS_W, r); }
      if (p % 12 === 0) { g.fillStyle = C["line-strong"]; g.fillRect(KEYS_W, y + r - 1, w - KEYS_W, 1); }
    }
    // Compases del MIDI (beats: [ms, es primer tiempo, tick])
    beats.forEach(([ms, down]) => {
      const s = ms / 1000 + offsetS;
      if (s < viewStart || s > viewEnd || (!down && zoom < 60)) return;
      g.fillStyle = down ? C["line-strong"] : C.line;
      g.fillRect(Math.round(xOf(s)), RULER_H, 1, h - RULER_H);
    });
    // Notas: las marcadas quedan rojas y huecas; la que suena ahora, brillante
    notes.forEach((n, i) => {
      if (n.end < viewStart || n.start > viewEnd) return;
      const b = noteRect(n, h), sounding = pos >= n.start && pos <= n.end;
      if (n.gone) {
        g.strokeStyle = C.bad; g.lineWidth = 1.5; g.setLineDash([4, 3]);
        g.strokeRect(b.x + .75, b.y + .75, b.w - 1.5, b.h - 1.5);
        g.setLineDash([]);
        if (b.h > 6 && b.w > 8) { g.beginPath(); g.moveTo(b.x + 2, b.y + 2); g.lineTo(b.x + b.w - 2, b.y + b.h - 2); g.stroke(); }
      } else {
        g.globalAlpha = sounding ? 1 : 0.55 + 0.4 * n.vel / 127;
        g.fillStyle = sounding ? C.go : C.note;
        g.fillRect(b.x, b.y, b.w, b.h);
        g.globalAlpha = 1;
      }
      if (i === hover) { g.strokeStyle = C.ink; g.lineWidth = 1.5; g.strokeRect(b.x - 1, b.y - 1, b.w + 2, b.h + 2); }
    });
    // Teclas con el nombre de la nota
    g.fillStyle = C["panel-2"]; g.fillRect(0, RULER_H, KEYS_W, h - RULER_H);
    g.font = `11px ${css.getPropertyValue("--ui")}`; g.textBaseline = "middle";
    for (let p = lowPitch; p <= highPitch; p++) {
      if (r < 11 && p % 12 !== 0 && p % 12 !== 7) continue;
      g.fillStyle = p % 12 === 0 ? C.ink : C["ink-3"];
      g.fillText(noteName(p), 8, yOf(p, h) + r / 2);
    }
    // Regla de tiempo
    g.fillStyle = C.panel; g.fillRect(0, 0, w, RULER_H);
    g.fillStyle = C.line; g.fillRect(0, RULER_H - 1, w, 1);
    const step = zoom > 200 ? 1 : zoom > 60 ? 5 : 10;
    g.fillStyle = C["ink-3"]; g.textBaseline = "middle";
    for (let s = Math.ceil(viewStart / step) * step; s <= viewEnd; s += step) {
      const x = xOf(s);
      g.fillRect(x, RULER_H - 7, 1, 6);
      g.fillText(`${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`, x + 4, RULER_H / 2);
    }
    // Línea de reproducción
    const px = xOf(pos);
    if (px >= KEYS_W && px <= w) { g.fillStyle = C.go; g.fillRect(Math.round(px), 0, 2, h); }
    $("time").textContent = fmt(pos);
  }

  /* ---------- Edición ---------- */
  function noteAt(x, y) {
    if (x < KEYS_W || y < RULER_H) return -1;   // las teclas y la regla tapan lo que haya detrás
    const h = $("roll").clientHeight;
    for (let i = notes.length - 1; i >= 0; i--) {
      const b = noteRect(notes[i], h);
      if (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 1 && y <= b.y + b.h + 1) return i;
    }
    return -1;
  }

  function toggle(i) {
    const n = notes[i];
    n.gone = !n.gone;
    history.push(i);
    status(`${n.gone ? "Marcada para borrar" : "Ya no se borra"}: ${noteName(n.pitch)} en ${fmt(n.start)}. ${marked()} marcadas en total.`);
    updateButtons();
    draw();
  }

  function undo() {
    const i = history.pop();
    if (i == null) return;
    notes[i].gone = !notes[i].gone;
    status(`Deshecho: ${noteName(notes[i].pitch)} en ${fmt(notes[i].start)}.`);
    updateButtons();
    draw();
  }

  function updateButtons() {
    const count = marked();
    $("save").disabled = count === 0;
    $("save").textContent = count ? `Guardar cambios (borrar ${count})` : "Guardar cambios";
    $("undo").disabled = history.length === 0;
  }

  /* Avisa a la ventana de la app para que vuelva a leer el MIDI de la canción */
  const announce = () => localStorage.setItem("midiEdited", JSON.stringify({ song: songId, at: Date.now() }));

  async function save() {
    const gone = notes.filter(n => n.gone);
    if (!gone.length) return;
    pause();
    $("save").disabled = true;
    status("Guardando…");
    try {
      const res = await fetch(`/api/songs/${songId}/midi/${midiIndex}/remove`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ part: partId, notes: gone.map(n => [n.ms, n.pitch]) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar.");
      announce();
      await loadNotes();
      if (!part) return;   // ya no quedan notas en la pista: loadNotes lo avisó
      $("restore").hidden = !data.edited;
      const count = data.removed === 1 ? "1 nota" : `${data.removed} notas`;
      status(data.removed === gone.length
        ? `Listo: se ${data.removed === 1 ? "borró" : "borraron"} ${count} del MIDI. La canción abierta en la app se actualiza sola (si está sonando, al detenerla).`
        : `Se borraron ${data.removed} de ${gone.length} notas: las demás ya no estaban en el MIDI.`, "good");
      draw();
    } catch (e) {
      status(e.message, "warn");
      updateButtons();
    }
  }

  async function restore() {
    if (marked() && !confirm("Tienes notas marcadas sin guardar. ¿Volver igual al MIDI original?")) return;
    pause();
    const res = await fetch(`/api/songs/${songId}/midi/${midiIndex}/restore`, { method: "POST" });
    if (!res.ok) { status("No se pudo volver al original.", "warn"); return; }
    announce();
    await loadNotes();
    if (!part) return;
    $("restore").hidden = true;
    status("El MIDI volvió a como estaba antes de tus cambios.", "good");
    draw();
  }

  /* ---------- Controles ---------- */
  function setZoom(next, anchorX) {
    const x = anchorX ?? KEYS_W + ($("roll").clientWidth - KEYS_W) / 2;
    const at = viewStart + (x - KEYS_W) / zoom;
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
    viewStart = Math.max(0, at - (x - KEYS_W) / zoom);
    draw();
  }

  const canvas = $("roll");
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect(), i = noteAt(e.clientX - r.left, e.clientY - r.top);
    if (i === hover) return;
    hover = i;
    canvas.title = i >= 0 ? `${noteName(notes[i].pitch)} · ${fmt(notes[i].start)}${notes[i].gone ? " · marcada para borrar" : ""}` : "";
    draw();
  });
  canvas.addEventListener("pointerleave", () => { hover = -1; draw(); });
  canvas.addEventListener("click", (e) => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const i = noteAt(x, y);
    if (i >= 0) toggle(i);
    else if (x > KEYS_W) seek(viewStart + (x - KEYS_W) / zoom);
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.ctrlKey) { setZoom(zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX - canvas.getBoundingClientRect().left); return; }
    const delta = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / zoom;
    viewStart = Math.max(0, Math.min(duration, viewStart + delta));
    draw();
  }, { passive: false });

  $("play").addEventListener("click", () => playing ? pause() : play());
  $("zoomIn").addEventListener("click", () => setZoom(zoom * 1.5));
  $("zoomOut").addEventListener("click", () => setZoom(zoom / 1.5));
  $("undo").addEventListener("click", undo);
  $("save").addEventListener("click", save);
  $("restore").addEventListener("click", restore);
  $("stemVol").addEventListener("input", applyVolumes);
  $("midiVol").addEventListener("input", applyVolumes);
  $("muteStem").addEventListener("click", () => toggleMute("muteStem"));
  $("muteMidi").addEventListener("click", () => toggleMute("muteMidi"));
  // Si la app empieza a tocar en su pestaña, aquí se calla: nunca suenan las dos a la vez
  window.addEventListener("storage", (ev) => { if (ev.key === "previewPlaying") pause(); });
  $("stem").addEventListener("change", () => { if (playing) { pause(); play(); } });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest?.("select, input")) return;
    if (e.code === "Space") { e.preventDefault(); if (!$("play").disabled) $("play").click(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "p") toggleMute("muteStem");
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "n") toggleMute("muteMidi");
  });
  window.addEventListener("resize", draw);
  window.addEventListener("beforeunload", (e) => { if (marked()) e.preventDefault(); });

  load().catch(e => fail(`No pude abrir el editor: ${e.message}`));
})();
