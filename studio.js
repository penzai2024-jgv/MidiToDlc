/* Estudio de videos (solo en este PC): la canción abierta tocada sola, con el juego arriba y el mástil
   del instrumento abajo. El navegador dibuja y comprime cada cuadro (WebCodecs, H.264) más rápido que
   en tiempo real; el servidor le pone el audio con ffmpeg y deja el MP4 en Documentos. */
window.Studio = (() => {
  const FPS = 30;
  const REEL_S = 30;
  const KEYFRAME_EVERY = FPS * 2;
  const UPLOAD_BYTES = 4 * 1024 * 1024;
  const QUEUE_MAX = 6;
  const SUGGEST_STEP_S = 0.5;
  const FORMATS = {
    reel: { W: 1080, H: 1920, split: 0.64, bitrate: 6_000_000, label: "Reel", windowFrets: 12 },
    youtube: { W: 1920, H: 1080, split: 0.7, bitrate: 6_000_000, label: "YouTube", windowFrets: 0 },
  };
  const CODECS = ["avc1.640028", "avc1.4d0028", "avc1.42e028"];
  const INLAYS = [3, 5, 7, 9, 15, 17, 19, 21];
  const DOUBLE_INLAYS = [12, 24];
  const MAX_FRET = 24, MIN_FRETS = 12;
  const NOTE_MIN_S = 0.12;        // una nota muy corta igual se ve encendida un momento
  const GHOST_S = 0.45;           // cuánto antes aparece dónde va el dedo
  const VIBRATO_DECAY = 3.2;
  const WINDOW_SPEED = 3;         // qué tan rápido sigue el mástil a la mano (formato vertical)
  const WINDOW_LOOK_S = 1.2;
  const BASS_BELOW = 36;          // si la cuerda más grave está por debajo de esto, es un bajo
  const MAX_NOTE_S = 4;           // como en la vista previa: una nota no suena más que esto
  const DEFAULT_VELOCITY = 90;
  // El instrumento del video suena encima de los que acompañan
  const MAIN_VOLUME = 100, BACKING_VOLUME = 55;
  const MIDI_VOLUME_MAX = 127;
  const AS_IN_MIDI = "";
  const MIX_KEY = "midiToDlc.studioMix.";
  const LISTEN_S = 15;            // cuánto se oye con «Escuchar»
  // La voz: la pista de voz del MIDI suena con voz; la sacada del audio va como una pista más
  const VOICE_SOUND = "voice-ooh";
  const VOICE_NAME = /voz|vocal|voice|cant|melod/i;
  const VOICE_PROGRAMS = [52, 53, 54];
  const VOICE_TRACK = "voz-del-audio";
  const DRUMS_TRACK = "bateria-del-audio";
  const STEMS_KEY = "midiToDlc.studioStems.";
  const STEM_MAIN = 100, STEM_BACKING = 55;   // el instrumento del video encima de las demás pistas
  const VOICE_PROGRAM = 53;
  // La letra, como en Aprende: aparece un poco antes de cantarla y se queda un poco después
  const LYRIC_LEAD_S = 1.2, LYRIC_HOLD_S = 2;
  const LYRIC_TOP = 0.05;         // del alto del video: debajo de la barra de avance del juego
  const LYRIC_SIZE = { reel: 0.055, youtube: 0.032 };   // del ancho del video
  const LYRIC_MARGIN = 0.92;      // la línea no pasa de este ancho

  const $ = (id) => document.getElementById(id);
  const learn = () => window.Preview.learn;
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const STRING_COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6"].map(token);
  const isLocal = () => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(location.hostname);
  // En el celular enlazado con el PIN también se usa, pero el video lo hace el PC; en la app sin PC, no
  const canStudio = () => location.host !== "appassets.androidplatform.net" && !window.AndroidApp?.web;
  const POLL_MS = 1000, POLL_FAILS = 5;

  let busy = null;                // { job, cancelled }
  let previewQueued = false;
  let neck = { center: 6 };       // el tramo del mástil que se ve en vertical
  let listening = null;           // { ctx, source, frame } mientras suena la muestra
  let listenCtx = null;
  let extras = { songId: null, voice: [], hasVocals: false, drums: [], hasDrums: false, stems: [], lines: [] };   // la voz sacada y la letra de la canción
  let makingVoice = false;
  let remote = null;              // { id, final }: este navegador es el del PC que hace un video pedido desde el celular

  /* ---------- Datos ---------- */
  const tabs = () => learn().tabs();
  const chosenTab = () => tabs().find(t => t.key === $("vsInstrument").value) || null;
  const format = () => FORMATS[$("vsFormat").value] || FORMATS.reel;
  const isBass = (tab) => Math.min(...tab.openStrings) < BASS_BELOW;
  // Sin repetir: «Bass (Bass)» queda «Bass»
  const tabLabel = (tab) => tab.partName && tab.partName.toLowerCase() !== tab.name.toLowerCase() ? `${tab.name} (${tab.partName})` : tab.name;

  function notesOf(tab) {
    if (tab._studio) return tab._studio;
    const off = learn().offsetS();
    tab._studio = tab.notes.map(([ms, dur, string, fret, pitch]) => ({ t: ms / 1000 + off, dur: Math.max(dur / 1000, NOTE_MIN_S), string, fret, pitch }));
    return tab._studio;
  }

  function fillInstruments() {
    const box = $("vsInstrument");
    const was = box.value;
    box.replaceChildren(...tabs().map(t => new Option(tabLabel(t), t.key)));
    if (tabs().some(t => t.key === was)) box.value = was;
    else { const bass = tabs().find(isBass); if (bass) box.value = bass.key; }
  }

  /* El tramo de 30 s con más notas, empezando en un compás */
  function suggestStart(tab) {
    const notes = notesOf(tab);
    const total = learn().duration();
    if (!notes.length || total <= REEL_S) return 0;
    let best = 0, bestCount = -1;
    for (let from = 0; from + REEL_S <= total; from += SUGGEST_STEP_S) {
      const count = notes.filter(n => n.t >= from && n.t < from + REEL_S).length;
      if (count > bestCount) { best = from; bestCount = count; }
    }
    const off = learn().offsetS();
    const bars = learn().beats().filter(b => b[1] === 1).map(b => b[0] / 1000 + off).filter(t => t <= best + 0.01);
    return Math.max(0, Math.round((bars.length ? bars[bars.length - 1] : best) * 10) / 10);
  }

  /* ---------- El mástil del instrumento ---------- */
  const fretSpan = (f) => 1 - Math.pow(2, -f / 12);

  function visibleFrets(tab, fmt, pos, dt, first) {
    const notes = notesOf(tab);
    if (!fmt.windowFrets) {
      const top = Math.max(MIN_FRETS, ...notes.map(n => n.fret + 1));
      return { lo: 0, hi: Math.min(MAX_FRET, top) };
    }
    const near = notes.filter(n => n.t >= pos - 0.2 && n.t <= pos + WINDOW_LOOK_S && n.fret > 0);
    if (near.length) {
      const target = (Math.min(...near.map(n => n.fret)) + Math.max(...near.map(n => n.fret))) / 2;
      const k = first ? 1 : 1 - Math.exp(-dt * WINDOW_SPEED);
      neck.center += (target - neck.center) * k;
    }
    const half = fmt.windowFrets / 2;
    const lo = Math.max(0, Math.min(MAX_FRET - fmt.windowFrets, Math.round(neck.center - half)));
    return { lo, hi: lo + fmt.windowFrets };
  }

  function drawInstrument(g, box, tab, pos, frets) {
    const { x, y, w, h } = box;
    const count = tab.openStrings.length;
    const bg = g.createLinearGradient(0, y, 0, y + h);
    bg.addColorStop(0, "#0b0f14"); bg.addColorStop(1, "#050709");
    g.fillStyle = bg; g.fillRect(x, y, w, h);

    const labelW = Math.max(64, w * 0.06);
    const left = x + labelW, right = x + w - w * 0.02;
    const top = y + h * 0.14, bottom = y + h * 0.86;
    const { lo, hi } = frets;
    const fretX = (f) => left + (fretSpan(f) - fretSpan(lo)) / (fretSpan(hi) - fretSpan(lo)) * (right - left);
    // Como se ve el mástil al mirarlo mientras se toca: la cuerda grave abajo, la aguda arriba
    const stringY = (s) => top + (bottom - top) * (count === 1 ? 0.5 : (count - 1 - s + 0.5) / count);
    const unit = Math.max(h / 400, 1);

    // La madera del diapasón
    const wood = g.createLinearGradient(0, top, 0, bottom);
    wood.addColorStop(0, "#3a2417"); wood.addColorStop(0.5, "#2c1a10"); wood.addColorStop(1, "#21140c");
    g.fillStyle = wood; g.fillRect(left, top, right - left, bottom - top);
    g.strokeStyle = "rgba(0,0,0,.18)"; g.lineWidth = 1;
    for (let i = 1; i < 9; i++) {
      const yy = top + (bottom - top) * i / 9;
      g.beginPath(); g.moveTo(left, yy); g.bezierCurveTo(left + (right - left) / 3, yy - 3, left + (right - left) * 2 / 3, yy + 3, right, yy); g.stroke();
    }

    // Las marcas del diapasón
    g.fillStyle = "#d9d2c3";
    const dot = Math.max(5, (bottom - top) * 0.06);
    for (let f = lo + 1; f <= hi; f++) {
      const cx = (fretX(f - 1) + fretX(f)) / 2;
      if (INLAYS.includes(f)) { g.beginPath(); g.arc(cx, (top + bottom) / 2, dot, 0, Math.PI * 2); g.fill(); }
      if (DOUBLE_INLAYS.includes(f)) {
        [0.3, 0.7].forEach(k => { g.beginPath(); g.arc(cx, top + (bottom - top) * k, dot, 0, Math.PI * 2); g.fill(); });
      }
    }

    // Trastes y cejuela
    for (let f = lo; f <= hi; f++) {
      const fx = fretX(f);
      if (f === 0) { g.fillStyle = "#efe6d0"; g.fillRect(fx - 7 * unit, top - 2, 9 * unit, bottom - top + 4); continue; }
      const metal = g.createLinearGradient(fx - 3, 0, fx + 3, 0);
      metal.addColorStop(0, "#6f7377"); metal.addColorStop(0.5, "#e9edf0"); metal.addColorStop(1, "#6f7377");
      g.fillStyle = metal; g.fillRect(fx - 2.5 * unit, top, 5 * unit, bottom - top);
    }
    g.font = `700 ${Math.round(18 * unit)}px ${token("--display") || "sans-serif"}`;
    g.textAlign = "center"; g.textBaseline = "top"; g.fillStyle = "rgba(242,169,58,.85)";
    for (let f = lo + 1; f <= hi; f++) g.fillText(String(f), (fretX(f - 1) + fretX(f)) / 2, bottom + 8 * unit);

    // Lo que suena ahora y lo que viene
    const notes = notesOf(tab);
    const sounding = notes.filter(n => n.t <= pos && pos < n.t + n.dur);
    const coming = notes.filter(n => n.t > pos && n.t - pos < GHOST_S);
    const placeX = (fret) => fret === 0 ? fretX(lo) - (lo === 0 ? 22 * unit : 0) : fretX(fret - 1) + (fretX(fret) - fretX(fret - 1)) * 0.62;
    const radius = Math.min((bottom - top) / count * 0.42, 30 * unit);

    // Las cuerdas: la que suena vibra desde donde se pisa hasta el final
    for (let s = 0; s < count; s++) {
      const sy = stringY(s);
      const thick = (count <= 5 ? 7 : 5) * unit * (1 - s / (count + 2));
      const playing = sounding.filter(n => n.string === s).sort((a, b) => b.t - a.t)[0];
      g.strokeStyle = playing ? STRING_COLORS[s] : "#b9bcc0";
      g.lineWidth = thick;
      g.shadowColor = playing ? STRING_COLORS[s] : "transparent";
      g.shadowBlur = playing ? 18 : 0;
      g.beginPath();
      if (!playing) { g.moveTo(x + labelW * 0.9, sy); g.lineTo(right, sy); }
      else {
        const from = playing.fret === 0 ? left : placeX(playing.fret);
        const amp = 6 * unit * Math.exp(-(pos - playing.t) * VIBRATO_DECAY);
        g.moveTo(x + labelW * 0.9, sy); g.lineTo(from, sy);
        const steps = 60;
        for (let i = 0; i <= steps; i++) {
          const k = i / steps;
          const xx = from + (right - from) * k;
          g.lineTo(xx, sy + Math.sin(k * Math.PI) * Math.sin(pos * 90 + k * 9) * amp);
        }
      }
      g.stroke();
      g.shadowBlur = 0;
      g.fillStyle = "#e8eaee"; g.font = `700 ${Math.round(17 * unit)}px ${token("--ui") || "sans-serif"}`;
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(learn().noteName(tab.openStrings[s]), x + labelW * 0.42, sy);
    }

    // Dónde va el dedo: un aro que se cierra antes de tocar
    coming.forEach(n => {
      const k = 1 - (n.t - pos) / GHOST_S;
      g.strokeStyle = STRING_COLORS[n.string]; g.globalAlpha = 0.25 + 0.6 * k; g.lineWidth = 3 * unit;
      g.beginPath(); g.arc(placeX(n.fret), stringY(n.string), radius * (1.8 - 0.8 * k), 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 1;
    });
    // El dedo puesto
    sounding.forEach(n => {
      const cx = placeX(n.fret), cy = stringY(n.string);
      g.save();
      g.shadowColor = STRING_COLORS[n.string]; g.shadowBlur = 28;
      g.fillStyle = STRING_COLORS[n.string];
      g.beginPath(); g.arc(cx, cy, radius, 0, Math.PI * 2); g.fill();
      g.restore();
      g.lineWidth = 3 * unit; g.strokeStyle = "#ffffff"; g.stroke();
      g.font = `800 ${Math.round(radius * 1.05)}px ${token("--display") || "sans-serif"}`;
      g.textAlign = "center"; g.textBaseline = "middle";
      g.lineJoin = "round"; g.lineWidth = Math.max(3, radius * 0.18); g.strokeStyle = "#050709";
      g.strokeText(String(n.fret), cx, cy + 1);
      g.fillStyle = "#ffffff"; g.fillText(String(n.fret), cx, cy + 1);
    });
  }

  /* Un cuadro completo: el juego arriba y el mástil abajo */
  function drawFrame(g, fmt, tab, pos, dt, first) {
    const split = Math.round(fmt.H * fmt.split);
    g.save();
    g.beginPath(); g.rect(0, 0, fmt.W, split); g.clip();
    window.Learn.videoFrame(g, fmt.W, split, pos, dt, first);
    g.restore();
    const frets = visibleFrets(tab, fmt, pos, dt, first);
    drawInstrument(g, { x: 0, y: split, w: fmt.W, h: fmt.H - split }, tab, pos, frets);
    g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(0, split - 1, fmt.W, 2);
    if (extras.lines.length && $("vsLyrics").checked) drawLyrics(g, fmt, pos);
  }

  /* ---------- La letra ---------- */
  function lyricLines(syllables) {
    const lines = [];
    let line = null;
    (syllables || []).forEach(s => {
      if (!line) { line = { syllables: [] }; lines.push(line); }
      if (s.w) line.syllables.push(s);
      if (s.e) line = null;
    });
    return lines.filter(l => l.syllables.length).map(l => ({
      ...l, start: l.syllables[0].t, end: Math.max(...l.syllables.map(s => s.t + s.d)),
    }));
  }

  /* La línea que toca cantar en «t» (tiempo de la letra), o -1 entre estrofas */
  function lyricIndex(t) {
    const lines = extras.lines;
    let index = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].start - LYRIC_LEAD_S <= t) index = i; else break;
    }
    const line = lines[index], next = lines[index + 1];
    if (line && t > line.end + LYRIC_HOLD_S && !(next && next.start - LYRIC_LEAD_S * 2 <= t)) return -1;
    return index;
  }

  const syllableText = (line, s, i) => s.w + (s.j || i === line.syllables.length - 1 ? "" : " ");

  /* Arriba, como en Aprende: lo ya cantado en morado y la línea siguiente más tenue */
  function drawLyrics(g, fmt, pos) {
    const t = pos - learn().offsetS();
    const index = lyricIndex(t);
    if (index < 0) return;
    const base = fmt.W * (fmt === FORMATS.reel ? LYRIC_SIZE.reel : LYRIC_SIZE.youtube);
    const family = token("--display") || "sans-serif";
    const drawLine = (line, y, px, weight, colorOf) => {
      const texts = line.syllables.map((s, i) => syllableText(line, s, i));
      g.font = `${weight} ${px}px ${family}`;
      let total = g.measureText(texts.join("")).width;
      if (total > fmt.W * LYRIC_MARGIN) { px = Math.floor(px * fmt.W * LYRIC_MARGIN / total); g.font = `${weight} ${px}px ${family}`; total = g.measureText(texts.join("")).width; }
      let x = (fmt.W - total) / 2;
      g.textAlign = "left"; g.textBaseline = "top"; g.lineJoin = "round";
      g.lineWidth = Math.max(3, px * 0.16);
      g.strokeStyle = "rgba(5,7,9,.9)";
      texts.forEach((text, i) => {
        g.strokeText(text, x, y);
        g.fillStyle = colorOf(line.syllables[i]);
        g.fillText(text, x, y);
        x += g.measureText(text).width;
      });
      return px;
    };
    const top = Math.round(fmt.H * LYRIC_TOP);
    const px = drawLine(extras.lines[index], top, Math.round(base), 700, s => s.t <= t ? "#cfb6ff" : "#ffffff");
    const next = extras.lines[index + 1];
    if (next) drawLine(next, top + px * 1.3, Math.round(base * 0.62), 600, () => "rgba(255,255,255,.6)");
  }

  /* ---------- Vista previa ---------- */
  function startPos() {
    const tab = chosenTab();
    const value = Number($("vsFrom").value);
    if (Number.isFinite(value) && $("vsFrom").value !== "") return Math.max(0, value);
    return tab ? suggestStart(tab) : 0;
  }

  /* Lo que muestra la barra de la vista previa: el Reel desde su inicio, o la canción entera */
  function previewSpan() {
    const fmt = format();
    return fmt === FORMATS.reel ? { from: startPos(), span: REEL_S } : { from: 0, span: learn().duration() };
  }

  function previewAt() {
    const { from, span } = previewSpan();
    return from + span * (Number($("vsScrub").value) / 1000);
  }

  function schedulePreview() {
    if (previewQueued || busy || listening) return;
    previewQueued = true;
    requestAnimationFrame(() => { previewQueued = false; drawPreview(); });
  }

  function drawPreview() {
    const tab = chosenTab();
    const out = $("vsCanvas");
    const fmt = format();
    out.classList.toggle("vertical", fmt === FORMATS.reel);
    if (!tab) return;
    const begun = window.Learn.videoBegin(tab.key);
    if (!begun) { say("Cierra «Aprende la canción» para ver el video aquí.", "warn"); return; }
    try {
      const work = document.createElement("canvas");
      work.width = fmt.W; work.height = fmt.H;
      const pos = previewAt();
      drawFrame(work.getContext("2d", { alpha: false }), fmt, tab, pos, 1 / FPS, true);
      out.width = Math.round(fmt.W / 2); out.height = Math.round(fmt.H / 2);
      out.getContext("2d").drawImage(work, 0, 0, out.width, out.height);
      $("vsTime").textContent = timeText(pos);
    } finally {
      window.Learn.videoEnd();
    }
  }

  const timeText = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

  function say(text, kind) {
    $("vsMsg").textContent = text;
    $("vsMsg").className = "hint" + (kind ? " " + kind : "");
    if (remote) report(kind === "warn" ? "error" : "working");
  }

  /* ---------- Audio de las notas del MIDI (sin la grabación) ---------- */
  /* Qué pistas acompañan, con qué instrumento y a qué volumen: se recuerda por canción.
     Solo se guarda lo que la persona cambió; lo demás sale de la pista y de cuál es el instrumento del video. */
  const mixKey = () => MIX_KEY + (window.Library.currentId() || "");
  const readMix = () => { try { return JSON.parse(localStorage.getItem(mixKey())) || {}; } catch { return {}; } };
  const isMain = (track) => chosenTab()?.trackId === track.id;
  const isVoice = (t) => !t.drum && !t.bass && (VOICE_NAME.test(t.name) || VOICE_PROGRAMS.includes(t.program));
  const soundKind = (t) => t.drum ? "drums" : isVoice(t) ? "other"
    : t.bass || (t.program >= 32 && t.program <= 39) || /baj|bass/i.test(t.name) ? "bass"
    : (t.program >= 24 && t.program <= 31) || /guit/i.test(t.name) ? "guitar" : "other";

  function mixOf(track) {
    const saved = readMix()[track.id] || {};
    return {
      on: isMain(track) || (saved.on ?? (track.id === DRUMS_TRACK ? !learn().allTracks().some(t => t.drum && !t.muted) : !track.muted)),
      sound: saved.sound ?? (isVoice(track) && track.id !== VOICE_TRACK ? VOICE_SOUND : AS_IN_MIDI),
      volume: saved.volume ?? (isMain(track) ? MAIN_VOLUME : BACKING_VOLUME),
    };
  }

  function changeMix(track, change) {
    const all = readMix();
    all[track.id] = { ...(all[track.id] || {}), ...change };
    try { localStorage.setItem(mixKey(), JSON.stringify(all)); } catch { /* sin espacio: vale para esta vez */ }
  }

  function mixRow(track) {
    const mix = mixOf(track);
    const main = isMain(track);
    const row = document.createElement("div");
    row.className = "studio-mix-row" + (main ? " main" : "");
    const name = document.createElement("label");
    name.className = "check";
    const on = document.createElement("input");
    on.type = "checkbox"; on.checked = mix.on; on.disabled = main;
    on.addEventListener("change", () => changeMix(track, { on: on.checked }));
    const label = document.createElement("span");
    label.textContent = track.name + (main ? " · el del video" : "");
    name.append(on, label);
    const sound = document.createElement("select");
    sound.setAttribute("aria-label", `Con qué instrumento suena ${track.name}`);
    const kind = soundKind(track);
    sound.append(new Option(track.id === DRUMS_TRACK ? "Batería acústica" : "Como viene en el MIDI", AS_IN_MIDI));
    window.Sampler.SOUNDS[kind].forEach(s => sound.append(new Option(s.label, s.id)));
    sound.value = mix.sound;
    sound.addEventListener("change", () => changeMix(track, { sound: sound.value }));
    const volume = document.createElement("input");
    volume.type = "range"; volume.min = "0"; volume.max = "100"; volume.value = String(mix.volume);
    volume.setAttribute("aria-label", `Volumen de ${track.name}`);
    volume.addEventListener("change", () => changeMix(track, { volume: Number(volume.value) }));
    row.append(name, sound, volume);
    return row;
  }

  function renderMix() {
    const audio = $("vsAudio").value;
    const midi = audio === "midi", stems = audio === "stems";
    $("vsMix").hidden = !midi && !stems;
    $("vsParts").hidden = !midi;
    if (midi) $("vsMixRows").replaceChildren(...mixTracks().map(mixRow));
    else if (stems) $("vsMixRows").replaceChildren(...(extras.stems.length ? extras.stems.map(stemRow) : [noStems()]));
    $("vsVoice").textContent = extras.voice.length ? "Volver a sacar la voz" : "Sacar la voz del audio";
    $("vsDrums").textContent = extras.drums.length ? "Volver a sacar la batería" : "Sacar la batería del audio";
    $("vsVoice").disabled = $("vsDrums").disabled = makingVoice || !!busy;
  }

  /* ---------- La canción original por pistas: el volumen de cada pista separada ---------- */
  const stemsKey = () => STEMS_KEY + (window.Library.currentId() || "");
  const readStems = () => { try { return JSON.parse(localStorage.getItem(stemsKey())) || {}; } catch { return {}; } };
  const stemLabel = (name) => name.replace(/\.[^.]+$/, "");
  // La pista del instrumento del video: bass/bajo para un bajo, guitar/guitarra para lo demás
  const isMainStem = (name) => {
    const tab = chosenTab();
    return !!tab && (isBass(tab) ? /bass|bajo/i : /guitar|guitarra/i).test(name);
  };
  const stemVolume = (name, i) => readStems()[i] ?? (isMainStem(name) ? STEM_MAIN : STEM_BACKING);
  const stemVolumes = () => extras.stems.map(stemVolume);

  function stemRow(name, i) {
    const main = isMainStem(name);
    const row = document.createElement("div");
    row.className = "studio-mix-row" + (main ? " main" : "");
    const label = document.createElement("span");
    label.textContent = stemLabel(name) + (main ? " · el del video" : "");
    const volume = document.createElement("input");
    volume.type = "range"; volume.min = "0"; volume.max = "100"; volume.value = String(stemVolume(name, i));
    volume.setAttribute("aria-label", `Volumen de ${stemLabel(name)}`);
    volume.addEventListener("change", () => {
      const all = readStems();
      all[i] = Number(volume.value);
      try { localStorage.setItem(stemsKey(), JSON.stringify(all)); } catch { /* sin espacio: vale para esta vez */ }
    });
    row.append(label, document.createElement("span"), volume);
    return row;
  }

  function noStems() {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "Esta canción no tiene pistas separadas. Sepáralas en la vista previa (Pistas) para darle volumen a cada una.";
    return p;
  }

  /* Las pistas del MIDI y, si ya se sacó, la voz de la grabación (sus notas van en segundos del audio) */
  function mixTracks() {
    const toMs = (notes) => notes.map(([t, d, pitch, velocity]) => [t * 1000, d * 1000, pitch, velocity]);
    const tracks = [...learn().allTracks()];
    if (extras.voice.length) tracks.push({
      id: VOICE_TRACK, name: "Voz sacada del audio", program: VOICE_PROGRAM, bass: false, drum: false, muted: false, audioTime: true,
      notes: toMs(extras.voice),
    });
    if (extras.drums.length) tracks.push({
      id: DRUMS_TRACK, name: "Batería sacada del audio", program: 0, bass: false, drum: true, muted: false, audioTime: true,
      notes: toMs(extras.drums),
    });
    return tracks;
  }

  /* La voz sacada y la letra se piden una vez por canción */
  function loadExtras() {
    const id = window.Library.currentId();
    if (!id) return Promise.resolve();
    if (id === extras.songId) return extras.ready;
    extras = { songId: id, voice: [], hasVocals: false, drums: [], hasDrums: false, stems: [], lines: [] };
    extras.ready = fetchExtras(id);
    return extras.ready;
  }

  async function fetchExtras(id) {
    const [voice, lyrics] = await Promise.all([
      fetch(`/api/songs/${id}/voice`).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch(`/api/songs/${id}/lyrics`).then(r => r.ok ? r.json() : []).catch(() => []),
    ]);
    if (extras.songId !== id) return;
    extras.voice = voice?.notes || [];
    extras.hasVocals = !!voice?.hasVocals;
    extras.drums = voice?.drums || [];
    extras.hasDrums = !!voice?.hasDrums;
    extras.stems = voice?.stems || [];
    extras.lines = lyricLines(lyrics);
    $("vsLyricsBox").hidden = !extras.lines.length;
    renderMix();
    schedulePreview();
  }

  /* Saca la voz o la batería de la grabación (separándola si hace falta) y la deja como una pista más */
  const PARTS = {
    voice: { route: "voice", key: "voice", has: "hasVocals", name: "la voz", done: (n) => `Listo: ${n} notas de voz. Suena como «Voz sacada del audio».` },
    drums: { route: "drums", key: "drums", has: "hasDrums", name: "la batería", done: (n) => `Listo: ${n} golpes de batería. Suena como «Batería sacada del audio».` },
  };

  async function makePart(kind) {
    const part = PARTS[kind];
    const id = window.Library.currentId();
    if (!id || makingVoice) return;
    stopListening();
    makingVoice = true;
    renderMix();
    $("vsVoiceMsg").textContent = extras[part.has] || extras.stems.length
      ? `Pasando ${part.name} a notas…`
      : `Separando la canción y pasando ${part.name} a notas (tarda unos minutos)…`;
    try {
      const res = await fetch(`/api/songs/${id}/${part.route}`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `No se pudo sacar ${part.name}.`);
      if (extras.songId === id) {
        extras[part.key] = data.notes; extras[part.has] = true;
        if (data.song?.stems) extras.stems = data.song.stems;
      }
      $("vsVoiceMsg").textContent = part.done(data.notes.length);
    } catch (e) {
      $("vsVoiceMsg").textContent = e.message;
    } finally {
      makingVoice = false;
      renderMix();
    }
  }

  /* La pista con el instrumento elegido, si se cambió */
  function soundedTrack(track, soundId) {
    const kind = soundKind(track);
    const sound = window.Sampler.SOUNDS[kind].find(s => s.id === soundId);
    if (sound && track.drum) return { ...track, kit: sound.kit, drumMap: sound.map || null };
    return sound ? { ...track, program: sound.program, bank: sound.bank ?? 0, controls: sound.controls || null } : track;
  }

  /* Las pistas que suenan, desde «from»; la del video, encima de las demás */
  function midiParts(from, length) {
    const off = learn().offsetS();
    return mixTracks().map(track => ({ track, mix: mixOf(track) })).filter(({ mix }) => mix.on).map(({ track, mix }) => ({
      track: soundedTrack(track, mix.sound),
      volume: Math.round(MIDI_VOLUME_MAX * mix.volume / 100),
      notes: track.notes.flatMap(([ms, durMs, pitch, velocity]) => {
        const start = ms / 1000 + (track.audioTime ? 0 : off) - from;
        const dur = Math.min(durMs / 1000, MAX_NOTE_S);
        if (start >= length || start + dur <= 0) return [];
        const cut = Math.max(start, 0);
        return [[cut, start + dur - cut, pitch, velocity || DEFAULT_VELOCITY]];
      }),
    })).filter(p => p.notes.length);
  }

  /* WAV de 16 bits: lo que entiende ffmpeg sin más vueltas */
  function wavOf(buffer) {
    const channels = buffer.numberOfChannels, frames = buffer.length, rate = buffer.sampleRate;
    const data = [...Array(channels).keys()].map(c => buffer.getChannelData(c));
    let peak = 0;
    data.forEach(d => { for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i])); });
    const scale = peak > 0.98 ? 0.98 / peak : 1;   // sin recortes
    const bytes = new DataView(new ArrayBuffer(44 + frames * channels * 2));
    const text = (at, s) => [...s].forEach((ch, i) => bytes.setUint8(at + i, ch.charCodeAt(0)));
    text(0, "RIFF"); bytes.setUint32(4, 36 + frames * channels * 2, true); text(8, "WAVE");
    text(12, "fmt "); bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, channels, true);
    bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * channels * 2, true); bytes.setUint16(32, channels * 2, true); bytes.setUint16(34, 16, true);
    text(36, "data"); bytes.setUint32(40, frames * channels * 2, true);
    let at = 44;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) { bytes.setInt16(at, Math.max(-1, Math.min(1, data[c][i] * scale)) * 0x7fff, true); at += 2; }
    }
    return new Blob([bytes.buffer], { type: "audio/wav" });
  }

  async function sendMidiAudio(job, from, length) {
    const parts = midiParts(from, length);
    if (!parts.length) throw new Error("No hay notas que suenen en ese tramo. Revisa qué instrumentos suenan.");
    say("Tocando las notas del MIDI…");
    const buffer = await window.Sampler.renderOffline(parts, length);
    const res = await fetch(`/api/studio/${job}/audio`, { method: "POST", body: wavOf(buffer) });
    if (!res.ok) throw new Error("No se pudo enviar el audio de las notas al programa.");
  }

  /* ---------- Escuchar antes de generar ---------- */
  async function listenAudio(from, length) {
    listenCtx ??= new AudioContext();
    await listenCtx.resume();
    if ($("vsAudio").value === "midi") {
      const parts = midiParts(from, length);
      if (!parts.length) throw new Error("No hay notas que suenen en ese tramo. Revisa qué instrumentos suenan.");
      return window.Sampler.renderOffline(parts, length);
    }
    const tab = chosenTab();
    const res = await fetch("/api/studio/listen", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ songId: window.Library.currentId(), audio: $("vsAudio").value, without: isBass(tab) ? "bass" : "guitar", stemVolumes: stemVolumes(), from, length }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "No se pudo preparar el audio.");
    return listenCtx.decodeAudioData(await res.arrayBuffer());
  }

  /* Suena un pedazo desde donde está la barra, y la imagen avanza con el sonido */
  async function listen() {
    if (listening) { stopListening(); return; }
    const tab = chosenTab();
    if (!tab || !window.Library.currentId()) { say("Abre una canción de la biblioteca primero.", "warn"); return; }
    if (window.Learn.isOpen()) { say("Cierra «Aprende la canción» para escuchar aquí.", "warn"); return; }
    const { from: spanFrom, span } = previewSpan();
    const from = previewAt();
    const length = Math.min(LISTEN_S, spanFrom + span - from, learn().duration() - from);
    if (!(length > 0.5)) { $("vsScrub").value = "0"; say("Llegaste al final: vuelve a pulsar «Escuchar» para oírlo desde el inicio."); return; }
    const me = listening = { stopped: false };
    $("vsListen").textContent = "Preparando…";
    $("vsListen").disabled = true;
    $("vsMake").disabled = true;
    try {
      const buffer = await listenAudio(from, length);
      if (me.stopped) return;
      if (!window.Learn.videoBegin(tab.key)) throw new Error("Cierra «Aprende la canción» para escuchar aquí.");
      const fmt = format();
      const work = document.createElement("canvas");
      work.width = fmt.W; work.height = fmt.H;
      const g = work.getContext("2d", { alpha: false });
      const out = $("vsCanvas");
      out.width = Math.round(fmt.W / 2); out.height = Math.round(fmt.H / 2);
      const source = listenCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(listenCtx.destination);
      const begin = listenCtx.currentTime + 0.05;
      source.start(begin);
      source.onended = stopListening;
      Object.assign(me, { source, begun: true });
      $("vsListen").textContent = "■ Parar";
      $("vsListen").disabled = false;
      say("");
      let last = null;
      const step = () => {
        if (me.stopped) return;
        const pos = from + Math.max(0, listenCtx.currentTime - begin);
        drawFrame(g, fmt, tab, pos, last == null ? 0 : pos - last, last == null);
        last = pos;
        out.getContext("2d").drawImage(work, 0, 0, out.width, out.height);
        $("vsTime").textContent = timeText(pos);
        $("vsScrub").value = String(Math.round(Math.min(1, (pos - spanFrom) / span) * 1000));
        me.frame = requestAnimationFrame(step);
      };
      step();
    } catch (e) {
      if (!me.stopped) say(e.message, "warn");
      stopListening();
    }
  }

  function stopListening() {
    if (!listening) return;
    const was = listening;
    listening = null;
    was.stopped = true;
    if (was.frame) cancelAnimationFrame(was.frame);
    if (was.source) { was.source.onended = null; try { was.source.stop(); } catch { /* ya terminó */ } }
    if (was.begun) window.Learn.videoEnd();
    $("vsListen").textContent = "▶ Escuchar";
    $("vsListen").disabled = false;
    $("vsMake").disabled = !!busy;
  }

  /* ---------- Generar ---------- */
  async function encoderConfig(fmt) {
    if (!window.VideoEncoder) throw new Error("Este navegador no puede comprimir video. Usa Chrome o Edge actualizados.");
    for (const codec of CODECS) {
      const config = { codec, width: fmt.W, height: fmt.H, bitrate: fmt.bitrate, framerate: FPS, avc: { format: "annexb" }, latencyMode: "quality" };
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    }
    throw new Error("Este navegador no puede comprimir video H.264 de este tamaño.");
  }

  async function api(url, options) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `El servidor respondió ${res.status}.`);
    return data;
  }

  function fileName(tab, fmt) {
    const title = $("title").value.trim() || "Canción", artist = $("artist").value.trim();
    return `${artist ? artist + " - " : ""}${title} (${tabLabel(tab)}) ${fmt.label}`;
  }

  async function make() {
    if (!isLocal()) return makeRemote();
    stopListening();
    const tab = chosenTab();
    const songId = window.Library.currentId();
    if (!tab || !songId) { say("Abre una canción de la biblioteca primero.", "warn"); return; }
    if (window.Learn.isOpen()) { say("Cierra «Aprende la canción» antes de generar el video.", "warn"); return; }
    const fmt = format();
    const total = learn().duration();
    const from = fmt === FORMATS.reel ? Math.min(startPos(), Math.max(0, total - 1)) : 0;
    const length = fmt === FORMATS.reel ? Math.min(REEL_S, total - from) : total;
    if (!(length > 0)) { say("La canción no tiene duración: ¿tiene audio?", "warn"); return; }

    busy = { job: null, cancelled: false };
    setBusy(true);
    $("vsDone").hidden = true;
    let begun = false;
    try {
      const config = await encoderConfig(fmt);
      const start = await api("/api/studio/start", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songId, audio: $("vsAudio").value, without: isBass(tab) ? "bass" : "guitar", stemVolumes: stemVolumes(), from, length, name: fileName(tab, fmt), fade: fmt === FORMATS.reel }),
      });
      busy.job = start.job;
      if ($("vsAudio").value === "midi") await sendMidiAudio(busy.job, from, length);
      if (busy.cancelled) return;
      begun = !!window.Learn.videoBegin(tab.key);
      if (!begun) throw new Error("Cierra «Aprende la canción» antes de generar el video.");
      await encode(fmt, tab, from, length, config);
      if (busy.cancelled) return;
      say("Poniéndole el audio…");
      const done = await api(`/api/studio/${busy.job}/finish`, { method: "POST" });
      showDone(busy.job, done);
    } catch (e) {
      if (busy.job) fetch(`/api/studio/${busy.job}`, { method: "DELETE" }).catch(() => {});
      if (!busy.cancelled) say(e.message, "warn");
    } finally {
      if (begun) window.Learn.videoEnd();
      busy = null;
      setBusy(false);
    }
  }

  async function encode(fmt, tab, from, length, config) {
    const canvas = document.createElement("canvas");
    canvas.width = fmt.W; canvas.height = fmt.H;
    const g = canvas.getContext("2d", { alpha: false });
    let pending = [], pendingBytes = 0, failure = null;
    const encoder = new VideoEncoder({
      output: (chunk) => { const bytes = new Uint8Array(chunk.byteLength); chunk.copyTo(bytes); pending.push(bytes); pendingBytes += bytes.length; },
      error: (e) => { failure = e; },
    });
    encoder.configure(config);
    const upload = async () => {
      if (!pending.length) return;
      const body = new Blob(pending);
      pending = []; pendingBytes = 0;
      const res = await fetch(`/api/studio/${busy.job}/video`, { method: "POST", body });
      if (!res.ok) throw new Error("No se pudo enviar el video al programa. ¿Se cerró MidiToDlc?");
    };
    const frames = Math.round(length * FPS);
    const began = performance.now();
    try {
      for (let i = 0; i < frames; i++) {
        if (busy.cancelled) return;
        if (failure) throw failure;
        drawFrame(g, fmt, tab, from + i / FPS, 1 / FPS, i === 0);
        const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
        encoder.encode(frame, { keyFrame: i % KEYFRAME_EVERY === 0 });
        frame.close();
        if (encoder.encodeQueueSize > QUEUE_MAX) await new Promise(r => encoder.addEventListener("dequeue", r, { once: true }));
        if (pendingBytes > UPLOAD_BYTES) await upload();
        if (i % FPS === 0) {
          const done = (i + 1) / frames;
          const speed = (i / FPS) / Math.max((performance.now() - began) / 1000, 0.001);
          $("vsProgress").value = done;
          say(`Dibujando el video: ${Math.round(done * 100)}%${i ? ` · ${speed.toFixed(1)}× la velocidad real` : ""}`);
          await new Promise(r => setTimeout(r));
        }
      }
      await encoder.flush();
      if (failure) throw failure;
      await upload();
    } finally {
      if (encoder.state !== "closed") encoder.close();
    }
  }

  function showDone(job, done) {
    if (remote) report("done", { job, name: done.name });
    $("vsDone").hidden = false;
    $("vsVideo").src = `/api/studio/${job}/file`;
    $("vsReveal").hidden = !isLocal();
    $("vsReveal").onclick = () => fetch(`/api/studio/${job}/reveal`, { method: "POST" });
    // La app del celular sin saveVideo (versión vieja) no sabe descargar: ahí no se ofrece
    $("vsSave").hidden = isLocal() || (window.AndroidApp && !window.AndroidApp.saveVideo);
    $("vsSave").onclick = () => saveToPhone(job, done.name);
    $("vsSaveMsg").hidden = true;
    say(isLocal()
      ? `Listo: «${done.name}» quedó en Documentos\\Rocksmith CDLC\\Videos.`
      : `Listo: «${done.name}» quedó en el PC (Documentos\\Rocksmith CDLC\\Videos). Toca «Guardar en el celular» para tenerlo también allí.`, "good");
  }

  /* En la app del celular lo guarda ella (en Películas/MidiToDlc); en el navegador, su descarga de siempre */
  function saveToPhone(job, name) {
    const url = new URL(`/api/studio/${job}/file`, location.href).href;
    const file = /\.mp4$/i.test(name) ? name : `${name}.mp4`;
    if (window.AndroidApp?.saveVideo) { window.AndroidApp.saveVideo(url, file); return; }
    const link = Object.assign(document.createElement("a"), { href: url, download: file });
    document.body.append(link);
    link.click();
    link.remove();
  }

  /* La app del celular avisa cómo le fue al guardar el video */
  window.StudioSaved = (message, ok) => {
    say(message, ok ? "good" : "warn");
    // Al lado del botón: el aviso de arriba puede quedar fuera de la pantalla
    const note = $("vsSaveMsg");
    note.textContent = message;
    note.hidden = false;
    note.classList.toggle("warn", !ok);
  };

  /* ---------- Video pedido desde el celular ---------- */
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  /* Lo que eligió la persona, para que el PC haga lo mismo */
  function remoteParams(tab) {
    const mix = {};
    mixTracks().forEach(t => { mix[t.id] = mixOf(t); });
    return { songId: window.Library.currentId(), tab: tab.key, format: $("vsFormat").value, audio: $("vsAudio").value,
             from: startPos(), lyrics: $("vsLyrics").checked, mix, stems: Object.fromEntries(extras.stems.map((n, i) => [i, stemVolume(n, i)])) };
  }

  async function makeRemote() {
    stopListening();
    const tab = chosenTab();
    if (!tab || !window.Library.currentId()) { say("Abre una canción de la biblioteca primero.", "warn"); return; }
    busy = { job: null, remote: null, cancelled: false };
    setBusy(true);
    $("vsDone").hidden = true;
    try {
      const start = await api("/api/studio/remote", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(remoteParams(tab)),
      });
      busy.remote = start.id;
      say("El PC está preparando el video…");
      for (let fails = 0; ;) {
        await sleep(POLL_MS);
        if (busy.cancelled) return;
        let status;
        try { status = await api(`/api/studio/remote/${busy.remote}`); fails = 0; }
        catch (e) { if (++fails >= POLL_FAILS) throw new Error("Se perdió la conexión con el PC. Revisa el Wi-Fi."); continue; }
        $("vsProgress").value = status.progress || 0;
        if (status.state === "done") { showDone(status.job, status); return; }
        if (status.state === "error") throw new Error(status.message || "El PC no pudo hacer el video.");
        say(`En el PC: ${status.message || "haciendo el video…"}`);
      }
    } catch (e) {
      if (!busy.cancelled) say(e.message, "warn");
    } finally {
      busy = null;
      setBusy(false);
    }
  }

  /* El navegador sin ventana del PC avisa cómo va */
  function report(state, extra = {}) {
    if (!remote || remote.final) return;
    if (state !== "working") remote.final = true;
    fetch(`/api/studio/remote/${remote.id}/status`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state, message: $("vsMsg").textContent, progress: Number($("vsProgress").value) || 0,
                             job: busy?.job || "", name: "", ...extra }),
    }).catch(() => {});
  }

  /* En el PC: abre la canción con lo que eligió el celular y hace el video como si se pidiera aquí */
  async function runRemote(id) {
    remote = { id, final: false };
    try {
      const p = await api(`/api/studio/remote/${id}/params`);
      say("Abriendo la canción…");
      // La biblioteca se carga sola al abrir la página: hasta que llega, la canción no se encuentra
      for (let i = 0; i < 40 && window.Library.currentId() !== p.songId; i++) {
        await window.Library.openById(p.songId);
        if (window.Library.currentId() !== p.songId) await sleep(500);
      }
      for (let i = 0; i < 120 && !tabs().length; i++) await sleep(250);
      if (!tabs().length) throw new Error("No se pudo abrir la canción en el PC.");
      try {
        localStorage.setItem(MIX_KEY + p.songId, JSON.stringify(p.mix || {}));
        localStorage.setItem(STEMS_KEY + p.songId, JSON.stringify(p.stems || {}));
      } catch { /* sin espacio */ }
      $("vsFormat").value = p.format;
      $("studio").open = true;
      refresh();
      $("vsInstrument").value = p.tab;
      if ($("vsInstrument").value !== p.tab) throw new Error("Ese instrumento ya no está en la canción.");
      $("vsAudio").value = p.audio;
      $("vsFrom").value = String(p.from ?? "");
      $("vsLyrics").checked = !!p.lyrics;
      await loadExtras();
      await make();
    } catch (e) {
      say(e.message, "warn");
    }
  }

  function setBusy(on) {
    $("vsMake").disabled = on;
    $("vsCancel").hidden = !on;
    $("vsProgress").hidden = !on;
    $("vsProgress").value = 0;
    ["vsInstrument", "vsFormat", "vsAudio", "vsFrom", "vsSuggest", "vsListen", "vsLyrics", "vsVoice", "vsDrums"].forEach(id => { $(id).disabled = on || ((id === "vsVoice" || id === "vsDrums") && makingVoice); });
    $("vsMix").inert = on;
  }

  function cancel() {
    if (!busy) return;
    busy.cancelled = true;
    if (busy.job) fetch(`/api/studio/${busy.job}`, { method: "DELETE" }).catch(() => {});
    if (busy.remote) fetch(`/api/studio/remote/${busy.remote}`, { method: "DELETE" }).catch(() => {});
    say("Se canceló el video.");
  }

  /* ---------- Pantalla ---------- */
  function refresh() {
    const songOpen = !$("previewBlock").hidden && tabs().length > 0;
    $("studio").hidden = !canStudio() || !songOpen;
    if ($("studio").hidden) return;
    fillInstruments();
    $("vsFromBox").hidden = format() !== FORMATS.reel;
    if ($("vsFrom").value === "" && chosenTab()) $("vsFrom").value = suggestStart(chosenTab());
    renderMix();
    loadExtras();
    if ($("studio").open) schedulePreview();
  }

  function init() {
    if (!$("studio") || !canStudio()) return;
    new MutationObserver(refresh).observe($("previewBlock"), { attributes: true, attributeFilter: ["hidden"] });
    new MutationObserver(refresh).observe($("pvArrs"), { childList: true });
    $("studio").addEventListener("toggle", refresh);
    $("vsInstrument").addEventListener("change", () => { $("vsFrom").value = ""; refresh(); });
    $("vsFormat").addEventListener("change", refresh);
    $("vsAudio").addEventListener("change", renderMix);
    $("vsFrom").addEventListener("input", schedulePreview);
    $("vsSuggest").addEventListener("click", () => { const t = chosenTab(); if (t) { $("vsFrom").value = suggestStart(t); schedulePreview(); } });
    $("vsScrub").addEventListener("input", () => { stopListening(); schedulePreview(); });
    $("vsListen").addEventListener("click", listen);
    // Cambiar algo mientras suena: se para, y al volver a escuchar ya suena con lo nuevo
    ["vsInstrument", "vsFormat", "vsAudio", "vsFrom"].forEach(id => $(id).addEventListener("change", stopListening));
    $("vsMix").addEventListener("change", stopListening);
    $("studio").addEventListener("toggle", () => { if (!$("studio").open) stopListening(); });
    $("vsMake").addEventListener("click", make);
    $("vsVoice").addEventListener("click", () => makePart("voice"));
    $("vsDrums").addEventListener("click", () => makePart("drums"));
    $("vsInstrument").addEventListener("change", renderMix);
    $("vsLyrics").addEventListener("change", schedulePreview);
    $("vsCancel").addEventListener("click", cancel);
    refresh();
    const asked = new URLSearchParams(location.search).get("estudio");
    if (asked && isLocal() && /^[0-9a-f]{32}$/.test(asked)) runRemote(asked);
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
  return { refresh };
})();
