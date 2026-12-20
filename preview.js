/* Vista previa: pistas del MIDI, tablatura y prueba del desfase con el audio.
   El tiempo de todo es el del audio: una nota del MIDI suena en su inicio + desfase. */
window.Preview = (() => {
  const el = (id) => document.getElementById(id);
  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue(name).trim();
  const STRING_COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6"].map(token);
  const TRACK_COLORS = [...["--s3", "--s1", "--s2", "--s5", "--s6", "--s4"].map(token), "#ff6fb5", "#2fd0c8", "#a8d94a", "#8f8cff"];
  const COLORS = {
    ground: token("--ground"), line: token("--line"), lineStrong: token("--line-strong"),
    ink: token("--ink"), ink2: token("--ink-2"), ink3: token("--ink-3"), go: token("--go"), goInk: token("--go-ink"),
  };
  const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
  const LATIN_NAMES = ["Do", "Do#", "Re", "Mib", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "Sib", "Si"];
  const LATIN_LETTERS = { C: "Do", D: "Re", E: "Mi", F: "Fa", G: "Sol", A: "La", B: "Si" };
  const noteName = (p) => NOTE_NAMES[p % 12] + (Math.floor(p / 12) - 1);
  const latinName = (p) => LATIN_NAMES[p % 12];
  // "F#m" → "Fa# menor"
  const latinKey = (name) => LATIN_LETTERS[name[0]] + name.slice(1).replace(/m$/, " menor");
  // Percusión General MIDI: el número de nota dice qué pieza de la batería es
  const DRUM_NAMES = {
    35: "Bombo", 36: "Bombo", 37: "Aro", 38: "Caja", 39: "Palmas", 40: "Caja", 41: "Tom grave", 42: "Charles", 43: "Tom grave",
    44: "Charles pedal", 45: "Tom medio", 46: "Charles abierto", 47: "Tom medio", 48: "Tom agudo", 49: "Crash", 50: "Tom agudo",
    51: "Ride", 52: "China", 53: "Campana", 54: "Pandereta", 55: "Splash", 56: "Cencerro", 57: "Crash", 59: "Ride",
  };
  const drumName = (p) => DRUM_NAMES[p] || `Perc. ${p}`;
  const DRUM = { drum: true };
  const SCORE_SNAP_MS = 120;
  const NOW_MIN_MS = 150;  // un golpe de batería dura muy poco: se deja a la vista lo suficiente para leerlo
  const LOOKAHEAD_S = 0.25;
  const TAB_LABEL_W = 56;
  const TAB_PLAYHEAD = 0.18;
  const MAX_NOTE_S = 4;
  const MEDIA_DRIFT_S = 0.15;
  const SEEK_STEP_S = 5;
  const SEEK_BARS = [["pvSeek", "pvTime"], ["barSeek", "barTime"]];
  // Intervalos desde la raíz; los más comunes primero. El sufijo latino va tras el nombre de la nota
  const CHORDS = [
    [[0, 4, 7], "", ""], [[0, 3, 7], "m", " menor"], [[0, 4, 7, 10], "7", "7"], [[0, 3, 7, 10], "m7", " menor 7"],
    [[0, 4, 7, 11], "maj7", " maj7"], [[0, 5, 7], "sus4", " sus4"], [[0, 2, 7], "sus2", " sus2"],
    [[0, 3, 6], "dim", " disminuido"], [[0, 4, 8], "aug", " aumentado"], [[0, 7], "5", "5"],
  ];

  let tracks = [];         // { id, name, program, min, max, notes: [[ms, dur, pitch, vel]], solo, muted, canvas, row }
  let beats = [];
  let arrangements = [];   // { key, name, partName, midiNotes, octaveDown, openStrings, notes: [[ms, dur, s, f, pitch]] }
  let currentArr = null;
  let allTabs = [];        // los arreglos y las demás pistas, ya digitados
  let posMode = null;      // "fret" o "keys" si se eligió a mano
  let posKey = null;
  let pending = null;      // { tab, score }: lo guardado, hasta que estén digitadas las pistas
  let view = "tracks";
  let previewToken = 0;
  let lastPreview = null; // el pedido y la respuesta de la última digitación: viaja en el paquete del celular
  let previewTimer = null;
  let midiFiles = [];
  let score = null;        // { key, bars, elements: Map, current, width }

  // Audio
  let ctx = null, master = null, recordTap = null, liveGain = null, audioGain = null, notesGain = null, clickGain = null;
  let trackGains = new Map();
  let buffer = null, bufferFile = null, source = null;
  let rate = 1;            // velocidad: el audio se oye con un elemento de audio que no cambia el tono
  let mediaEl = null, mediaUrl = null, mediaTimer = null;
  // Pistas separadas: si la canción las tiene, suenan ellas en lugar del audio original, cada una con su volumen
  let stems = [];          // { url, level, blob, buffer, gain, src, media, length }
  let sourceMode = "both"; // qué se oye: "audio", "both" o "notes"
  let loopRange = { a: null, b: null };
  let countIn = false, metronome = false, chordsOn = false;
  let beatIndex = 0;
  let pickedId = null;     // la pista actual cuando la pestaña no define una
  let playing = false, startCtx = 0, startPos = 0, pausedPos = 0, lastClick = -1;
  let pointers = new Map();
  let timer = null, raf = null, seeking = false;

  const fmt = (s) => {
    s = Math.max(0, Math.floor(s));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const offsetS = () => (Number(el("offset").value) || 0) / 1000;
  // Durante el compás de entrada la canción espera en su sitio
  const position = () => playing ? startPos + Math.max(0, ctx.currentTime - startCtx) * rate : pausedPos;
  const loopActive = () => loopRange.a != null && loopRange.b > loopRange.a;

  function duration() {
    const last = tracks.reduce((m, t) => {
      const n = t.notes[t.notes.length - 1];
      return n ? Math.max(m, (n[0] + n[1]) / 1000 + offsetS()) : m;
    }, 0);
    const stemsEnd = stems.reduce((m, s) => Math.max(m, stemLength(s)), 0);
    return Math.max(stems.length ? stemsEnd : buffer ? buffer.duration : 0, last, 1);
  }

  /* Primer índice cuyo inicio (ms) es >= ms */
  function lowerBound(notes, ms) {
    let lo = 0, hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (notes[mid][0] < ms) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  /* ---------- Sonido ---------- */
  function ensureContext() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    // El compresor del navegador viene ajustado para comprimir desde −24 dB: aplastaba la canción.
    // Así solo actúa sobre los picos que se pasarían de 0 dB.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.08;
    limiter.connect(ctx.destination);
    master = ctx.createGain();
    master.connect(limiter);
    // Lo que se toca en vivo va directo a la salida: el limitador retiene el sonido unos milisegundos
    liveGain = ctx.createGain(); liveGain.connect(ctx.destination);
    recordTap = ctx.createGain();   // la suma sin procesar: es lo que toma la grabación
    master.connect(recordTap); liveGain.connect(recordTap);
    audioGain = ctx.createGain(); audioGain.connect(master);
    notesGain = ctx.createGain(); notesGain.connect(master);
    clickGain = ctx.createGain(); clickGain.gain.value = 0.5; clickGain.connect(master);
    applyVolumes();
  }

  function applyVolumes() {
    if (!ctx) return;
    audioGain.gain.value = sourceMode === "notes" ? 0 : el("pvAudioVol").value / 100;
    notesGain.gain.value = sourceMode === "audio" ? 0 : el("pvNotesVol").value / 100;
  }

  /* Un timbre simple por familia MIDI: alcanza para reconocer el instrumento y validar notas y ritmo */
  function timbre(program) {
    if (program == null) return { wave: "triangle", cut: 3000, attack: .005, decay: 1.2 };
    if (program >= 32 && program <= 39) return { wave: "triangle", cut: 900, attack: .005, decay: 1.5 };   // bajos
    if (program >= 24 && program <= 31) return { wave: "sawtooth", cut: 2200, attack: .003, decay: .9 };   // guitarras
    if (program >= 40 && program <= 55) return { wave: "sawtooth", cut: 1800, attack: .06, decay: 4 };     // cuerdas y coros
    if (program >= 56 && program <= 79) return { wave: "square", cut: 2000, attack: .03, decay: 3 };       // vientos
    return { wave: "triangle", cut: 3500, attack: .004, decay: 1.1 };                                      // pianos y demás
  }

  let noiseBuffer = null;
  function playDrum(at, pitch, velocity, out) {
    const peak = 0.3 * (velocity / 127 + 0.3);
    const env = ctx.createGain();
    env.connect(out);
    const tonal = { 35: 60, 36: 60, 41: 90, 43: 100, 45: 125, 47: 140, 48: 170, 50: 190 }[pitch];
    if (tonal) {
      const len = tonal < 80 ? 0.18 : 0.22;
      const osc = ctx.createOscillator();
      osc.frequency.setValueAtTime(tonal * 2, at);
      osc.frequency.exponentialRampToValueAtTime(tonal, at + 0.05);
      env.gain.setValueAtTime(peak * 1.6, at);
      env.gain.exponentialRampToValueAtTime(0.001, at + len);
      osc.connect(env);
      osc.start(at); osc.stop(at + len + 0.01);
      return;
    }
    if (!noiseBuffer) {
      noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const isSnare = pitch >= 37 && pitch <= 40;
    const isCymbal = [49, 51, 52, 53, 55, 57, 59].includes(pitch);
    const len = isSnare ? 0.16 : isCymbal ? 0.5 : pitch === 46 ? 0.25 : 0.05;
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = isSnare ? "bandpass" : "highpass";
    filter.frequency.value = isSnare ? 1800 : isCymbal ? 5000 : 7000;
    env.gain.setValueAtTime(peak, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + len);
    noise.connect(filter); filter.connect(env);
    noise.start(at, Math.random() * 0.4); noise.stop(at + len + 0.01);
  }

  function playNote(at, durS, pitch, velocity, sound, out) {
    if (sound.drum) { playDrum(at, pitch, velocity, out); return; }
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    osc.type = sound.wave;
    osc.frequency.value = 440 * Math.pow(2, (pitch - 69) / 12);
    filter.type = "lowpass"; filter.frequency.value = sound.cut;
    const peak = 0.16 * (velocity / 127 + 0.3);
    const end = at + Math.min(durS, MAX_NOTE_S);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(peak, at + sound.attack);
    env.gain.exponentialRampToValueAtTime(Math.max(peak * Math.exp(-(end - at) / sound.decay), 0.0002), end);
    env.gain.exponentialRampToValueAtTime(0.0001, end + 0.04);
    osc.connect(filter); filter.connect(env); env.connect(out);
    osc.start(at); osc.stop(end + 0.05);
  }

  function playClick(at) {
    if (Math.abs(at - lastClick) < 0.02) return;
    lastClick = at;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = 1800;
    env.gain.setValueAtTime(0.9, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + 0.03);
    osc.connect(env); env.connect(clickGain);
    osc.start(at); osc.stop(at + 0.035);
  }

  function playTick(at, strong) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = strong ? 1500 : 1000;
    env.gain.setValueAtTime(strong ? 0.9 : 0.6, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + 0.04);
    osc.connect(env); env.connect(clickGain);
    osc.start(at); osc.stop(at + 0.045);
  }

  /* Suenan las pistas del MIDI según su S y su M; la que se está revisando como arreglo suena tal como se exporta */
  function voices() {
    const source = view === "score" ? scoreSource() : null;
    const shown = view === "tab" ? currentArr : source?.arrangement;
    const pianoFocus = view === "piano" && el("pvPianoSource").value !== "all" ? el("pvPianoSource").value : null;
    const focus = shown ? shown.trackId : source?.track?.id ?? pianoFocus;
    const anySolo = tracks.some(t => t.solo);
    return tracks.map(t => {
      const audible = anySolo ? t.solo : !t.muted;
      const mix = { track: t, out: trackGain(t), audible, clicks: audible && (!focus || t.id === focus) };
      if (shown && shown.trackId === t.id) {
        const program = shown.track ? shown.track.program : shown.key === "bass" ? 33 : 29;
        return { ...mix, id: "arr:" + shown.key, notes: shown.notes, pitchAt: 4, velAt: -1, sound: timbre(program) };
      }
      return { ...mix, id: t.id, notes: t.notes, pitchAt: 2, velAt: 3, sound: t.drum ? DRUM : timbre(t.program) };
    });
  }

  function trackGain(t) {
    if (!trackGains.has(t.id)) {
      const g = ctx.createGain(); g.connect(notesGain); trackGains.set(t.id, g);
    }
    return trackGains.get(t.id);
  }

  function applyTrackGains() {
    const anySolo = tracks.some(t => t.solo);
    tracks.forEach(t => {
      const audible = anySolo ? t.solo : !t.muted;
      t.row?.classList.toggle("silent", !audible);
      t.now?.item.classList.toggle("silent", !audible);
      if (ctx) trackGain(t).gain.value = audible ? 1 : 0;
      window.Sampler.setAudible(t, audible);
    });
  }

  function resetPointers() {
    pointers = new Map();
    const fromMs = (position() - offsetS()) * 1000;
    voices().forEach(v => pointers.set(v.id, lowerBound(v.notes, fromMs)));
    beatIndex = lowerBound(beats, fromMs);
  }

  function schedule() {
    if (!playing) return;
    const pos = position();
    if (loopActive() && pos >= loopRange.b) { silenceScheduled(); start(loopRange.a); return; }
    if (pos >= duration()) { pause(); pausedPos = 0; draw(); return; }
    const looping = loopActive() && pos < loopRange.b;
    const until = looping ? Math.min(pos + LOOKAHEAD_S * rate, loopRange.b) : pos + LOOKAHEAD_S * rate;
    const off = offsetS();
    syncMedia(pos);
    const click = el("pvClick").checked;
    voices().forEach(v => {
      let i = pointers.get(v.id) ?? 0;
      while (i < v.notes.length) {
        const n = v.notes[i];
        const t = n[0] / 1000 + off;
        if (t >= until) break;
        if (t >= pos - 0.02) {
          const at = startCtx + (Math.max(t, pos) - startPos) / rate;
          const durS = n[1] / 1000 / rate, velocity = v.velAt >= 0 ? n[v.velAt] : 90;
          if (el("pvReal").checked && window.Sampler.has(v.track)) window.Sampler.note(v.track, at, Math.min(durS, MAX_NOTE_S), n[v.pitchAt], velocity);
          else playNote(at, durS, n[v.pitchAt], velocity, v.sound, v.out);
          if (click && v.clicks) playClick(at);
        }
        i++;
      }
      pointers.set(v.id, i);
    });
    while (beatIndex < beats.length) {
      const t = beats[beatIndex][0] / 1000 + off;
      if (t >= until) break;
      if (metronome && t >= pos - 0.02) playTick(startCtx + (Math.max(t, pos) - startPos) / rate, beats[beatIndex][1] === 1);
      beatIndex++;
    }
  }

  /* El elemento de audio no sigue el reloj con exactitud: se corrige si se aleja */
  function syncMedia(pos) {
    [mediaEl, ...stems.map(s => s.media)].forEach(m => {
      if (m && !m.paused && Math.abs(m.currentTime - pos) > MEDIA_DRIFT_S) m.currentTime = pos;
    });
  }

  /* ---------- Pistas separadas ---------- */
  function setStems(urls) {
    pause();
    stems.forEach(s => { s.media?.pause(); s.gain?.disconnect(); if (s.blobUrl) URL.revokeObjectURL(s.blobUrl); });
    stems = urls.map(url => ({ url, level: 1, buffer: null, gain: null, src: null, media: null }));
    if (!el("previewBlock").hidden) draw();
  }

  function setStemLevel(i, level) {
    const s = stems[i];
    if (!s) return;
    s.level = level;
    if (s.gain) s.gain.gain.value = level;
  }

  const stemLength = (s) => s.buffer?.duration || s.length || 0;

  /* A velocidad normal se decodifican enteras: así arrancan juntas, en el mismo instante del reloj de audio.
     A otra velocidad suenan por elementos de audio y no hace falta: en un celular son 10 s de espera */
  async function loadStems(decode = rate === 1) {
    const missing = stems.filter(s => decode ? !s.buffer : !s.media);
    if (!missing.length) return;
    setMsg("Preparando las pistas separadas…");
    const list = stems;
    const failed = [];
    await Promise.all(missing.map(async s => {
      try {
        if (!s.blob) {
          const res = await fetch(s.url);
          if (!res.ok) throw new Error();
          s.blob = await res.blob();
        }
        if (decode) s.buffer = await ctx.decodeAudioData(await s.blob.arrayBuffer());
        else if (list === stems) await openStemMedia(s);
      } catch { failed.push(s); }
    }));
    if (list !== stems) return;   // mientras tanto se abrió otra canción
    list.forEach(stemGain);
    setMsg(failed.length ? `No pude abrir ${failed.length === 1 ? "una pista" : failed.length + " pistas"}: suenan las demás.` : "", failed.length ? "warn" : undefined);
  }

  function stemGain(s) {
    if (s.gain) return s.gain;
    s.gain = ctx.createGain();
    s.gain.gain.value = s.level;
    s.gain.connect(audioGain);
    return s.gain;
  }

  /* Lee de memoria (blob) para no depender de que el servidor entregue el archivo por trozos */
  function openStemMedia(s) {
    s.blobUrl = URL.createObjectURL(s.blob);
    const media = new Audio();
    media.preservesPitch = true;
    ctx.createMediaElementSource(media).connect(stemGain(s));
    return new Promise((done, fail) => {
      media.addEventListener("loadedmetadata", () => { s.media = media; s.length = media.duration; done(); }, { once: true });
      media.addEventListener("error", () => fail(new Error("pista ilegible")), { once: true });
      media.src = s.blobUrl;
    });
  }

  /* A otra velocidad cada pista va por un elemento de audio, que no cambia el tono */
  function startStems(pos, lead) {
    stems.forEach(s => {
      if (pos >= stemLength(s)) return;
      if (rate === 1 && s.buffer) {
        s.src = ctx.createBufferSource();
        s.src.buffer = s.buffer;
        s.src.connect(s.gain);
        s.src.start(startCtx, pos);
        return;
      }
      if (!s.media) return;
      s.media.playbackRate = rate;
      s.media.currentTime = pos;
    });
    const byMedia = stems.filter(s => s.media && !s.src && pos < stemLength(s));
    if (byMedia.length) {
      mediaTimer = setTimeout(() => byMedia.forEach(s => s.media.play().catch(e => { if (e.name !== "AbortError") setMsg("No pude reproducir las pistas a esta velocidad.", "warn"); })), lead * 1000);
    }
  }

  /* La mezcla de las pistas con su volumen actual, para crear la canción con ella */
  async function renderStemMix() {
    ensureContext();
    await loadStems(true);
    const ready = stems.filter(s => s.buffer);
    if (!ready.length) throw new Error("No pude abrir las pistas separadas.");
    const sampleRate = ready[0].buffer.sampleRate;
    const length = Math.max(...ready.map(s => s.buffer.length));
    const offline = new OfflineAudioContext(2, length, sampleRate);
    ready.forEach(s => {
      if (!s.level) return;
      const src = offline.createBufferSource();
      src.buffer = s.buffer;
      const gain = offline.createGain();
      gain.gain.value = s.level;
      src.connect(gain).connect(offline.destination);
      src.start(0);
    });
    return offline.startRendering();
  }

  function stopStems() {
    stems.forEach(s => {
      if (s.src) { try { s.src.stop(); } catch {} s.src.disconnect(); s.src = null; }
      s.media?.pause();
    });
  }

  function startMedia(pos, lead) {
    if (!mediaEl) {
      mediaEl = new Audio();
      mediaEl.preservesPitch = true;
      ctx.createMediaElementSource(mediaEl).connect(audioGain);
    }
    if (mediaEl.src !== mediaUrl) mediaEl.src = mediaUrl;
    mediaEl.playbackRate = rate;
    mediaEl.currentTime = pos;
    mediaTimer = setTimeout(() => mediaEl.play().catch(() => setMsg("No pude reproducir el audio a esta velocidad.", "warn")), lead * 1000);
  }

  /* Un compás de clics antes de empezar, al tempo del lugar donde se va a empezar */
  function countInPlan(pos) {
    const ms = (pos - offsetS()) * 1000;
    const i = Math.min(lowerBound(beats, ms), beats.length - 2);
    if (i < 0) return null;
    let from = i, to = i + 1;
    while (from > 0 && beats[from][1] !== 1) from--;
    while (to < beats.length - 1 && beats[to][1] !== 1) to++;
    return { count: Math.max(to - from, 2), gap: (beats[i + 1][0] - beats[i][0]) / 1000 / rate };
  }

  async function loadAudio() {
    const file = el("audio").files[0];
    if (!file) { buffer = null; bufferFile = null; return; }
    if (file === bufferFile) return;
    setMsg("Preparando el audio…");
    try {
      buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      bufferFile = file;
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
      mediaUrl = URL.createObjectURL(file);
      setMsg("");
    } catch {
      buffer = null; bufferFile = file;
      setMsg("No pude abrir ese audio aquí: sonarán solo las notas.", "warn");
    }
  }

  /* Si no se pueden cargar, las notas siguen sonando con el sintetizador sencillo */
  async function loadInstruments() {
    if (!el("pvReal").checked) return;
    setMsg("Cargando los instrumentos…");
    try {
      await window.Sampler.load(ctx, notesGain);
      setMsg("");
    } catch {
      setMsg("No pude cargar los instrumentos reales: suena el sintetizador sencillo.", "warn");
    }
  }

  async function play() {
    ensureContext();
    try { localStorage.setItem("previewPlaying", String(Date.now())); } catch {}   // el editor de notas se calla
    el("pvPlay").disabled = true; el("barPlay").disabled = true;
    await ctx.resume();
    await loadInstruments();
    if (!stems.length) await loadAudio();
    // Si la velocidad cambia mientras cargan, se cargan como la nueva las necesita
    for (let loaded = null; stems.length && loaded !== rate;) { loaded = rate; await loadStems(); }
    el("pvPlay").disabled = false; el("barPlay").disabled = false;
    if (!stems.length && !el("audio").files[0]) setMsg("Sin audio cargado: suenan solo las notas. Para probar el desfase, elige el audio arriba.");
    applyVolumes();
    applyTrackGains();
    start(pausedPos >= duration() ? 0 : pausedPos, countIn);
  }

  function start(pos, withCount = false) {
    stopSource();
    startPos = pos;
    const plan = withCount ? countInPlan(pos) : null;
    const lead = plan ? plan.count * plan.gap : 0;
    startCtx = ctx.currentTime + 0.06 + lead;
    playing = true;
    lastClick = -1;
    if (plan) for (let i = 0; i < plan.count; i++) playTick(startCtx - lead + i * plan.gap, i === 0);
    if (stems.length) {
      startStems(pos, startCtx - ctx.currentTime);
    } else if (buffer && pos < buffer.duration) {
      if (rate === 1) {
        source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(audioGain);
        source.start(startCtx, pos);
      } else {
        startMedia(pos, startCtx - ctx.currentTime);
      }
    }
    resetPointers();
    schedule();
    clearInterval(timer);
    timer = setInterval(schedule, 50);
    setPlayIcon(true);
    cancelAnimationFrame(raf);
    const loop = () => { draw(); if (playing) raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
  }

  function stopSource() {
    if (source) { try { source.stop(); } catch {} source.disconnect(); source = null; }
    clearTimeout(mediaTimer);
    mediaEl?.pause();
    stopStems();
  }

  /* Corta también las notas ya programadas: se reconecta su salida */
  function silenceScheduled() {
    if (!ctx) return;
    window.Sampler.silence();
    notesGain.disconnect(); clickGain.disconnect();
    notesGain = ctx.createGain(); notesGain.connect(master);
    clickGain = ctx.createGain(); clickGain.gain.value = 0.5; clickGain.connect(master);
    window.Sampler.setOutput(notesGain);
    trackGains = new Map();
    applyVolumes();
    applyTrackGains();
  }

  function pause() {
    if (!playing) return;
    pausedPos = position();
    playing = false;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    stopSource();
    silenceScheduled();
    setPlayIcon(false);
  }

  function seek(pos) {
    pos = Math.max(0, Math.min(pos, duration()));
    if (playing) { silenceScheduled(); start(pos); }
    else { pausedPos = pos; draw(); }
  }

  /* Cambios que afectan a lo que viene: al sonar, se vuelve a programar desde donde va */
  function reschedule() {
    if (playing) { silenceScheduled(); resetPointers(); }
    draw();
  }

  function setPlayIcon(on) {
    ["pvPlay", "barPlay"].forEach(id => {
      el(id + "Icon").setAttribute("d", on ? "M3 1.5h3.5v13H3zM9.5 1.5H13v13H9.5z" : "M3 1.5v13l11-6.5z");
      el(id).setAttribute("aria-label", on ? "Pausar" : "Reproducir");
    });
  }

  function setMsg(text, kind) {
    el("pvMsg").textContent = text;
    el("pvMsg").className = "pv-msg" + (kind ? " " + kind : "");
  }

  /* ---------- Dibujo ---------- */
  function fit(canvas) {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { g, w: r.width, h: r.height };
  }

  function trackWindow() {
    const zoom = Number(el("pvZoom").value);
    const total = duration();
    if (!zoom || zoom >= total) return [0, total];
    const from = Math.max(0, Math.min(position() - zoom * 0.15, total - zoom));
    return [from, from + zoom];
  }

  function drawBars(g, w, h, from, to) {
    const off = offsetS();
    const pxPerS = w / (to - from);
    const showBeats = pxPerS > 12;
    const i0 = Math.max(0, lowerBound(beats, (from - off) * 1000) - 1);
    for (let i = i0; i < beats.length; i++) {
      const t = beats[i][0] / 1000 + off;
      if (t > to) break;
      if (t < from) continue;
      const down = beats[i][1] === 1;
      if (!down && !showBeats) continue;
      g.fillStyle = down ? COLORS.lineStrong : COLORS.line;
      g.fillRect((t - from) * pxPerS, 0, 1, h);
    }
  }

  function drawTrack(t, index) {
    if (!t.canvas || t.canvas.offsetParent === null) return;
    const { g, w, h } = fit(t.canvas);
    g.clearRect(0, 0, w, h);
    const [from, to] = trackWindow();
    const pxPerS = w / (to - from);
    drawBars(g, w, h, from, to);
    const off = offsetS();
    const span = Math.max(t.max - t.min, 11);
    const pad = 4, noteH = Math.max(2, Math.min(5, (h - pad * 2) / (span + 1)));
    g.fillStyle = TRACK_COLORS[index % TRACK_COLORS.length];
    const i0 = Math.max(0, lowerBound(t.notes, (from - off - MAX_NOTE_S * 2) * 1000));
    for (let i = i0; i < t.notes.length; i++) {
      const n = t.notes[i];
      const s = n[0] / 1000 + off;
      if (s > to) break;
      const e = s + n[1] / 1000;
      if (e < from) continue;
      const y = h - pad - noteH - ((n[2] - t.min) / span) * (h - pad * 2 - noteH);
      g.fillRect((s - from) * pxPerS, y, Math.max(1.5, (e - s) * pxPerS - 0.5), noteH);
    }
    const p = position();
    if (p >= from && p <= to) { g.fillStyle = COLORS.ink; g.fillRect((p - from) * pxPerS, 0, 1.5, h); }
  }

  /* Nombre de la cuerda al aire: "G" y al lado "Sol" */
  function drawStringName(g, pitch, labelW, y) {
    g.textBaseline = "middle";
    g.fillStyle = COLORS.ink2; g.font = "600 12px " + token("--ui"); g.textAlign = "right";
    g.fillText(NOTE_NAMES[pitch % 12], labelW - 34, y);
    g.fillStyle = COLORS.ink3; g.font = "500 11px " + token("--ui"); g.textAlign = "left";
    g.fillText(latinName(pitch), labelW - 30, y);
    g.textBaseline = "alphabetic";
  }

  /* En pantallas angostas se ve menos tiempo, para que las notas no se pisen */
  const tabWindow = (width) => width < 560 ? 4 : 8;

  function drawTab(canvas = el("pvTabCanvas"), arr = currentArr, pos = position()) {
    if (canvas.offsetParent === null) return;
    const { g, w, h } = fit(canvas);
    g.clearRect(0, 0, w, h);
    if (!arr) {
      g.fillStyle = COLORS.ink3; g.font = "14px " + token("--ui"); g.textAlign = "center";
      g.fillText("Activa un arreglo para ver su tablatura", w / 2, h / 2);
      return;
    }
    const labelW = TAB_LABEL_W;
    const laneW = w - labelW;
    const windowS = tabWindow(w);
    const from = pos - windowS * TAB_PLAYHEAD;
    const to = from + windowS;
    const pxPerS = laneW / windowS;
    const off = offsetS();
    const X = (t) => labelW + (t - from) * pxPerS;
    const strings = arr.openStrings.length;
    const top = 26, bottom = 20;
    const gap = (h - top - bottom) / Math.max(strings - 1, 1);
    const Y = (s) => top + s * gap;   // la cuerda grave arriba, como en Rocksmith

    // Compases y pulsos
    let bar = 0;
    for (let i = 0; i < beats.length; i++) {
      const down = beats[i][1] === 1;
      if (down) bar++;
      const t = beats[i][0] / 1000 + off;
      if (t < from) continue;
      if (t > to) break;
      const x = X(t);
      if (x < labelW) continue;
      g.fillStyle = down ? COLORS.lineStrong : COLORS.line;
      g.fillRect(x, top - 8, 1, h - top - bottom + 16);
      if (down) {
        g.fillStyle = COLORS.ink3; g.font = "600 11px " + token("--display"); g.textAlign = "left";
        g.fillText(String(bar), x + 3, 12);
      }
    }

    // Cuerdas
    for (let s = 0; s < strings; s++) {
      g.fillStyle = STRING_COLORS[s];
      g.globalAlpha = 0.65;
      const th = Math.max(1, 2.8 - s * 0.3);
      g.fillRect(labelW, Y(s) - th / 2, laneW, th);
      g.globalAlpha = 1;
      drawStringName(g, arr.openStrings[s], labelW, Y(s));
    }

    // Notas (recortadas para que no invadan los nombres de las cuerdas)
    g.save();
    g.beginPath(); g.rect(labelW, 0, laneW, h); g.clip();
    const notes = arr.notes;
    const k = window.MidiToDlcNumberScale || 1;   // tamaño de los números, elegido en Ajustes de la práctica
    const gemW = 24 * k, gemH = Math.max(Math.min(gap - 3, 18 * k), 15 * k);
    const i0 = lowerBound(notes, (from - off - MAX_NOTE_S * 3) * 1000);
    const active = [];
    g.textAlign = "center"; g.textBaseline = "middle";
    for (let i = i0; i < notes.length; i++) {
      const n = notes[i];
      const t = n[0] / 1000 + off;
      if (t > to + 0.2) break;
      const x = X(t), y = Y(n[2]);
      const len = (n[1] / 1000) * pxPerS;
      if (x + len < labelW) continue;
      const color = STRING_COLORS[n[2]];
      if (len > gemW) {
        g.fillStyle = color; g.globalAlpha = 0.35;
        g.fillRect(x, y - 3, len, 6);
        g.globalAlpha = 1;
      }
      if (pos >= t - 0.001 && pos <= t + Math.max(n[1] / 1000, 0.12)) active.push({ n, y, endX: x + len });
      g.fillStyle = color;
      g.beginPath(); g.roundRect(x - gemW / 2, y - gemH / 2, gemW, gemH, 4); g.fill();
      // En la letra de títulos el 0 se confunde con una D: un traste tiene que leerse sin dudar
      g.fillStyle = "#111"; g.font = `700 ${13 * k}px ` + token("--ui");
      g.fillText(String(n[3]), x, y + 0.5);
    }
    g.textBaseline = "alphabetic";
    g.restore();

    // Línea de reproducción
    g.fillStyle = COLORS.go;
    g.fillRect(X(pos) - 1, 16, 2, h - 26);

    // Lo que suena ahora, grande y con el color de su cuerda sobre la línea de reproducción, hasta que termine la nota
    const nowX = X(pos), bigW = 36 * k, bigH = Math.max(Math.min(gap + 2, 30 * k), 22 * k);
    g.textAlign = "center"; g.textBaseline = "middle";
    active.forEach(({ n, y, endX }) => {
      if (endX <= nowX) return;
      g.save();
      g.shadowColor = COLORS.go; g.shadowBlur = 8;
      g.fillStyle = STRING_COLORS[n[2]];
      g.fillRect(nowX, y - 4, endX - nowX, 8);
      g.restore();
    });
    active.forEach(({ n, y }) => {
      const top = y - bigH / 2;
      const fill = g.createLinearGradient(0, top, 0, top + bigH);
      fill.addColorStop(0, STRING_COLORS[n[2]]);
      fill.addColorStop(0.65, STRING_COLORS[n[2]]);
      fill.addColorStop(1, COLORS.go);
      g.save();
      g.shadowColor = COLORS.go; g.shadowBlur = 16;
      g.fillStyle = fill;
      g.beginPath(); g.roundRect(nowX - bigW / 2, top, bigW, bigH, 6); g.fill();
      g.restore();
      g.fillStyle = "#111"; g.font = `800 ${19 * k}px ` + token("--ui");
      g.fillText(String(n[3]), nowX, y + 0.5);
    });
    g.textBaseline = "alphabetic";
  }

  function draw() {
    if (window.Learn.isOpen()) return;   // la práctica dibuja lo suyo, a pantalla completa
    const total = duration();
    const pos = position();
    SEEK_BARS.forEach(([seekId, timeId]) => {
      el(timeId).textContent = `${fmt(pos)} / ${fmt(total)}`;
      if (!seeking) el(seekId).value = Math.round((pos / total) * 1000);
    });
    el("pvOffset").textContent = `${Math.round(offsetS() * 1000)} ms`;
    drawNow();
    drawBar();
    drawPos();
    if (view === "tracks") tracks.forEach(drawTrack);
    else if (view === "tab") drawTab();
    else if (view === "piano") drawPiano();
    else markScoreBar();
  }

  /* ---------- Notas de cada instrumento en este momento ---------- */
  function toggleMix(t, field) {
    t[field] = !t[field];
    t.buttons[field].forEach(x => x.setAttribute("aria-pressed", String(t[field])));
    applyTrackGains();
    draw();   // el piano muestra solo lo que suena, también en pausa
  }

  /* S y M de una pista: el mismo estado se ve en el panel de notas y en la lista de pistas */
  function mixButtons(t) {
    const make = (label, title, field) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn mini"; b.textContent = label;
      b.title = title; b.setAttribute("aria-label", `${title}: ${t.name}`); b.setAttribute("aria-pressed", String(t[field]));
      b.addEventListener("click", () => toggleMix(t, field));
      t.buttons[field].push(b);
      return b;
    };
    return [make("S", "Solo esta pista", "solo"), make("M", "Silenciar", "muted")];
  }

  function buildNow() {
    const box = el("pvNowList");
    box.innerHTML = "";
    tracks.forEach((t, index) => {
      t.buttons = { solo: [], muted: [] };
      const btns = document.createElement("div");
      btns.className = "now-btns";
      btns.append(...mixButtons(t));
      const item = document.createElement("div");
      item.className = "now-item";
      item.style.setProperty("--c", TRACK_COLORS[index % TRACK_COLORS.length]);
      const name = document.createElement("div");
      name.className = "now-name"; name.textContent = t.name; name.title = t.name;
      const notes = document.createElement("div");
      notes.className = "now-notes"; notes.textContent = "–";
      item.append(name, btns, notes);
      box.append(item);
      t.now = { item, notes, text: "" };
    });
  }

  const longestNote = (notes) => notes.reduce((m, n) => Math.max(m, n[1], NOW_MIN_MS), 0);

  function soundingAt(t, ms) {
    const sounding = [];
    for (let i = lowerBound(t.notes, ms + 1) - 1; i >= 0 && t.notes[i][0] >= ms - t.longest; i--) {
      const n = t.notes[i];
      if (ms < n[0] + Math.max(n[1], NOW_MIN_MS)) sounding.push(n);
    }
    return sounding;
  }

  function pitchesAt(t, ms, pitchAt = 2) {
    return [...new Set(soundingAt(t, ms).map(n => n[pitchAt]))].sort((a, b) => a - b);
  }

  /* Cada nota con sus dos nombres: G4 y debajo Sol. En la batería, la pieza que suena */
  function showNotes(box, t, pitches) {
    if (t.drum) {
      const text = [...new Set(pitches.map(drumName))].join(" ");
      box.textContent = text || "–";
      box.title = text;
      return;
    }
    box.title = pitches.map(p => `${noteName(p)} = ${latinName(p)}`).join(", ");
    if (!pitches.length) { box.textContent = "–"; return; }
    box.replaceChildren(...pitches.map(p => {
      const note = document.createElement("span");
      note.className = "note";
      const name = document.createElement("span");
      name.textContent = noteName(p);
      const latin = document.createElement("small");
      latin.textContent = latinName(p);
      note.append(name, latin);
      return note;
    }));
  }

  /* ---------- Mástil y teclado ---------- */
  const FRET_COUNT = 22;
  const FRET_MARKS = [3, 5, 7, 9, 12, 15, 17, 19, 21];
  const PIANO_WINDOW_S = 4;   // cuánto antes de sonar aparece una nota arriba
  const PIANO_KEYS_H = 120;
  const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11];

  function posSource() {
    if (view === "tab") return currentArr && { frets: currentArr, pitches: currentArr, pitchAt: 4, trackId: currentArr.trackId, fretFirst: true };
    const source = scoreSource();
    if (!source) return null;
    if (source.arrangement) {
      const a = source.arrangement;
      return { frets: a, pitches: a, pitchAt: 4, trackId: a.trackId, fretFirst: true };
    }
    const t = source.track;
    return {
      frets: allTabs.find(a => a.trackId === t.id) || null, pitches: t, pitchAt: 2, trackId: t.id,
      fretFirst: t.program >= 24 && t.program <= 39,
    };
  }

  function drawPos() {
    const box = el("pvPos");
    if (box.hidden) return;
    const source = posSource();
    const canvas = el("pvPosCanvas");
    const { g, w, h } = fit(canvas);
    if (!source) { posKey = null; g.clearRect(0, 0, w, h); return; }
    const mode = source.frets && (posMode === "fret" || (!posMode && source.fretFirst)) ? "fret" : "keys";
    const ms = (position() - offsetS()) * 1000;
    const sounding = soundingAt(mode === "fret" ? source.frets : source.pitches, ms);
    const key = [mode, source.trackId, source.pitchAt, w, h, ...sounding.map(n => `${n[0]}:${n[2]}:${n[3]}`)].join("|");
    if (key === posKey) return;
    posKey = key;
    box.querySelectorAll("[data-pos]").forEach(b => {
      b.setAttribute("aria-pressed", String(b.dataset.pos === mode));
      if (b.dataset.pos === "fret") b.disabled = !source.frets;
    });
    g.clearRect(0, 0, w, h);
    if (mode === "fret") drawFretboard(g, w, h, source.frets, sounding);
    else drawKeyboard(g, w, h, source, sounding);
  }

  function drawFretboard(g, w, h, entry, sounding) {
    const strings = entry.openStrings.length;
    const labelW = 56, top = 12, bottom = 22;
    const cell = (w - labelW) / (FRET_COUNT + 1);
    const gap = (h - top - bottom) / Math.max(strings - 1, 1);
    const X = (fret) => labelW + (fret + 0.5) * cell;
    const Y = (s) => top + s * gap;   // la cuerda grave arriba, como en la tablatura
    g.fillStyle = COLORS.ink3; g.font = "600 11px " + token("--ui"); g.textAlign = "center"; g.textBaseline = "middle";
    for (let f = 1; f <= FRET_COUNT + 1; f++) {
      g.fillStyle = f === 1 ? COLORS.ink2 : COLORS.lineStrong;
      g.fillRect(labelW + f * cell - (f === 1 ? 1.5 : 0.5), top - 4, f === 1 ? 3 : 1, h - top - bottom + 8);
    }
    FRET_MARKS.forEach(f => {
      g.fillStyle = COLORS.ink3;
      if (cell >= 18 || f === 12 || f % 2 === 1) g.fillText(String(f), X(f), h - 8);
    });
    for (let s = 0; s < strings; s++) {
      g.fillStyle = STRING_COLORS[s]; g.globalAlpha = 0.65;
      g.fillRect(labelW, Y(s) - 1, w - labelW, 2);
      g.globalAlpha = 1;
      drawStringName(g, entry.openStrings[s], labelW, Y(s));
    }
    g.textBaseline = "middle";
    const gemW = Math.max(Math.min(cell + 2, 28), 18), gemH = Math.min(gap + 1, 20);
    g.textAlign = "center";
    sounding.forEach(n => {
      const x = X(n[3]), y = Y(n[2]);
      g.save();
      g.shadowColor = COLORS.go; g.shadowBlur = 12;
      g.fillStyle = STRING_COLORS[n[2]];
      g.beginPath(); g.roundRect(x - gemW / 2, y - gemH / 2, gemW, gemH, 4); g.fill();
      g.restore();
      g.fillStyle = "#111"; g.font = "800 13px " + token("--ui");
      g.fillText(String(n[3]), x, y + 0.5);
    });
    g.textBaseline = "alphabetic";
  }

  function pitchRange(t, pitchAt) {
    if (!t.range) {
      const pitches = t.notes.map(n => n[pitchAt]);
      t.range = [Math.min(...pitches), Math.max(...pitches)];
    }
    return t.range;
  }

  /* Las teclas de un do a un si, con dos octavas como mínimo */
  function keyLayout(min, max, w) {
    const lo = min - (min % 12);
    const hi = Math.max(max + (11 - (max % 12)), lo + 23);
    return keysBetween(lo, hi, w);
  }

  function keysBetween(lo, hi, w) {
    const whites = [];
    for (let p = lo; p <= hi; p++) if (WHITE_KEYS.includes(p % 12)) whites.push(p);
    const keyW = w / whites.length, blackW = keyW * 0.62;
    const at = new Map();
    whites.forEach((p, i) => {
      at.set(p, { x: i * keyW + 0.5, w: keyW - 1 });
      if ([0, 2, 5, 7, 9].includes(p % 12) && p + 1 <= hi) at.set(p + 1, { x: (i + 1) * keyW - blackW / 2, w: blackW, black: true });
    });
    return { lo, hi, whites, keyW, blackW, at };
  }

  function drawKeyboard(g, w, h, source, sounding) {
    const [min, max] = pitchRange(source.pitches, source.pitchAt);
    const index = tracks.findIndex(t => t.id === source.trackId);
    const color = TRACK_COLORS[Math.max(index, 0) % TRACK_COLORS.length];
    drawKeys(g, keyLayout(min, max, w), h, new Map(sounding.map(n => [n[source.pitchAt], color])));
  }

  /* pressed: tono → color. allNames: el nombre en todas las teclas blancas, para quien aprende */
  function drawKeys(g, layout, h, pressed, allNames = false) {
    const { hi, whites, keyW, blackW } = layout;
    const blackH = h * 0.6;
    const press = (x, y, kw, kh, color) => {
      g.save();
      g.shadowColor = COLORS.go; g.shadowBlur = 14;
      g.fillStyle = color;
      g.beginPath(); g.roundRect(x, y, kw, kh, 2); g.fill();
      g.restore();
    };
    whites.forEach((p, i) => {
      const x = i * keyW;
      g.fillStyle = "#e9e9ee";
      g.fillRect(x + 0.5, 0, keyW - 1, h);
      if (pressed.has(p)) press(x + 0.5, 0, keyW - 1, h, pressed.get(p));
    });
    whites.forEach((p, i) => {
      if (![0, 2, 5, 7, 9].includes(p % 12) || p + 1 > hi) return;
      const x = (i + 1) * keyW - blackW / 2;
      g.fillStyle = "#16171b";
      g.fillRect(x, 0, blackW, blackH);
      if (pressed.has(p + 1)) press(x, 0, blackW, blackH, pressed.get(p + 1));
    });
    // Con el teclado entero en una pantalla angosta los nombres ya no caben
    if (keyW < 14) return;
    g.textAlign = "center"; g.textBaseline = "alphabetic";
    whites.forEach((p, i) => {
      const labelled = allNames || pressed.has(p) || p % 12 === 0;
      if (!labelled) return;
      g.fillStyle = "#111"; g.font = (pressed.has(p) ? "800 " : "600 ") + "11px " + token("--ui");
      const x = (i + 0.5) * keyW;
      g.fillText(noteName(p), x, h - 18);
      g.font = "600 11px " + token("--ui");
      g.fillText(latinName(p), x, h - 6);
    });
    whites.forEach((p, i) => {
      if (![0, 2, 5, 7, 9].includes(p % 12) || !pressed.has(p + 1)) return;
      // La tecla negra puede ser más angosta que el nombre: se escribe sobre un fondo para que se lea encima de las vecinas
      const x = (i + 1) * keyW;
      g.font = "800 10px " + token("--ui");
      const labelW = Math.max(g.measureText(NOTE_NAMES[(p + 1) % 12]).width, g.measureText(latinName(p + 1)).width) + 6;
      g.fillStyle = "#e9e9ee";
      g.beginPath(); g.roundRect(x - labelW / 2, blackH - 28, labelW, 25, 2); g.fill();
      g.fillStyle = "#111";
      g.fillText(NOTE_NAMES[(p + 1) % 12], x, blackH - 17);
      g.fillText(latinName(p + 1), x, blackH - 6);
    });
  }

  /* ---------- Piano: las notas caen sobre el teclado ---------- */
  function pianoTracks() {
    const value = el("pvPianoSource").value;
    if (value !== "all") return tracks.filter(t => t.id === value);
    const anySolo = tracks.some(t => t.solo);
    return tracks.filter(t => !t.drum && (anySolo ? t.solo : !t.muted));
  }

  /* Con todas las pistas el teclado no cambia de tamaño aunque se silencie alguna */
  function pianoLayout(w) {
    const value = el("pvPianoSource").value;
    const range = tracks.filter(t => !t.drum && t.notes.length && (value === "all" || t.id === value));
    if (!range.length) return null;
    return keyLayout(Math.min(...range.map(t => t.min)), Math.max(...range.map(t => t.max)), w);
  }

  const pianoHit = (h) => h - Math.min(PIANO_KEYS_H, h * 0.25);

  function drawPianoNote(g, note, hit) {
    const { key, color, y, height, sounding, pitch } = note;
    g.save();
    if (sounding) { g.shadowColor = COLORS.go; g.shadowBlur = 6; }
    g.fillStyle = color;
    g.beginPath(); g.roundRect(key.x + 0.5, y, key.w - 1, height, 3); g.fill();
    g.restore();
    if (key.w < 14 || height < 14) return;
    const bottom = Math.min(y + height, hit);
    const tall = key.w >= 22 && bottom - y >= 28;
    g.fillStyle = "#111"; g.font = "700 11px " + token("--ui");
    g.fillText(NOTE_NAMES[pitch % 12], key.x + key.w / 2, bottom - (tall ? 16 : 4));
    if (tall) { g.font = "600 10px " + token("--ui"); g.fillText(latinName(pitch), key.x + key.w / 2, bottom - 4); }
  }

  function drawPiano() {
    const canvas = el("pvPianoCanvas");
    if (canvas.offsetParent === null) return;
    const { g, w, h } = fit(canvas);
    g.clearRect(0, 0, w, h);
    const layout = pianoLayout(w);
    if (!layout) {
      g.fillStyle = COLORS.ink3; g.font = "14px " + token("--ui"); g.textAlign = "center";
      g.fillText("Esta pista no tiene notas para mostrar", w / 2, h / 2);
      return;
    }
    const hit = pianoHit(h);
    const pxPerS = hit / PIANO_WINDOW_S;
    const off = offsetS();
    const ms = (position() - off) * 1000;
    const Y = (noteMs) => hit - ((noteMs - ms) / 1000) * pxPerS;

    g.save();
    g.beginPath(); g.rect(0, 0, w, hit); g.clip();

    // Una guía en cada do, y los compases como líneas que bajan con las notas
    layout.whites.filter(p => p % 12 === 0).forEach(p => {
      g.fillStyle = COLORS.line;
      g.fillRect(layout.at.get(p).x, 0, 1, hit);
    });
    let bar = 0;
    g.textAlign = "left"; g.textBaseline = "alphabetic";
    for (const beat of beats) {
      const down = beat[1] === 1;
      if (down) bar++;
      if (beat[0] < ms) continue;
      if (beat[0] > ms + PIANO_WINDOW_S * 1000) break;
      const y = Y(beat[0]);
      g.fillStyle = down ? COLORS.lineStrong : COLORS.line;
      g.fillRect(0, y, w, 1);
      if (down) {
        g.fillStyle = COLORS.ink3; g.font = "600 11px " + token("--ui");
        g.fillText(String(bar), 4, y - 3);
      }
    }

    const notes = [];
    const pressed = new Map();
    pianoTracks().forEach(t => {
      const color = TRACK_COLORS[tracks.indexOf(t) % TRACK_COLORS.length];
      for (let i = lowerBound(t.notes, ms - t.longest); i < t.notes.length; i++) {
        const n = t.notes[i];
        if (n[0] > ms + PIANO_WINDOW_S * 1000) break;
        if (n[0] + n[1] < ms) continue;
        const key = layout.at.get(n[2]);
        if (!key) continue;
        const sounding = n[0] <= ms;
        if (sounding) pressed.set(n[2], color);
        const y = Y(n[0] + n[1]);
        notes.push({ key, color, y, height: Math.max(Y(n[0]) - y, 4), sounding, pitch: n[2] });
      }
    });
    g.textAlign = "center"; g.textBaseline = "alphabetic";
    // Las de teclas negras encima: son más angostas y quedarían tapadas
    notes.filter(n => !n.key.black).forEach(n => drawPianoNote(g, n, hit));
    notes.filter(n => n.key.black).forEach(n => drawPianoNote(g, n, hit));
    g.restore();

    g.save();
    g.translate(0, hit);
    drawKeys(g, layout, h - hit, pressed);
    g.restore();
    g.fillStyle = COLORS.go;
    g.fillRect(0, hit - 1, w, 2);
  }

  function fillPianoSources() {
    const select = el("pvPianoSource");
    select.innerHTML = "";
    select.add(new Option("Todas las pistas", "all"));
    tracks.filter(t => !t.drum).forEach(t => select.add(new Option(t.name, t.id)));
  }

  /* ---------- Barra de reproducción ---------- */
  function currentTrack() {
    let id = pickedId;
    if (view === "tab" && currentArr) id = currentArr.trackId;
    else if (view === "score") id = posSource()?.trackId ?? id;
    else if (view === "piano" && el("pvPianoSource").value !== "all") id = el("pvPianoSource").value;
    return tracks.find(t => t.id === id) || tracks.find(t => !t.drum) || tracks[0] || null;
  }

  /* Elegir una pista la muestra en la pestaña abierta */
  function pickTrack(t) {
    pickedId = t.id;
    if (view === "tab") el("pvArrs").querySelector(`[data-track="${CSS.escape(t.id)}"]`)?.click();
    else if (view === "score" && !t.drum) {
      el("pvScoreSource").value = t.id;
      el("pvScoreSource").dispatchEvent(new Event("change"));
    } else if (view === "piano" && !t.drum && el("pvPianoSource").value !== "all") {
      el("pvPianoSource").value = t.id;
      el("pvPianoSource").dispatchEvent(new Event("change"));
    }
    draw();
  }

  function buildBarTracks() {
    el("barTrackList").replaceChildren(...tracks.map((t, index) => {
      const row = document.createElement("div");
      row.className = "pop-track";
      row.style.setProperty("--c", TRACK_COLORS[index % TRACK_COLORS.length]);
      const name = document.createElement("button");
      name.type = "button"; name.textContent = t.name; name.title = t.name; name.dataset.trackRow = t.id;
      name.addEventListener("click", () => pickTrack(t));
      const btns = document.createElement("div");
      btns.className = "now-btns";
      btns.append(...mixButtons(t));
      row.append(name, btns);
      return row;
    }));
  }

  /* El nombre del acorde sale de las notas que suenan; si una no encaja, se prueba sin ella (suele ser la melodía) */
  function chordName(pitches) {
    if (pitches.length < 2) return "";
    const bass = pitches[0] % 12;
    const classes = [...new Set(pitches.map(p => p % 12))];
    const roots = [bass, ...classes.filter(c => c !== bass)];
    const match = (set) => {
      for (const root of roots) {
        if (!set.includes(root)) continue;
        const intervals = set.map(c => (c - root + 12) % 12).sort((a, b) => a - b).join();
        const chord = CHORDS.find(c => c[0].join() === intervals);
        if (chord) return `${NOTE_NAMES[root]}${chord[1]} = ${LATIN_NAMES[root]}${chord[2]}`;
      }
      return "";
    };
    return match(classes) || (classes.length > 3 ? classes.map(c => match(classes.filter(x => x !== c))).find(Boolean) || "" : "");
  }

  function drawBar() {
    const t = currentTrack();
    ["barSolo", "barMute"].forEach((id, i) => {
      const field = i ? "muted" : "solo";
      el(id).disabled = !t;
      el(id).setAttribute("aria-pressed", String(!!t?.[field]));
      el(id).title = `${i ? "Silenciar" : "Solo"}${t ? ": " + t.name : ""} (${i ? "M" : "Alt+M"})`;
    });
    el("barPrint").disabled = view !== "score";
    el("barPrintTab").disabled = !currentArr?.notes.length;
    el("barChord").hidden = !chordsOn;
    if (chordsOn) {
      const ms = (position() - offsetS()) * 1000;
      const anySolo = tracks.some(x => x.solo);
      const sounding = tracks.filter(x => !x.drum && (anySolo ? x.solo : !x.muted)).flatMap(x => pitchesAt(x, ms));
      el("barChord").textContent = chordName(sounding.sort((a, b) => a - b)) || "–";
    }
    document.querySelectorAll("[data-track-row]").forEach(b => b.setAttribute("aria-current", String(b.dataset.trackRow === t?.id)));
  }

  function showLoop() {
    const text = loopActive() ? `${fmt(loopRange.a)}–${fmt(loopRange.b)}`
      : loopRange.a != null ? `empieza en ${fmt(loopRange.a)}, falta el fin` : "sin marcar";
    el("barLoopValue").textContent = text;
    el("barLoopLabel").textContent = loopActive() ? text : "Bucle";
    el("barLoop").setAttribute("aria-pressed", String(loopActive()));
  }

  const beatTimes = () => beats.map(b => b[0] / 1000 + offsetS());

  function nearestBeat(pos) {
    const times = beatTimes();
    return times.length ? times.reduce((best, t) => Math.abs(t - pos) < Math.abs(best - pos) ? t : best, times[0]) : pos;
  }

  /* Del compás que está sonando hasta el siguiente */
  function loopCurrentBar() {
    const downs = beats.filter(b => b[1] === 1).map(b => b[0] / 1000 + offsetS());
    const pos = position();
    let i = downs.length - 1;
    while (i > 0 && downs[i] > pos) i--;
    if (i < 0 || i + 1 >= downs.length) return;
    setLoop(downs[i], downs[i + 1]);
  }

  function setLoop(a, b) {
    loopRange = { a, b };
    showLoop();
    reschedule();
  }

  function setRate(percent) {
    const pos = position();
    rate = percent / 100;
    el("barSpeedRange").value = percent;
    el("barSpeedValue").textContent = el("barSpeedLabel").textContent = `${percent}%`;
    if (playing && stems.some(s => !s.buffer && !s.media || rate !== 1 && !s.media)) {
      // Al pasar de normal a otra velocidad faltan los elementos de audio: se abren y sigue donde iba
      pause();
      pausedPos = pos;
      play();
    } else if (playing) { silenceScheduled(); start(pos); }
  }

  function setSourceMode(mode) {
    sourceMode = mode;
    document.querySelectorAll("[data-source]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.source === mode)));
    applyVolumes();
  }

  function setToggle(id, on) { el(id).setAttribute("aria-pressed", String(on)); return on; }

  const POPS = [["barTracks", "popTracks"], ["barSpeed", "popSpeed"], ["barLoop", "popLoop"], ["barTone", "popTone"], ["barPrintTab", "popPrintTab"]];

  function togglePop(openId) {
    POPS.forEach(([button, pop]) => {
      const open = button === openId && el(pop).hidden;
      el(pop).hidden = !open;
      el(button).setAttribute("aria-expanded", String(open));
    });
  }

  function initBar() {
    el("barPlay").addEventListener("click", () => el("pvPlay").click());
    el("barStart").addEventListener("click", () => seek(loopActive() ? loopRange.a : 0));
    POPS.forEach(([button]) => el(button).addEventListener("click", () => togglePop(button)));
    document.addEventListener("click", (ev) => {
      if (!ev.target.closest?.(".pop, #barTracks, #barSpeed, #barLoop, #barTone, #barPrintTab")) togglePop(null);
    });
    el("pvReal").addEventListener("change", async () => {
      if (ctx) await loadInstruments();
      reschedule();
    });
    el("barSpeedRange").addEventListener("input", () => setRate(Number(el("barSpeedRange").value)));
    document.querySelectorAll("[data-speed]").forEach(b => b.addEventListener("click", () => setRate(Number(b.dataset.speed))));
    document.querySelectorAll("[data-source]").forEach(b => b.addEventListener("click", () => setSourceMode(b.dataset.source)));
    el("loopBar").addEventListener("click", loopCurrentBar);
    el("loopA").addEventListener("click", () => setLoop(nearestBeat(position()), loopRange.b));
    el("loopB").addEventListener("click", () => setLoop(loopRange.a ?? 0, nearestBeat(position())));
    el("loopClear").addEventListener("click", () => setLoop(null, null));
    el("barSolo").addEventListener("click", () => { const t = currentTrack(); if (t) toggleMix(t, "solo"); });
    el("barMute").addEventListener("click", () => { const t = currentTrack(); if (t) toggleMix(t, "muted"); });
    el("barCount").addEventListener("click", () => { countIn = setToggle("barCount", !countIn); });
    el("barMetro").addEventListener("click", () => { metronome = setToggle("barMetro", !metronome); });
    el("barChords").addEventListener("click", () => { chordsOn = setToggle("barChords", !chordsOn); draw(); });
    el("barPrint").addEventListener("click", () => window.print());
    const showSheets = async () => {
      el("tpSheetsInfo").textContent = await window.TabPrint.estimate();
      // Cada opción dice cuántas hojas salen de verdad con el número y la nota elegidos
      const plural = (n) => n === 1 ? "1 hoja" : `${n} hojas`;
      (await window.TabPrint.sheetsByChoice()).forEach(({ choice, pages, fits }) => {
        const option = [...el("tpSheets").options].find(o => o.value === String(choice));
        if (!option) return;
        option.textContent = choice === "auto" ? `Auto (tamaño normal): ${plural(pages)}`
          : !fits ? `${plural(choice)}: no cabe, salen ${pages}`
          : pages < choice ? `${plural(choice)} (salen ${pages}, ya no crece más)` : plural(choice);
      });
    };
    const TAB_FIELDS = [["tpSheets", "sheets"], ["tpSize", "size"], ["tpNames", "names"], ["tpPaper", "paper"]];
    el("barPrintTab").addEventListener("click", () => {
      const o = window.TabPrint.getOptions();
      TAB_FIELDS.forEach(([id, key]) => { el(id).value = String(o[key]); });
      el("tpSheetsInfo").textContent = "Calculando…";
      showSheets();
    });
    TAB_FIELDS.forEach(([id]) => el(id).addEventListener("change", () => {
      window.TabPrint.setOptions(Object.fromEntries(TAB_FIELDS.map(([i, key]) => [key, el(i).value])));
      window.Library?.touch();
      showSheets();
    }));
    el("tpPrintGo").addEventListener("click", () => { togglePop(null); window.TabPrint.print(); });
    document.querySelectorAll("[data-tone]").forEach(b => b.addEventListener("click", () => {
      togglePop(null);
      pause();
      window.Library.transpose(Number(b.dataset.tone));
    }));
    el("pvStd").addEventListener("click", () => {
      if (currentArr) window.setStandard?.(currentArr.key, !currentArr.playable);
    });
    document.addEventListener("keydown", onShortcut);
  }

  const SOURCE_ORDER = ["audio", "both", "notes"];

  function onShortcut(ev) {
    const key = ev.key.toLowerCase();
    const target = ev.target;
    if (window.Learn.isOpen() || window.Acoustic.isOpen()) return;
    const typing = target.closest?.("input:not([type=range]):not([type=checkbox]), select, textarea");
    // Espacio en un botón ya lo pulsa, y las flechas en un deslizador ya lo mueven
    const native = (key === " " && target.closest?.("button")) || (key.startsWith("arrow") && target.matches?.("input[type=range]"));
    if (el("previewBlock").hidden || ev.ctrlKey || ev.metaKey || typing || native) {
      if (key === "escape") togglePop(null);
      return;
    }
    const actions = {
      " ": () => el("barPlay").click(), backspace: () => el("barStart").click(),
      arrowleft: () => seek(position() - SEEK_STEP_S), arrowright: () => seek(position() + SEEK_STEP_S),
      t: () => el("barTracks").click(), s: () => el("barSpeed").click(), l: () => el("barLoop").click(),
      m: () => el(ev.altKey ? "barSolo" : "barMute").click(), c: () => el("barCount").click(), n: () => el("barMetro").click(),
      a: () => el("barChords").click(), p: () => el("barPrint").click(),
      v: () => document.querySelector(`[data-source="${SOURCE_ORDER[(SOURCE_ORDER.indexOf(sourceMode) + 1) % 3]}"]`).click(),
      escape: () => togglePop(null),
    };
    if (!actions[key]) return;
    ev.preventDefault();
    actions[key]();
  }

  function drawNow() {
    const ms = (position() - offsetS()) * 1000;
    tracks.forEach(t => {
      const pitches = pitchesAt(t, ms);
      const text = pitches.join(" ");
      if (text === t.now.text) return;
      t.now.text = text;
      showNotes(t.now.notes, t, pitches);
      t.now.item.classList.toggle("on", !!text);
    });
    if (currentArr) {
      // En la tablatura, la nota tal como se toca: si el arreglo la subió de octava, aquí se ve así
      const pitches = pitchesAt(currentArr, ms, 4);
      showNotes(el("pvTabNowNotes"), currentArr, pitches);
      el("pvTabNow").classList.toggle("on", pitches.length > 0);
    }
  }

  /* ---------- Pistas ---------- */
  function buildTracks() {
    buildNow();
    buildBarTracks();
    const box = el("pvTracks");
    box.innerHTML = "";
    tracks.forEach(t => {
      const row = document.createElement("div");
      row.className = "track";
      const info = document.createElement("div");
      info.className = "track-info";
      const name = document.createElement("div");
      name.className = "track-name"; name.textContent = t.name; name.title = t.name;
      const sub = document.createElement("div");
      sub.className = "track-sub";
      sub.textContent = t.drum ? `${t.notes.length} golpes · percusión` : `${t.notes.length} notas · ${noteName(t.min)}–${noteName(t.max)} (${latinName(t.min)}–${latinName(t.max)})`;
      const btns = document.createElement("div");
      btns.className = "track-btns";
      btns.append(...mixButtons(t));
      info.append(name, btns, sub);
      const canvas = document.createElement("canvas");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Notas de ${t.name}`);
      canvas.addEventListener("click", (ev) => {
        const r = canvas.getBoundingClientRect();
        const [from, to] = trackWindow();
        seek(from + ((ev.clientX - r.left) / r.width) * (to - from));
      });
      canvas.title = "Doble clic: abrir esta pista en el editor de notas";
      canvas.addEventListener("dblclick", () => openEditor(t));
      row.append(info, canvas);
      box.append(row);
      t.canvas = canvas; t.row = row;
    });
    applyTrackGains();
  }

  /* El editor trabaja sobre el MIDI guardado en la biblioteca: sin canción guardada no hay qué editar */
  function openEditor(t) {
    const id = window.Library?.currentId();
    if (!id) { setMsg("Para editar las notas, la canción tiene que estar en la biblioteca.", "warn"); return; }
    // En el editor se escucha la pista con sus notas: aquí la canción se detiene para que no suenen las dos
    pause();
    const at = position().toFixed(2);
    // El desfase va en la dirección: el de la pantalla puede no haberse guardado todavía
    const offset = Number(el("offset").value) || 0;
    window.open(`editor.html?song=${encodeURIComponent(id)}&midi=${t.file}&part=${encodeURIComponent(t.part)}&t=${at}&offset=${offset}`, "_blank");
  }

  function setMidi(files) {
    pause();
    pausedPos = 0;
    trackGains = new Map();
    if (!files) {
      window.Learn.setState(null);   // los récords son de cada canción
      tracks = []; beats = []; arrangements = []; allTabs = []; currentArr = null; midiFiles = []; score = null; posKey = null;
      el("previewBlock").hidden = true;
      el("barPlayer").hidden = true;
      togglePop(null);
      return;
    }
    el("barPlayer").hidden = false;
    pickedId = null;
    loopRange = { a: null, b: null };
    showLoop();
    const multi = files.length > 1;
    midiFiles = files;
    score = null;
    beats = files[0]?.beats || [];
    const toTrack = (f, p, drum) => ({
      id: `${f.file}|${p.id}`, file: f.file, part: p.id, drum, bass: p.looksLikeBass,
      name: (multi ? f.fileName + " · " : "") + p.name,
      program: p.program, min: p.minPitch, max: p.maxPitch,
      notes: p.events, longest: longestNote(p.events),
      solo: false, muted: false, canvas: null, row: null, now: null,
    });
    tracks = files.flatMap(f => [...f.parts.map(p => toTrack(f, p, false)), ...f.drums.map(p => toTrack(f, p, true))]);
    window.Sampler.setTracks(tracks);
    el("previewBlock").hidden = false;
    fillPianoSources();
    buildTracks();
    setMsg("");
    draw();
    arrangementsChanged();
  }

  /* ---------- Tablatura ---------- */
  function arrangementsChanged() {
    clearTimeout(previewTimer);
    if (el("previewBlock").hidden) return;
    previewTimer = setTimeout(loadArrangements, 150);
  }

  /* Las pistas que no van en un arreglo también se digitan, solo para verlas: en bajo si son graves, si no en guitarra */
  function extraTabRequests(list) {
    const used = new Set(list.map(a => `${a.file}|${a.part}`));
    return tracks.filter(t => !t.drum && !used.has(t.id)).map(t => {
      const instrument = t.bass || (t.min < 40 && t.max <= 67) ? "bass" : "lead";
      return { track: t, request: { file: t.file, part: t.part, instrument, tuning: el("tuning-" + instrument).value } };
    });
  }

  async function loadArrangements() {
    const mine = ++previewToken;
    const list = currentArrangements();
    const extras = extraTabRequests(list);
    if (!el("midi").files.length || !list.length && !extras.length) { setArrangements([], []); return; }
    el("pvTabInfo").textContent = "Calculando la digitación…";
    const fd = new FormData();
    [...el("midi").files].forEach(f => fd.append("midi", f));
    fd.set("arrangements", JSON.stringify([...list, ...extras.map(e => e.request)]));
    try {
      const r = await (await fetch("/api/preview", { method: "POST", body: fd })).json();
      if (mine !== previewToken) return;
      if (!r.ok) { setArrangements([], []); el("pvTabInfo").textContent = r.error || "No se pudo calcular."; return; }
      lastPreview = { arrangements: fd.get("arrangements"), response: r };
      const sorted = (a) => [...a.notes].sort((x, y) => x[0] - y[0]);
      setArrangements(
        r.arrangements.slice(0, list.length).map((a, i) => ({
          ...a, key: list[i].instrument, file: list[i].file, name: ARRS.find(x => x.key === list[i].instrument).name,
          trackId: `${list[i].file}|${list[i].part}`, notes: sorted(a), longest: longestNote(a.notes),
        })),
        r.arrangements.slice(list.length).map((a, i) => ({
          ...a, key: "track:" + extras[i].track.id, file: extras[i].track.file, name: extras[i].track.name, track: extras[i].track,
          trackId: extras[i].track.id, notes: sorted(a), longest: longestNote(a.notes),
        })));
    } catch (e) {
      if (mine === previewToken) el("pvTabInfo").textContent = String(e);
    }
  }

  function setArrangements(list, extras) {
    arrangements = list;
    const all = [...list, ...extras];
    allTabs = all;
    el("learnOpen").disabled = !all.length;
    el("studyOpen").disabled = !all.length;
    el("acousticOpen").disabled = !all.length;
    posKey = null;
    const wanted = pending?.tab ?? currentArr?.key;
    const keep = all.find(a => a.key === wanted);
    selectArr(keep || list.find(a => a.key === "bass") || all[0] || null);
    const box = el("pvArrs");
    box.innerHTML = "";
    const addButton = (a, className) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = className; b.textContent = a.name; b.title = a.name;
      b.dataset.track = a.trackId;
      b.setAttribute("aria-pressed", String(a === currentArr));
      b.addEventListener("click", () => {
        selectArr(a);
        box.querySelectorAll("button").forEach(c => c.setAttribute("aria-pressed", String(c === b)));
      });
      box.append(b);
    };
    list.forEach(a => addButton(a, "btn mini"));
    if (extras.length) {
      const label = document.createElement("span");
      label.className = "arr-sep"; label.textContent = "Otras pistas";
      box.append(label);
      extras.forEach(a => addButton(a, "btn mini track-tab"));
    }
    fillScoreSources();
    pending = null;
    if (view === "score") { renderScore(); reschedule(); }
  }

  /* ---------- Partitura ---------- */
  function scoreSource() {
    const value = el("pvScoreSource").value;
    if (value.startsWith("arr:")) {
      const arrangement = arrangements.find(a => a.key === value.slice(4));
      return arrangement ? { arrangement } : null;
    }
    const track = tracks.find(t => t.id === value);
    return track ? { track } : null;
  }

  function fillScoreSources() {
    const select = el("pvScoreSource");
    const before = pending?.score ?? select.value;
    select.innerHTML = "";
    const addGroup = (label, items) => {
      if (!items.length) return;
      const group = document.createElement("optgroup");
      group.label = label;
      items.forEach(([value, text]) => {
        const option = document.createElement("option");
        option.value = value; option.textContent = text;
        group.append(option);
      });
      select.append(group);
    };
    addGroup("Arreglos, como se exportan", arrangements.map(a => ["arr:" + a.key, `${a.name} (${a.partName})`]));
    addGroup("Pistas del MIDI", tracks.filter(t => !t.drum).map(t => [t.id, t.name]));
    const values = [...select.options].map(o => o.value);
    select.value = values.includes(before) ? before : (values.includes("arr:bass") ? "arr:bass" : values[0] || "");
  }

  function renderScore() {
    const box = el("pvScore");
    const source = scoreSource();
    const width = box.clientWidth - 16;
    const key = el("pvScoreSource").value;
    if (!source || width <= 0) { box.textContent = ""; el("pvScoreInfo").textContent = ""; score = null; return; }
    if (score && score.key === key && score.width === width && score.notes === (source.arrangement || source.track).notes) return;

    const arrangement = source.arrangement;
    const notes = arrangement ? arrangement.notes : source.track.notes;
    const file = midiFiles.find(f => f.file === (arrangement ? arrangement.file : source.track.file)) || midiFiles[0];
    const built = ScoreBuilder.build({
      notes: notes.map(n => ({ ms: n[0], dur: n[1], pitch: arrangement ? n[4] : n[2] })),
      beats: file.beats, ticksPerQuarter: file.ticksPerQuarter, key: file.key,
      instrument: arrangement ? arrangement.key : null,
    });
    if (!built) { box.textContent = "Esta pista no tiene notas para mostrar."; score = null; return; }

    const scale = width < 560 ? 0.85 : 1;
    // abcjs le fija el ancho al elemento que recibe: con uno interno, el recuadro sigue el tamaño de la ventana
    const paper = document.createElement("div");
    box.replaceChildren(paper);
    ABCJS.renderAbc(paper, built.abc, {
      add_classes: true, foregroundColor: COLORS.ink, paddingleft: 0, paddingright: 0, paddingtop: 6, paddingbottom: 6,
      scale, staffwidth: width - 24,   // abcjs suma unos márgenes propios al ancho del pentagrama
      wrap: { minSpacing: 1.3, maxSpacing: 2.4, preferredMeasuresPerLine: width < 560 ? 2 : 4 },
    });

    const parts = [`Tonalidad ${built.keyName} = ${latinKey(built.keyName)}${built.keyFromMidi ? "" : " (estimada)"}`, `compás ${built.meter}`, `${built.bars.length} compases`];
    if (built.shortened) parts.push(`${built.shortened} notas recortadas porque se solapan`);
    if (!built.precise) parts.push("ritmo aproximado a semicorcheas");
    el("pvScoreInfo").textContent = parts.join(" · ");
    score = { key, width, notes, bars: built.bars, current: -1, elements: new Map() };
    markScoreBar();
  }

  function barElements(index) {
    // abcjs reinicia abcjs-m en cada línea; abcjs-mm cuenta desde el inicio. El número de compás va marcado con el compás anterior
    if (!score.elements.has(index)) score.elements.set(index, [...el("pvScore").querySelectorAll(`.abcjs-mm${index}:not(.abcjs-bar-number):not(.abcjs-bar)`)]);
    return score.elements.get(index);
  }

  /* Compás que está sonando: se resalta y se mantiene a la vista */
  function markScoreBar() {
    if (!score) return;
    const ms = (position() - offsetS()) * 1000;
    let lo = 0, hi = score.bars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (score.bars[mid].ms <= ms) lo = mid; else hi = mid - 1;
    }
    if (lo === score.current) return;
    if (score.current >= 0) barElements(score.current).forEach(e => e.classList.remove("abcjs-playing"));
    const now = barElements(lo);
    now.forEach(e => e.classList.add("abcjs-playing"));
    score.current = lo;
    if (now[0]) {
      const box = el("pvScore");
      const b = box.getBoundingClientRect(), r = now[0].getBoundingClientRect();
      if (r.top < b.top + 20 || r.bottom > b.bottom - 90) box.scrollTop += r.top - b.top - 40;
    }
  }

  function selectArr(a) {
    currentArr = a;
    el("pvTabNow").hidden = !a;
    if (a) {
      const index = tracks.findIndex(t => t.id === a.trackId);
      el("pvTabNow").style.setProperty("--c", TRACK_COLORS[Math.max(index, 0) % TRACK_COLORS.length]);
      el("pvTabNowName").textContent = a.partName;
      el("pvTabNowName").title = a.partName;
    }
    const info = el("pvTabInfo");
    if (!a) info.textContent = "";
    else {
      const out = a.notes.length, lost = a.midiNotes - out;
      info.textContent = `${a.partName}: ${out} de ${a.midiNotes} notas` +
        (lost > 0 ? ` (${lost} no entran, sobre todo por acordes de más notas de las que se pueden tocar)` : "") +
        (a.octaveDown ? " · se bajó una octava" : "") +
        (a.playable ? ` · en estándar E A D G${a.moved ? ` (${a.moved} notas cambiaron de octava para caber)` : ""}` : "") +
        (a.track ? " · solo para revisar, no se exporta" : "");
    }
    // Botón para pasar el bajo a estándar de 4 cuerdas, o volver a su afinación
    const std = el("pvStd");
    const offer = a && !a.track && (a.playable || window.canStandard?.(a.key));
    std.hidden = !offer;
    if (offer) std.textContent = a.playable ? "Volver a la afinación original" : "Pasar a estándar 4 cuerdas";
    reschedule();
  }

  function setView(next) {
    view = next;
    [["tracks", "tabTracks", "panelTracks"], ["tab", "tabTab", "panelTab"], ["score", "tabScore", "panelScore"], ["piano", "tabPiano", "panelPiano"], ["geo", "tabGeo", "panelGeo"]].forEach(([name, tab, panel]) => {
      el(tab).setAttribute("aria-selected", String(name === next));
      el(panel).hidden = name !== next;
    });
    const host = next === "tab" ? "pvPosTab" : next === "score" ? "pvPosScore" : null;
    el("pvPos").hidden = !host;
    if (host) el(host).append(el("pvPos"));
    el("pvPosInfo").textContent = next === "score" ? "Haz clic en una nota de la partitura para ver dónde se toca." : "";
    posKey = null;
    if (next === "score") renderScore();
    reschedule();
  }

  /* ---------- Ajustes guardados ---------- */
  function getState() {
    return {
      audioVol: Number(el("pvAudioVol").value), notesVol: Number(el("pvNotesVol").value),
      click: el("pvClick").checked, real: el("pvReal").checked, zoom: el("pvZoom").value, view, posMode,
      learn: window.Learn.getState(),
      tab: pending ? pending.tab : currentArr?.key ?? null,
      score: pending ? pending.score : el("pvScoreSource").value || null,
      piano: el("pvPianoSource").value,
      speed: Math.round(rate * 100), source: sourceMode, loop: loopRange, countIn, metronome, chords: chordsOn, picked: pickedId,
      mix: tracks.filter(t => t.solo || t.muted).map(t => [t.id, t.solo, t.muted]),
      position: Math.round(position() * 100) / 100,
      tabPrint: window.TabPrint?.getOptions(),
      stems: window.Stems?.getState(),
    };
  }

  function setState(saved) {
    if (!saved) return;
    pending = { tab: saved.tab, score: saved.score };
    el("pvAudioVol").value = saved.audioVol;
    el("pvNotesVol").value = saved.notesVol;
    el("pvClick").checked = !!saved.click;
    el("pvReal").checked = saved.real !== false;
    window.Learn.setState(saved.learn);
    el("pvZoom").value = saved.zoom;
    posMode = saved.posMode ?? null;
    if (tracks.some(t => t.id === saved.piano && !t.drum)) el("pvPianoSource").value = saved.piano;
    setRate(saved.speed || 100);
    setSourceMode(saved.source || "both");
    loopRange = saved.loop || { a: null, b: null };
    showLoop();
    countIn = setToggle("barCount", !!saved.countIn);
    metronome = setToggle("barMetro", !!saved.metronome);
    chordsOn = setToggle("barChords", !!saved.chords);
    pickedId = saved.picked ?? null;
    applyVolumes();
    (saved.mix || []).forEach(([id, solo, muted]) => {
      const t = tracks.find(x => x.id === id);
      if (!t) return;
      t.solo = solo; t.muted = muted;
      t.buttons.solo.forEach(b => b.setAttribute("aria-pressed", String(solo)));
      t.buttons.muted.forEach(b => b.setAttribute("aria-pressed", String(muted)));
    });
    applyTrackGains();
    pausedPos = saved.position || 0;
    // tabSheets: como se guardaba antes de poder elegir el tamaño y la nota
    window.TabPrint?.setOptions(saved.tabPrint ?? { sheets: saved.tabSheets });
    window.Stems?.setState(saved.stems);
    setView(saved.view || "tracks");
  }

  /* ---------- Controles ---------- */
  function init() {
    el("pvPlay").addEventListener("click", () => playing ? (pause(), draw()) : play());
    // Si el editor de notas (otra pestaña) empieza a tocar, aquí se calla
    window.addEventListener("storage", (ev) => { if (ev.key === "editorPlaying" && playing) { pause(); draw(); } });
    SEEK_BARS.forEach(([seekId, timeId]) => {
      const seekInput = el(seekId);
      seekInput.addEventListener("input", () => {
        seeking = true;
        el(timeId).textContent = `${fmt((seekInput.value / 1000) * duration())} / ${fmt(duration())}`;
      });
      seekInput.addEventListener("change", () => {
        seeking = false;
        seek((seekInput.value / 1000) * duration());
      });
    });
    initBar();
    ["pvAudioVol", "pvNotesVol"].forEach(id => el(id).addEventListener("input", applyVolumes));
    el("pvZoom").addEventListener("change", draw);
    el("offset").addEventListener("input", reschedule);
    el("tabTracks").addEventListener("click", () => setView("tracks"));
    el("tabTab").addEventListener("click", () => setView("tab"));
    el("tabScore").addEventListener("click", () => setView("score"));
    el("tabPiano").addEventListener("click", () => setView("piano"));
    el("tabGeo").addEventListener("click", () => { setView("geo"); window.Geometry?.wake(); });
    el("pvPianoSource").addEventListener("change", reschedule);
    el("pvPianoCanvas").addEventListener("click", (ev) => {
      const r = el("pvPianoCanvas").getBoundingClientRect();
      const hit = pianoHit(r.height), y = ev.clientY - r.top;
      if (y < hit) seek(position() + ((hit - y) / hit) * PIANO_WINDOW_S);
    });
    el("pvScoreSource").addEventListener("change", () => { renderScore(); reschedule(); });
    el("pvScore").addEventListener("click", (ev) => {
      const hit = ev.target.closest?.(".abcjs-note, .abcjs-rest");
      if (!hit || !score) return;
      const cls = hit.getAttribute("class");
      const bar = score.bars[/abcjs-mm(\d+)/.exec(cls)?.[1]];
      if (!bar) return;
      let ms = bar.starts[/abcjs-n(\d+)/.exec(cls)?.[1]] ?? bar.ms;
      // La partitura redondea a la rejilla: se va al ataque real de la nota, si lo hay muy cerca
      const i = lowerBound(score.notes, ms);
      const near = [score.notes[i - 1], score.notes[i]].filter(n => n && Math.abs(n[0] - ms) <= SCORE_SNAP_MS)
        .sort((a, b) => Math.abs(a[0] - ms) - Math.abs(b[0] - ms))[0];
      if (near) ms = near[0];
      seek(ms / 1000 + offsetS() + 0.002);
    });
    el("pvPos").querySelectorAll("[data-pos]").forEach(b => b.addEventListener("click", () => {
      posMode = b.dataset.pos;
      posKey = null;
      drawPos();
    }));
    document.querySelectorAll("[data-nudge]").forEach(b => b.addEventListener("click", () => {
      el("offset").value = (Number(el("offset").value) || 0) + Number(b.dataset.nudge);
      el("offset").dispatchEvent(new Event("input"));
    }));
    el("pvTabCanvas").addEventListener("click", (ev) => {
      const r = el("pvTabCanvas").getBoundingClientRect();
      const windowS = tabWindow(r.width);
      seek(position() - windowS * TAB_PLAYHEAD + ((ev.clientX - r.left - TAB_LABEL_W) / (r.width - TAB_LABEL_W)) * windowS);
    });
    el("audio").addEventListener("change", () => {
      pause();
      buffer = null; bufferFile = null;
      setMsg("");
      if (!el("previewBlock").hidden) draw();
    });
    new ResizeObserver(() => requestAnimationFrame(() => {
      if (el("previewBlock").hidden) return;
      if (view === "score") renderScore();
      draw();
    })).observe(el("previewBlock"));
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  /* Lo que usa "Aprende la canción" */
  const learn = {
    tabs: () => allTabs,
    allTracks: () => tracks,
    currentTab: () => currentArr,
    beats: () => beats,
    offsetS, position, duration, play, pause, seek, setRate, setSourceMode, noteName, latinName,
    resume: () => start(pausedPos),   // sin cuenta regresiva ni cargas: ya venía sonando
    isPlaying: () => playing,
    rate: () => rate,
    source: () => sourceMode,
    hasAudio: () => stems.length > 0 || el("audio").files.length > 0,
    audioContext: () => { ensureContext(); return ctx; },
    songOutput: () => { ensureContext(); return recordTap; },
    liveOutput: () => { ensureContext(); return liveGain; },
    drawTab: (canvas, tab, pos) => drawTab(canvas, tab, pos),
    piano: { keysBetween, drawKeys, drawNote: drawPianoNote },
    trackOf: (tab) => tracks.find(t => t.id === tab.trackId),
    mutedTracks: () => tracks.filter(t => t.muted).map(t => t.id),
    setTrackMuted: (id, muted) => {
      const t = tracks.find(x => x.id === id);
      if (t && t.muted !== muted) toggleMix(t, "muted");
    },
  };

  return { setMidi, arrangementsChanged, getState, setState, isPlaying: () => playing, learn, setStems, setStemLevel, renderStemMix, lastPreview: () => lastPreview };
})();
