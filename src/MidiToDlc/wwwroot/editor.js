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
  const KEYS_W = 52, RULER_H = 36, LOOKAHEAD_S = 0.3, SCHEDULE_MS = 60;
  const HEAT_SHARE = 0.38;        // parte de la altura para la imagen de calor
  const JOIN_MAX_GAP_S = 0.3;     // más lejos que esto ya no es la misma nota sostenida
  // Dos compases son iguales si comparten 2/3 de sus notas (mismo tono, corridas a lo más una semicorchea:
  // la transcripción no cae siempre en el mismo lugar). Con el bajo de Presencia: 34 compases en grupos.
  const SAME_BAR = 0.67;
  const TWIN_BEATS = 0.26;        // cuánto puede correrse la nota gemela dentro de su compás (en tiempos)
  const MAX_IMAGE_W = 32000;      // ancho máximo de un canvas
  const MIN_ZOOM = 20, MAX_ZOOM = 1200;   // píxeles por segundo
  const css = getComputedStyle(document.documentElement);
  const C = Object.fromEntries(["ground", "panel", "panel-2", "line", "line-strong", "ink", "ink-2", "ink-3", "go", "bad", "note", "ok", "warn"]
    .map(n => [n, css.getPropertyValue("--" + n).trim()]));

  let song = null, part = null, offsetS = 0, beats = [];
  let notes = [];                 // { ms, dur, endMs, pitch, vel, start, end, gone, joined, bar, rel }
  let history = [];               // grupos de cambios, en orden, para deshacer
  let mode = "delete";            // qué hace el clic en una nota: borrar o unir
  let heatOn = true, heat = null, heatSrc = null, heatImg = null, heatKey = "", heatStep = 1, heatMsg = "";
  const heatCache = new Map();
  let beatMs = [], downIdx = [], barLabel = [], barHue = [], notesByBar = new Map(), hoverBars = null;
  let lowPitch = 28, highPitch = 60;
  let zoom = 120, viewStart = 0, duration = 1;
  let ctx = null, stemGain = null, midiGain = null, buffer = null, bufferUrl = null, source = null, synthReady = false;
  const track = { name: "", program: null, bass: false, drum: false };
  let playing = false, startCtx = 0, startPos = 0, pausedPos = 0, nextNote = 0, timer = null, raf = null;
  let hover = -1;

  const status = (text, kind = "") => { $("status").textContent = text; $("status").className = kind; };
  const fail = (text) => { $("msg").textContent = text; $("msg").hidden = false; $("who").textContent = ""; };
  const position = () => playing ? startPos + (ctx.currentTime - startCtx) : pausedPos;
  // Se redondea primero a la décima: si no, 59,97 s se escribe "0:60.0"
  const fmt = (s) => { const t = Math.round(Math.max(0, s) * 10) / 10; return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`; };
  const marked = () => notes.filter(n => n.gone && n.joined == null).length;
  const joinedCount = () => notes.filter(n => n.joined != null).length;
  const retunedCount = () => notes.filter(n => visible(n) && !n.gone && n.pitch !== n.origPitch).length;
  const changes = () => marked() + joinedCount() + retunedCount();
  const visible = (n) => n.joined == null;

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
    fillInstruments();
    loadHeat();
    const edit = await fetch(`/api/songs/${songId}/midi/${midiIndex}/edit`, { cache: "no-store" }).then(r => r.json()).catch(() => ({}));
    $("restore").hidden = !edit.edited;
    const at = Number(params.get("t"));
    if (at > 0) { pausedPos = at; viewStart = Math.max(0, at - 2); }
    $("play").disabled = false;
    const repeats = repeatSummary();
    if (repeats) status(`${repeats} Pasa el ratón por una nota para ver sus compases iguales; lo que borres o unas se repite en ellos.`);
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
    applyInstrument();
    notes = part.events.map(([ms, dur, pitch, vel]) => ({ ms, dur, endMs: ms + dur, pitch, vel, start: ms / 1000 + offsetS, end: (ms + Math.max(dur, 30)) / 1000 + offsetS, gone: false, joined: null, origPitch: pitch }));
    history = [];
    analyzeBars();
    if (heat) review();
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

  /* Con qué instrumento suenan las notas: el más parecido al de la canción ayuda a comparar de oído.
     program/bank: sonido del banco MuseScore General; controls: controladores MIDI que le cambian el color
     (74 brillo, 75 caída, 72 relajación; 64 es lo normal). La elección se recuerda por tipo de pista. */
  const INSTRUMENTS = {
    bass: [
      { id: "bass-finger", label: "Bajo eléctrico", program: 33 },
      { id: "bass-pick", label: "Bajo con púa", program: 34 },
      { id: "bass-fretless", label: "Bajo sin trastes", program: 35 },
      { id: "bass-acoustic", label: "Bajo acústico", program: 32 },
      // El banco no trae ukelele bajo: es el bajo acústico más opaco y con menos sustain, como suenan las cuerdas de goma
      { id: "bass-uke", label: "Ukelele bajo", program: 32, controls: { 74: 22, 75: 40, 72: 34 } },
      { id: "upright-pizz", label: "Contrabajo (pizzicato)", program: 45, bank: 50 },
      { id: "upright-bow", label: "Contrabajo con arco", program: 43 },
      { id: "cello", label: "Cello", program: 42 },
    ],
    guitar: [
      { id: "gtr-steel", label: "Guitarra acústica", program: 25 },
      { id: "gtr-nylon", label: "Guitarra clásica (nylon)", program: 24 },
      { id: "gtr-clean", label: "Guitarra eléctrica limpia", program: 27 },
      { id: "gtr-overdrive", label: "Guitarra eléctrica con overdrive", program: 29 },
      { id: "gtr-dist", label: "Guitarra eléctrica distorsionada", program: 30 },
    ],
  };
  let chosen = null;
  const instrumentKind = () => (part.looksLikeBass || /baj|bass/i.test(part.name) ? "bass" : "guitar");

  function fillInstruments() {
    const kind = instrumentKind();
    const list = INSTRUMENTS[kind];
    $("instrument").replaceChildren(...list.map(i => new Option(i.label, i.id)));
    const saved = localStorage.getItem("editorInstrument-" + kind);
    // Las versiones anteriores guardaban el número de programa
    const pick = list.find(i => i.id === saved) || list.find(i => String(i.program) === saved && !i.bank && !i.controls)
      || list.find(i => i.program === part.program && !i.bank && !i.controls) || list[0];
    $("instrument").value = pick.id;
    setInstrument(pick.id);
  }

  function setInstrument(id) {
    chosen = INSTRUMENTS[instrumentKind()].find(i => i.id === id) || chosen;
    applyInstrument();
    if (ctx) window.Sampler.setTracks([track]);   // vuelve a asignar el sonido al canal
  }

  const applyInstrument = () => {
    if (chosen) Object.assign(track, { program: chosen.program, bank: chosen.bank ?? 0, controls: chosen.controls || null });
  };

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
      if (n.gone || !visible(n) || n.start < now - 0.05) continue;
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

  /* ---------- Compases que se repiten ---------- */
  /* Posición en tiempos (fraccionaria) de un instante del MIDI, según sus pulsos */
  function beatPos(ms) {
    if (beatMs.length < 2) return 0;
    if (ms <= beatMs[0]) return (ms - beatMs[0]) / (beatMs[1] - beatMs[0]);
    let lo = 0, hi = beatMs.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (beatMs[mid] <= ms) lo = mid; else hi = mid - 1; }
    const next = beatMs[lo + 1] ?? beatMs[lo] + (beatMs[lo] - beatMs[lo - 1]);
    return lo + (ms - beatMs[lo]) / (next - beatMs[lo]);
  }

  function barAt(pos) {
    let lo = 0, hi = downIdx.length - 1;
    if (hi < 0 || pos < downIdx[0]) return -1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (downIdx[mid] <= pos + 1e-6) lo = mid; else hi = mid - 1; }
    return lo;
  }

  /* Dos compases son iguales si casi todas sus notas (tono y lugar dentro del compás) coinciden */
  function analyzeBars() {
    beatMs = beats.map(b => b[0]);
    downIdx = beats.map((b, i) => (b[1] ? i : -1)).filter(i => i >= 0);
    notesByBar = new Map();
    notes.forEach((n, i) => {
      const pos = beatPos(n.ms), bar = barAt(pos);
      n.bar = bar; n.rel = bar >= 0 ? pos - downIdx[bar] : pos;
      if (bar < 0) return;
      if (!notesByBar.has(bar)) notesByBar.set(bar, []);
      notesByBar.get(bar).push(i);
    });
    const parent = downIdx.map((_, i) => i);
    const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    const bars = [...notesByBar.keys()].filter(b => notesByBar.get(b).length >= 2).sort((a, b) => a - b);
    for (let a = 0; a < bars.length; a++) {
      for (let b = a + 1; b < bars.length; b++) {
        if (barLikeness(notesByBar.get(bars[a]), notesByBar.get(bars[b])) >= SAME_BAR) parent[root(bars[b])] = root(bars[a]);
      }
    }
    const size = new Map();
    bars.forEach(b => size.set(root(b), (size.get(root(b)) || 0) + 1));
    const letters = new Map();
    barLabel = []; barHue = [];
    bars.forEach(b => {
      const r = root(b);
      if (size.get(r) < 2) return;
      if (!letters.has(r)) letters.set(r, letters.size);
      const k = letters.get(r);
      barLabel[b] = k < 26 ? String.fromCharCode(65 + k) : "Z" + (k - 25);
      barHue[b] = (k * 137) % 360;
    });
  }

  /* Notas en común / notas en total: cada nota busca una pareja del mismo tono casi en el mismo lugar */
  function barLikeness(A, B) {
    const used = new Set();
    let common = 0;
    A.forEach(i => {
      const n = notes[i];
      const j = B.find(k => !used.has(k) && notes[k].pitch === n.pitch && Math.abs(notes[k].rel - n.rel) <= TWIN_BEATS);
      if (j != null) { used.add(j); common++; }
    });
    return common / (A.length + B.length - common);
  }

  function repeatSummary() {
    const count = new Map();
    barLabel.forEach(l => { if (l) count.set(l, (count.get(l) || 0) + 1); });
    if (!count.size) return "";
    const list = [...count].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l, c]) => `${l} ×${c}`).join(", ");
    return `Compases que se repiten: ${list}.`;
  }

  /* La misma nota en los otros compases iguales: mismo tono y casi el mismo lugar del compás */
  function twins(i) {
    const n = notes[i], label = barLabel[n.bar];
    if (!$("repeat").checked || !label) return [];
    const found = [];
    barLabel.forEach((l, bar) => {
      if (l !== label || bar === n.bar) return;
      let best = -1, dist = TWIN_BEATS;
      (notesByBar.get(bar) || []).forEach(j => {
        const m = notes[j], d = Math.abs(m.rel - n.rel);
        if (m.pitch === n.pitch && visible(m) && d <= dist) { best = j; dist = d; }
      });
      if (best >= 0) found.push(best);
    });
    return found;
  }

  /* ---------- Imagen de calor ---------- */
  const HEAT_STOPS = [[0, 0, 0, 0], [0.25, 40, 0, 90], [0.45, 150, 0, 130], [0.62, 230, 40, 40], [0.8, 255, 160, 0], [0.92, 255, 235, 110], [1, 255, 255, 255]];
  const HEAT_LUT = Array.from({ length: 256 }, (_, v) => {
    const t = v / 255, k = HEAT_STOPS.findIndex(s => s[0] >= t);
    const b = HEAT_STOPS[Math.max(1, k)], a = HEAT_STOPS[Math.max(0, k - 1)];
    const f = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    return [1, 2, 3].map(c => Math.round(a[c] + (b[c] - a[c]) * f));
  });

  const heatSourceOf = (url) => {
    const m = /\/stems\/(\d+)$/.exec(url || "");
    return m ? m[1] : /\/files\/audio$/.test(url || "") ? "audio" : null;
  };

  async function fetchHeat(src) {
    const res = await fetch(`/api/songs/${songId}/heat?src=${src}`);
    if (!res.ok) {
      let msg = "";
      try { msg = (await res.json()).error; } catch {}
      throw new Error(msg || `error ${res.status}`);
    }
    const buf = await res.arrayBuffer(), dv = new DataView(buf);
    if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== "HEAT") throw new Error("formato desconocido");
    return { rows: dv.getUint16(4, true), low: dv.getUint8(6), hop: dv.getFloat32(8, true), cols: dv.getUint32(12, true), data: new Uint8Array(buf, 16) };
  }

  async function loadHeat() {
    const src = heatSourceOf($("stem").value);
    heatSrc = src;
    if (!src) { heat = null; heatMsg = "Elige una pista en «Se oye» para ver su imagen de calor."; draw(); return; }
    if (!heatCache.has(src)) {
      heat = null; heatMsg = "Calculando la imagen de calor de la pista… La primera vez tarda unos segundos.";
      draw();
      heatCache.set(src, fetchHeat(src));
    }
    try {
      const loaded = await heatCache.get(src);
      if (heatSrc !== src) return;
      heat = loaded; heatImg = null; heatMsg = "";
      review();
    } catch (e) {
      heatCache.delete(src);
      if (heatSrc === src) { heat = null; heatMsg = `No se pudo calcular la imagen de calor: ${e.message}`; }
    }
    draw();
  }

  /* La imagen, una fila por semitono del rango de la pista: alineada con las filas de las notas */
  function heatImage() {
    const key = `${heatSrc}:${lowPitch}-${highPitch}`;
    if (heatImg && heatKey === key) return heatImg;
    const rows = highPitch - lowPitch + 1;
    heatStep = Math.max(1, Math.ceil(heat.cols / MAX_IMAGE_W));
    const width = Math.ceil(heat.cols / heatStep);
    const img = document.createElement("canvas");
    img.width = width; img.height = rows;
    const g = img.getContext("2d"), pixels = g.createImageData(width, rows), px = pixels.data;
    for (let y = 0; y < rows; y++) {
      const r = highPitch - y - heat.low;
      if (r < 0 || r >= heat.rows) continue;
      for (let x = 0; x < width; x++) {
        const c = HEAT_LUT[heat.data[x * heatStep * heat.rows + r]], o = (y * width + x) * 4;
        px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
      }
    }
    g.putImageData(pixels, 0, 0);
    heatImg = img; heatKey = key;
    return img;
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

  const rollBottom = (h) => (heatOn ? Math.round(h * (1 - HEAT_SHARE)) : h);
  const rowH = (h) => (rollBottom(h) - RULER_H) / (highPitch - lowPitch + 1);
  const xOf = (s) => KEYS_W + (s - viewStart) * zoom;
  const yOf = (pitch, h) => RULER_H + (highPitch - pitch) * rowH(h);

  function noteRect(n, h) {
    const x = xOf(n.start), r = rowH(h);
    return { x, y: yOf(n.pitch, h) + 1, w: Math.max(3, (n.end - n.start) * zoom - 1), h: Math.max(3, r - 2) };
  }

  const barStart = (b) => beatMs[downIdx[b]] / 1000 + offsetS;
  const barEnd = (b) => (b + 1 < downIdx.length ? barStart(b + 1) : (beatMs[beatMs.length - 1] ?? 0) / 1000 + offsetS);

  function drawHeat(g, w, h, viewEnd) {
    const top = rollBottom(h), lane = h - top - 3, y0 = top + 3, rows = highPitch - lowPitch + 1, lr = lane / rows;
    g.fillStyle = C["line-strong"]; g.fillRect(0, top, w, 3);
    g.fillStyle = "#000"; g.fillRect(KEYS_W, y0, w - KEYS_W, lane);
    if (heat) {
      const img = heatImage(), perPx = heat.hop * heatStep;
      const s0 = viewStart / perPx, s1 = Math.min(img.width, viewEnd / perPx);
      if (s1 > s0) {
        g.imageSmoothingEnabled = true;
        g.drawImage(img, s0, 0, s1 - s0, rows, KEYS_W, y0, (s1 - s0) * perPx * zoom, lane);
      }
    }
    // Contorno de las notas del MIDI encima del calor: donde una nota no tiene calor debajo, no suena en la pista
    notes.forEach(n => {
      if (!visible(n) || n.end < viewStart || n.start > viewEnd) return;
      const x = xOf(n.start), y = y0 + (highPitch - n.pitch) * lr;
      g.strokeStyle = n.gone ? C.bad : "rgba(120, 200, 255, .95)";
      g.lineWidth = 1;
      if (n.gone) g.setLineDash([3, 2]);
      g.strokeRect(x + .5, y + .5, Math.max(2, (n.end - n.start) * zoom - 1), Math.max(2, lr - 1));
      g.setLineDash([]);
    });
    g.fillStyle = C["panel-2"]; g.fillRect(0, y0, KEYS_W, lane);
    g.fillStyle = C["ink-2"]; g.font = `600 11px ${css.getPropertyValue("--ui")}`; g.textBaseline = "top";
    g.fillText("Calor", 8, y0 + 6);
    if (heatMsg) {
      g.fillStyle = C["ink-2"]; g.font = `13px ${css.getPropertyValue("--ui")}`; g.textBaseline = "middle";
      g.fillText(heatMsg, KEYS_W + 16, y0 + lane / 2);
    }
  }

  function draw() {
    if (!part) return;
    const { g, w, h } = fit();
    const r = rowH(h), viewEnd = viewStart + (w - KEYS_W) / zoom, pos = position(), bottom = rollBottom(h);
    g.fillStyle = C.ground; g.fillRect(0, 0, w, h);
    // Filas: las de las notas naturales un poco más claras, y una línea en cada Do
    for (let p = lowPitch; p <= highPitch; p++) {
      const y = yOf(p, h);
      if (![1, 3, 6, 8, 10].includes(p % 12)) { g.fillStyle = C.panel; g.fillRect(KEYS_W, y, w - KEYS_W, r); }
      if (p % 12 === 0) { g.fillStyle = C["line-strong"]; g.fillRect(KEYS_W, y + r - 1, w - KEYS_W, 1); }
    }
    // Los compases iguales al de la nota bajo el ratón, para ver dónde se repite
    if (hoverBars) {
      g.fillStyle = "rgba(242, 194, 48, .09)";
      hoverBars.forEach(b => { const x0 = Math.max(KEYS_W, xOf(barStart(b))), x1 = xOf(barEnd(b)); if (x1 > x0) g.fillRect(x0, RULER_H, x1 - x0, bottom - RULER_H); });
    }
    // Compases del MIDI (beats: [ms, es primer tiempo, tick])
    beats.forEach(([ms, down]) => {
      const s = ms / 1000 + offsetS;
      if (s < viewStart || s > viewEnd || (!down && zoom < 60)) return;
      g.fillStyle = down ? C["line-strong"] : C.line;
      g.fillRect(Math.round(xOf(s)), RULER_H, 1, bottom - RULER_H);
    });
    // Notas: las marcadas quedan rojas y huecas; la que suena ahora, brillante; las unidas, con una raya donde se juntaron
    notes.forEach((n, i) => {
      if (!visible(n) || n.end < viewStart || n.start > viewEnd) return;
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
        if (n.joins) {
          g.fillStyle = C.ground;
          n.joins.forEach(t => { const x = xOf(t); if (x > b.x + 2 && x < b.x + b.w - 2) g.fillRect(Math.round(x), b.y + 2, 1, b.h - 4); });
        }
      }
      // Revisión: borde naranja si no se oye o parece otra; en ese caso, la nota que suena va punteada en su fila
      if (!n.gone && (n.verdict === "quiet" || n.verdict === "other")) {
        g.strokeStyle = C.warn; g.lineWidth = 2;
        g.strokeRect(b.x - .5, b.y - .5, b.w + 1, b.h + 1);
        if (n.verdict === "other") {
          g.lineWidth = 1.5; g.setLineDash([3, 3]);
          g.strokeRect(b.x + .75, yOf(n.suggest, h) + 1.75, b.w - 1.5, b.h - 1.5);
          g.setLineDash([]);
        }
      }
      if (i === hover) { g.strokeStyle = C.ink; g.lineWidth = 1.5; g.strokeRect(b.x - 1, b.y - 1, b.w + 2, b.h + 2); }
    });
    // Teclas con el nombre de la nota
    g.fillStyle = C["panel-2"]; g.fillRect(0, RULER_H, KEYS_W, bottom - RULER_H);
    g.font = `11px ${css.getPropertyValue("--ui")}`; g.textBaseline = "middle";
    for (let p = lowPitch; p <= highPitch; p++) {
      if (r < 11 && p % 12 !== 0 && p % 12 !== 7) continue;
      g.fillStyle = p % 12 === 0 ? C.ink : C["ink-3"];
      g.fillText(noteName(p), 8, yOf(p, h) + r / 2);
    }
    if (heatOn) drawHeat(g, w, h, viewEnd);
    // Regla: tiempo arriba; abajo, el número de compás y su letra si se repite
    g.fillStyle = C.panel; g.fillRect(0, 0, w, RULER_H);
    g.fillStyle = C.line; g.fillRect(0, RULER_H - 1, w, 1);
    const step = zoom > 200 ? 1 : zoom > 60 ? 5 : 10;
    g.fillStyle = C["ink-3"]; g.textBaseline = "middle";
    for (let s = Math.ceil(viewStart / step) * step; s <= viewEnd; s += step) {
      const x = xOf(s);
      g.fillRect(x, 2, 1, 6);
      g.fillText(`${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`, x + 4, 9);
    }
    g.font = `600 10px ${css.getPropertyValue("--ui")}`;
    downIdx.forEach((_, b) => {
      const x0 = xOf(barStart(b)), x1 = xOf(barEnd(b));
      if (x1 < KEYS_W || x0 > w || x1 - x0 < 22) return;
      const label = barLabel[b];
      if (label) {
        g.fillStyle = `hsl(${barHue[b]} 65% 45%)`;
        g.fillRect(x0 + 1, 19, Math.min(x1 - x0 - 2, 34), 14);
        g.fillStyle = "#fff";
      } else g.fillStyle = C["ink-3"];
      g.fillText(label ? `${b + 1} ${label}` : String(b + 1), x0 + 4, 26);
    });
    // Línea de reproducción
    const px = xOf(pos);
    if (px >= KEYS_W && px <= w) { g.fillStyle = C.go; g.fillRect(Math.round(px), 0, 2, h); }
    $("time").textContent = fmt(pos);
  }

  /* ---------- Revisión: cada nota contra lo que suena en la pista ---------- */
  // La imagen de calor va de 0 a 255 para 60 dB por debajo de lo más fuerte de la pista.
  // Umbrales medidos con el bajo de Presencia: 33 de 690 notas no se oían y unas 12 eran otro tono.
  const HEAT_UNITS_PER_DB = 255 / 60;
  const QUIET_DB = 24;        // más bajo que esto (y su octava también): la nota no suena en la pista
  const OTHER_DB = 9;         // otro tono más fuerte por esto: la nota es otra
  const OCTAVE_DOWN_DB = 6;   // la octava de abajo más fuerte: se transcribió el armónico
  const OCTAVE_UP = 12;       // en el bajo la octava de arriba (armónico) suele sonar más que la nota: no cuenta
  let reviewed = false;

  /* Nivel medio de cada semitono mientras dura la nota (sin el primer instante, que es el golpe) */
  function levelsDuring(n) {
    const c0 = Math.floor(n.start / heat.hop) + 1, c1 = Math.min(heat.cols, Math.max(c0 + 1, Math.floor(n.end / heat.hop)));
    if (c1 <= c0) return null;
    const sum = new Float32Array(heat.rows);
    for (let c = c0; c < c1; c++) for (let r = 0; r < heat.rows; r++) sum[r] += heat.data[c * heat.rows + r];
    return sum.map(v => v / (c1 - c0));
  }

  function review() {
    notes.forEach(n => { n.verdict = null; n.suggest = null; });
    // Contra la canción completa no sirve: ahí suenan todos los instrumentos
    reviewed = !!heat && heatSrc !== "audio";
    if (!reviewed) { showReview(); return; }
    const monophonic = instrumentKind() === "bass", quiet = 255 - QUIET_DB * HEAT_UNITS_PER_DB;
    notes.forEach(n => {
      if (!visible(n) || n.gone) return;
      const lv = levelsDuring(n), r = n.pitch - heat.low;
      if (!lv || r < 0 || r >= heat.rows) return;
      const up = r + OCTAVE_UP < heat.rows ? lv[r + OCTAVE_UP] : 0;
      if (lv[r] < quiet && up < quiet) { n.verdict = "quiet"; return; }
      n.verdict = "ok";
      if (!monophonic) return;   // en un acorde de guitarra suenan varios tonos a la vez: no se busca "otra nota"
      let best = r;
      for (let k = Math.max(0, r - 12); k <= Math.min(heat.rows - 1, r + 12); k++) if (lv[k] > lv[best]) best = k;
      const d = best - r, gap = (lv[best] - lv[r]) / HEAT_UNITS_PER_DB;
      if (d !== 0 && d !== OCTAVE_UP && gap > (d === -12 ? OCTAVE_DOWN_DB : OTHER_DB)) { n.verdict = "other"; n.suggest = n.pitch + d; }
    });
    showReview();
  }

  function showReview() {
    const quiet = notes.filter(n => n.verdict === "quiet").length, other = notes.filter(n => n.verdict === "other").length;
    $("reviewBox").hidden = !reviewed;
    $("review").textContent = !quiet && !other ? "Revisión: todas las notas suenan en la pista."
      : "Revisión: " + [quiet ? `${quiet} no se ${quiet === 1 ? "oye" : "oyen"}` : "", other ? `${other} ${other === 1 ? "parece" : "parecen"} otra nota` : ""].filter(Boolean).join(" · ");
    $("dropQuiet").hidden = !quiet; $("dropQuiet").textContent = `Borrar las que no se oyen (${quiet})`;
    $("fixPitch").hidden = !other; $("fixPitch").textContent = `Corregir el tono (${other})`;
  }

  /* Todas las dudosas de una vez, en un solo paso para deshacer */
  function batch(kind) {
    const group = [];
    notes.forEach((n, i) => {
      if (kind === "gone" && n.verdict === "quiet") group.push({ kind: "gone", i });
      if (kind === "pitch" && n.verdict === "other") group.push({ kind: "pitch", i, from: n.pitch, to: n.suggest });
    });
    if (!group.length) return;
    group.forEach(apply);
    history.push(group);
    review(); updateButtons(); draw();
    status(kind === "gone"
      ? `Marcadas para borrar ${group.length} notas que no se oyen en la pista. Escúchalas antes de guardar; Deshacer las devuelve.`
      : `Se cambió el tono de ${group.length} notas al que suena en la pista. Escúchalas antes de guardar; Deshacer las devuelve.`, "good");
  }

  function verdictText(n) {
    if (n.gone) return "";
    if (n.verdict === "quiet") return " · no se oye en la pista";
    if (n.verdict === "other") return ` · en la pista suena ${noteName(n.suggest)} (Alt+clic para cambiarla)`;
    return n.pitch !== n.origPitch ? ` · era ${noteName(n.origPitch)}` : "";
  }

  function retuneOne(i) {
    const n = notes[i];
    if (n.suggest == null) return;
    const change = { kind: "pitch", i, from: n.pitch, to: n.suggest };
    apply(change);
    history.push([change]);
    review(); updateButtons(); draw();
    status(`${noteName(change.from)} en ${fmt(n.start)} ahora es ${noteName(change.to)}, el tono que suena en la pista.`, "good");
  }

  /* ---------- Edición ---------- */
  function noteAt(x, y) {
    const h = $("roll").clientHeight;
    if (x < KEYS_W || y < RULER_H || y > rollBottom(h)) return -1;   // las teclas, la regla y el calor tapan lo que haya detrás
    for (let i = notes.length - 1; i >= 0; i--) {
      if (!visible(notes[i])) continue;
      const b = noteRect(notes[i], h);
      if (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 1 && y <= b.y + b.h + 1) return i;
    }
    return -1;
  }

  /* La siguiente nota igual, pegada (sin un silencio de por medio): con ella se une */
  function nextSame(i) {
    const n = notes[i];
    let best = -1;
    notes.forEach((m, j) => {
      if (j === i || !visible(m) || m.gone || m.pitch !== n.pitch || m.start < n.start) return;
      if (m.start - n.end > JOIN_MAX_GAP_S) return;
      if (best < 0 || m.start < notes[best].start) best = j;
    });
    return best;
  }

  /* Los cambios van en grupos (la nota y sus gemelas de los compases iguales) para deshacerlos juntos */
  function apply(change) {
    const n = notes[change.i];
    if (change.kind === "gone") { n.gone = !n.gone; return; }
    if (change.kind === "pitch") {
      n.pitch = change.to;
      // Que la fila del tono nuevo esté en la vista
      if (n.pitch < lowPitch) lowPitch = Math.max(0, n.pitch - 1);
      if (n.pitch > highPitch) highPitch = Math.min(127, n.pitch + 1);
      return;
    }
    const tail = notes[change.tail];
    tail.joined = change.i;
    n.end = Math.max(n.end, tail.end); n.endMs = Math.max(n.endMs, tail.endMs);
    n.joins = [...(n.joins || []), tail.start, ...(tail.joins || [])];
  }

  function revert(change) {
    const n = notes[change.i];
    if (change.kind === "gone") { n.gone = !n.gone; return; }
    if (change.kind === "pitch") { n.pitch = change.from; return; }
    notes[change.tail].joined = null;
    Object.assign(n, change.before);
  }

  function joinChange(i) {
    const k = nextSame(i);
    if (k < 0) return null;
    const n = notes[i];
    return { kind: "join", i, tail: k, before: { end: n.end, endMs: n.endMs, joins: n.joins } };
  }

  function act(i, kind) {
    const group = [];
    if (kind === "gone") {
      const target = !notes[i].gone;
      [i, ...twins(i)].forEach(j => { if (notes[j].gone !== target) group.push({ kind: "gone", i: j }); });
      group.forEach(apply);
    } else {
      // Se aplican una a una: así cada unión ve las notas como quedaron tras la anterior
      [i, ...twins(i)].forEach(j => { const c = joinChange(j); if (c) { apply(c); group.push(c); } });
    }
    if (!group.length) {
      status(kind === "join" ? `No hay otro ${noteName(notes[i].pitch)} pegado después de esta nota para unir.` : "Nada que cambiar.", "warn");
      return;
    }
    history.push(group);
    review();
    const n = notes[i], others = group.length - 1;
    const where = others ? ` También en ${others} ${others === 1 ? "compás igual" : "compases iguales"}.` : "";
    status(kind === "join"
      ? `Unidas: ${noteName(n.pitch)} desde ${fmt(n.start)} ahora suena seguido.${where}`
      : `${n.gone ? "Marcada para borrar" : "Ya no se borra"}: ${noteName(n.pitch)} en ${fmt(n.start)}.${where} ${marked()} marcadas en total.`);
    updateButtons();
    draw();
  }

  function undo() {
    const group = history.pop();
    if (!group) return;
    [...group].reverse().forEach(revert);
    review();
    status(`Deshecho${group.length > 1 ? ` (${group.length} cambios)` : ""}.`);
    updateButtons();
    draw();
  }

  function updateButtons() {
    const gone = marked(), joined = joinedCount(), retuned = retunedCount();
    $("save").disabled = gone + joined + retuned === 0;
    const parts = [gone ? `borrar ${gone}` : "", joined ? `unir ${joined}` : "", retuned ? `cambiar tono ${retuned}` : ""].filter(Boolean).join(", ");
    $("save").textContent = parts ? `Guardar cambios (${parts})` : "Guardar cambios";
    $("undo").disabled = history.length === 0;
  }

  function setMode(next) {
    mode = next;
    $("modeDelete").setAttribute("aria-pressed", String(mode === "delete"));
    $("modeJoin").setAttribute("aria-pressed", String(mode === "join"));
    status(mode === "join"
      ? "Clic en una nota para unirla con la siguiente igual (la nota sigue sonando)."
      : "Clic en una nota para marcarla para borrar. Mayús+clic une la nota con la siguiente igual.");
  }

  /* Avisa a la ventana de la app para que vuelva a leer el MIDI de la canción */
  const announce = () => localStorage.setItem("midiEdited", JSON.stringify({ song: songId, at: Date.now() }));

  async function save() {
    // Se quitan las borradas y las colas de las unidas; la primera de cada unión se alarga hasta el final
    const removals = notes.filter(n => n.gone || !visible(n));
    const lengthen = notes.filter(n => visible(n) && !n.gone && n.joins);
    const gone = removals.filter(n => visible(n));
    const retune = notes.filter(n => visible(n) && !n.gone && n.pitch !== n.origPitch);
    if (!removals.length && !lengthen.length && !retune.length) return true;
    pause();
    $("save").disabled = true;
    status("Guardando…");
    try {
      const res = await fetch(`/api/songs/${songId}/midi/${midiIndex}/remove`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ part: partId, notes: removals.map(n => [n.ms, n.origPitch]), lengthen: lengthen.map(n => [n.ms, n.origPitch, n.endMs]),
          retune: retune.map(n => [n.ms, n.origPitch, n.pitch]) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar.");
      announce();
      await loadNotes();
      if (!part) return true;   // ya no quedan notas en la pista: loadNotes lo avisó
      $("restore").hidden = !data.edited;
      const done = [];
      if (gone.length) done.push(`${gone.length === 1 ? "se borró 1 nota" : `se borraron ${gone.length} notas`}`);
      if (lengthen.length) done.push(`${lengthen.length === 1 ? "quedó 1 nota sostenida" : `quedaron ${lengthen.length} notas sostenidas`}`);
      if (retune.length) done.push(`${retune.length === 1 ? "1 nota cambió de tono" : `${retune.length} notas cambiaron de tono`}`);
      const expected = removals.length + lengthen.length + retune.length, got = data.removed + data.lengthened + (data.retuned || 0);
      status(got === expected
        ? `Listo: ${done.join(" y ")}. Ya quedó guardado en la canción: no hace falta «Guardar canción» en la app, que se actualiza sola (si está sonando, al detenerla).`
        : `Se guardaron ${got} de ${expected} cambios: las demás notas ya no estaban en el MIDI.`, got === expected ? "good" : "warn");
      draw();
      return true;
    } catch (e) {
      status(e.message, "warn");
      updateButtons();
      return false;
    }
  }

  /* Guarda lo que haya y cierra la pestaña: se vuelve a la app, que ya tiene el MIDI editado */
  async function saveAndClose() {
    if (changes() && !(await save())) return;
    pause();
    window.opener?.focus();
    window.close();
    // Si el navegador no deja cerrarla (no la abrió la app), al menos se avisa
    setTimeout(() => status("Guardado. Ya puedes cerrar esta pestaña.", "good"), 300);
  }

  async function restore() {
    if (changes() && !confirm("Tienes cambios sin guardar. ¿Volver igual al MIDI original?")) return;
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
    const n = notes[i], label = i >= 0 ? barLabel[n.bar] : null;
    hoverBars = label ? barLabel.map((l, b) => (l === label ? b : -1)).filter(b => b >= 0) : null;
    canvas.title = i >= 0
      ? `${noteName(n.pitch)} · ${fmt(n.start)} · compás ${n.bar + 1}${label ? ` (${label}: se repite en ${hoverBars.length - 1} más)` : ""}${n.gone ? " · marcada para borrar" : ""}${verdictText(n)}`
      : "";
    draw();
  });
  canvas.addEventListener("pointerleave", () => { hover = -1; hoverBars = null; draw(); });
  canvas.addEventListener("click", (e) => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const i = noteAt(x, y);
    if (i >= 0 && e.altKey && notes[i].suggest != null) retuneOne(i);
    else if (i >= 0) act(i, e.shiftKey || mode === "join" ? "join" : "gone");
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
  $("saveClose").addEventListener("click", saveAndClose);
  $("restore").addEventListener("click", restore);
  $("stemVol").addEventListener("input", applyVolumes);
  $("midiVol").addEventListener("input", applyVolumes);
  $("muteStem").addEventListener("click", () => toggleMute("muteStem"));
  $("muteMidi").addEventListener("click", () => toggleMute("muteMidi"));
  // Si la app empieza a tocar en su pestaña, aquí se calla: nunca suenan las dos a la vez
  window.addEventListener("storage", (ev) => { if (ev.key === "previewPlaying") pause(); });
  $("stem").addEventListener("change", () => { loadHeat(); if (playing) { pause(); play(); } });
  $("modeDelete").addEventListener("click", () => setMode("delete"));
  $("dropQuiet").addEventListener("click", () => batch("gone"));
  $("fixPitch").addEventListener("click", () => batch("pitch"));
  $("modeJoin").addEventListener("click", () => setMode("join"));
  $("heat").addEventListener("click", () => {
    heatOn = !heatOn;
    $("heat").setAttribute("aria-pressed", String(heatOn));
    draw();
  });
  $("instrument").addEventListener("change", () => {
    localStorage.setItem("editorInstrument-" + instrumentKind(), $("instrument").value);
    setInstrument($("instrument").value);
    if (playing) { pause(); play(); }   // las notas ya programadas siguen con el instrumento anterior
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest?.("select, input")) return;
    if (e.code === "Space") { e.preventDefault(); if (!$("play").disabled) $("play").click(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "p") toggleMute("muteStem");
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "n") toggleMute("muteMidi");
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "u") setMode(mode === "join" ? "delete" : "join");
  });
  window.addEventListener("resize", draw);
  window.addEventListener("beforeunload", (e) => { if (changes()) e.preventDefault(); });

  load().catch(e => fail(`No pude abrir el editor: ${e.message}`));
})();
