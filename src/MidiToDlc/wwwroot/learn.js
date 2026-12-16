/* "Aprende la canción": las notas vienen hacia el mástil y el micrófono valida cada una, en nota y en tiempo. */
window.Learn = (() => {
  const LOOK_AHEAD_S = 3.5;
  const LOOK_BEHIND_S = 0.2;
  /* Inclinación de la pista (0 plana, 100 empinada) y tamaño de los números: los elige quien toca en Ajustes */
  const TILT_KEY = "midiToDlc.tilt", NUMBERS_KEY = "midiToDlc.numberScale";
  let depth = 0.95, horizonAt = 0.2;
  const numberScale = () => window.MidiToDlcNumberScale || 1;
  const stripOn = () => !$("lnTabCanvas").hidden;
  const STRIP_HEIGHT = 150;
  const LEAD_IN_S = 4;
  const END_PAUSE_S = 2;
  const SEEK_STEP_S = 5;
  const CHORD_GROUP_MS = 30;
  const ANCHOR_S = 2;
  const MIN_ANCHOR_FRETS = 4;
  const MIN_VISIBLE_FRETS = 7;
  const CAMERA_SPEED = 3.5;
  const CAMERA_LOOK_S = 0.7;
  const PROGRESS_SEGMENTS = 48;
  const FLASH_DECAY = 5;
  const LEVEL_SCALE = 8;
  const LATENCY_KEY = "midiToDlc.micLatencyMs";
  const STRING_COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6"]
    .map(t => getComputedStyle(document.documentElement).getPropertyValue(t).trim());
  const ANCHOR_COLOR = "#2fd0e8";
  const FRET_NUMBER_COLOR = "#f2a93a";
  const HIT_COLOR = "#ffffff";
  const MISS_COLOR = "#5a5f6b";
  const PROGRESS_COLOR = "#c13cf0";
  const GEM_NUMBER_SIZE = 30, GEM_NUMBER_MIN = 10;
  const GEM_NUMBER_EDGE = "#050709";
  const NUMBERS_ROOM = 46;
  const LEVELS = 5;            // el último nivel son todas las notas
  const SECTION_BARS = 4;
  const FALLBACK_BAR_S = 2;    // sin compases en el MIDI, los pedazos van por tiempo
  const BEAT_TOLERANCE_S = 0.04;
  const PHRASE_GAP_S = 0.5;
  const LEVEL_UP_SCORE = 0.9, LEVEL_DOWN_SCORE = 0.5;
  const STAR_SCORES = [60, 75, 90, 98];
  const MANY_NOTES_SHARE = 0.5;
  const HISTORY_MAX = 30, HISTORY_SHOWN = 5, RECORDS_SHOWN = 3;
  const MILESTONE_MS = 1500;
  const ALL_NOTES = String(LEVELS);
  const LOOP_LEAD_S = 2;       // tiempo real para preparar la mano antes del tramo
  const LOOP_TAIL_S = 0.45;    // lo que tarda en calificarse la última nota del tramo
  const LOOP_BARS = 4;
  const SPEED_STEP = 5, MAX_SPEED = 100;
  const PASS_SCORE = 90;
  const MAP_GOOD = 0.9, MAP_OK = 0.6;
  const MAP_GOOD_COLOR = "#7cf29a", MAP_OK_COLOR = "#f2c12e", MAP_BAD_COLOR = "#ff8a80";
  const WEAK_SEGMENTS = 3, WEAK_MIN_NOTES = 4;
  const DRAG_MIN_PX = 6;
  const ADJUST_MIN_MS = 25;    // por debajo de esto no vale la pena compensar
  const PASS_MESSAGE_MS = 1500;
  const WAIT_KEY = "midiToDlc.waitMode", AUTO_KEY = "midiToDlc.autoSpeed";
  const HIT_GLOW = "#ffd23c";
  const WRONG_COLOR = "#ff8a80";
  const WARN_S = 0.5;          // desde cuándo se avisa de la nota que llega
  const HIT_FADE_S = 0.35;
  const BURST_S = 0.45;
  const HINT_S = 0.9;          // cuánto dura la indicación de un fallo
  const BLINK_SPEED = 22;
  const WAIT_PULSE_MS = 180;
  // La misma nota repetida en la misma cuerda se ve unida, mientras no pase más de esto entre una y otra
  const REPEAT_GAP_S = 2;
  const SEQ_KEY = "midiToDlc.noteList", LYRICS_KEY = "midiToDlc.lyrics";
  const LYRIC_LEAD_S = 1.2;    // la línea aparece un poco antes de cantarla
  const LYRIC_HOLD_S = 2;      // y se queda un poco después
  const CAMERA_SHADE = 0.12;   // apenas oscurece la cámara, para que las notas se lean sin taparla
  const HIGHEST_FRET = 24;
  const TUNE_SMOOTH = 0.35, TUNE_OK_CENTS = 15;
  const TOLERANCE_KEY = "midiToDlc.hitWindowMs";
  const TAB_STRIP_KEY = "midiToDlc.tabStrip", TUNE_FIRST_KEY = "midiToDlc.tuneFirst";
  // Afinador: qué tan cerca de una cuerda al aire hay que estar, y cuánto sostenerla afinada
  const TUNER_NEAR = 2.5, TUNER_OK_CENTS = 8, TUNER_HOLD_MS = 600, TUNER_RANGE = 50;
  const DEFAULT_TOLERANCE_MS = 150;
  // Teclado MIDI: va en la misma lista que los micrófonos, con este valor
  const KEYS = "midi-keys";
  const KEYS_KEY = "midiToDlc.useKeys", KEYS_SOUND_KEY = "midiToDlc.keysSounds", KEYS_VOLUME_KEY = "midiToDlc.keysVolume";
  const KEYS_VOLUME = 100, KEYS_VOLUME_MAX = 200;
  const KEYS_VIEW_KEY = "midiToDlc.keysView", KEYS_OCTAVES_KEY = "midiToDlc.keysOctaves";
  const SYNTH_DELAY_MS = 9;    // lo que tarda el sintetizador, medido; lo demás lo pone la salida de audio
  const DELAY_OK_MS = 45;
  const KEYS_NOTICE_MS = 5000;
  const PIANO_WINDOW_S = 3;    // cuánto antes de tocarla aparece una nota arriba
  const PIANO_MAX_W = 1200, PIANO_SIDE = 16, PIANO_KEYS_SHARE = 0.26, PIANO_KEYS_MAX = 170;
  const PIANO_MIN_NOTE = 22, PIANO_NOTE_GAP = 3;
  const PIANO_WHITE = "#4fb3ff", PIANO_BLACK = "#b58cff", PIANO_NEXT = "#f2c12e", PIANO_GOOD = "#7cf29a", PIANO_BAD = "#ff8a80";
  const KEYS_SOUND_LISTS = ["lnKeysSoundStart", "lnKeysSound"];
  const KEYS_AUTO = { bass: "bass-finger", guitar: "gtr-clean", other: "piano" };
  const DISPLAY_FONT = getComputedStyle(document.documentElement).getPropertyValue("--display").trim() || "sans-serif";

  const $ = (id) => document.getElementById(id);
  const api = () => window.Preview.learn;

  let open = false;
  let tab = null;              // arreglo o pista que se practica
  let gems = [];
  let anchors = [];
  let progress = [];
  let judge = null;
  let tracker = null;
  let frameId = 0;
  let lastFrame = 0;
  let cam = { center: 3, frets: MIN_VISIBLE_FRETS };
  let flashes = [];
  let mic = null;              // { stream, source, node, sink }
  let heard = null;
  let lastEnd = 0;
  let finished = false;
  let saved = null;            // cómo estaba la vista previa, para dejarla igual al salir
  let best = {};
  let records = {};            // por instrumento: "velocidad|nivel" → { pct, points, stars, date }
  let history = {};            // por instrumento: los intentos completos, del más viejo al más nuevo
  let adaptive = {};           // por instrumento: el nivel de cada sección
  let lastRuns = {};           // por instrumento: la última partida, cuente o no para el récord
  let levelChoice = ALL_NOTES; // "1"…"5" o "auto"
  let allGems = [];
  let sectionLevels = [];
  let wholeRun = false;        // de principio a fin, sin saltar: lo único que cuenta para el récord
  let runSpeed = 100;
  let lastTabKey = null;
  let chordSoon = false;
  let feedbackTimer = null;
  let tune = 0;
  let tuner = { string: -1, since: 0, cents: 0, done: new Set() };
  let tunePitch = null;
  let loop = null;             // { from, to, pass, last }: el tramo que se repite
  let waiting = null;          // la nota en la que la canción se detuvo a esperar
  let drag = null;
  let transparent = false;     // sin fondo: el juego queda como capa para ponerlo sobre el video del celular
  let viewMode = "game";       // "game", "piano" (las notas caen sobre el teclado), "camGame" (cámara con las notas encima) o "camTab" (cámara con la tablatura)
  let stripBefore = null;      // cómo estaba la tablatura antes de pasar a cámara + tablatura
  const cameraBehind = () => viewMode === "camGame" || viewMode === "camTab";
  let sequence = [];           // la lista de notas en orden, con las repetidas juntas
  let seqIndex = -1;
  let lyrics = { songId: null, lines: [] };
  let lyricLine = -2, lyricSung = -1;
  // Misión de "Estudiar tema": el tramo, la velocidad y qué ayudas se quitan; cada pasada se la califica Study
  let mission = null;
  let songGainBefore = null;
  let pulseBeat = -1;
  let stripBeforeMission = null;
  const blindNow = () => !!mission?.noHighway;

  /* ---------- Datos ---------- */
  function buildGems(source) {
    const off = api().offsetS();
    const list = [];
    source.notes.forEach(([ms, dur, string, fret, pitch]) => {
      const last = list[list.length - 1];
      if (last && ms - last.ms <= CHORD_GROUP_MS) {
        last.notes.push({ string, fret });
        if (!last.pitches.includes(pitch)) last.pitches.push(pitch);
        last.dur = Math.max(last.dur, dur / 1000);
      } else {
        list.push({ ms, t: ms / 1000 + off, dur: dur / 1000, notes: [{ string, fret }], pitches: [pitch] });
      }
    });
    return list;
  }

  /* Qué tan fuerte es cada nota dentro del compás: en el tiempo fuerte, larga, o la primera de una frase */
  function assignLevels(list) {
    const off = api().offsetS();
    const beatTimes = api().beats().map(b => ({ t: b[0] / 1000 + off, down: !!b[1] }));
    const bars = beatTimes.filter(b => b.down).map(b => b.t);
    const measures = new Map();
    let beat = 0, bar = 0;
    list.forEach((gem, i) => {
      while (beat + 1 < beatTimes.length && beatTimes[beat + 1].t <= gem.t + BEAT_TOLERANCE_S) beat++;
      while (bar < bars.length && bars[bar] <= gem.t + BEAT_TOLERANCE_S) bar++;
      const now = beatTimes[beat], next = beatTimes[beat + 1];
      let strength = 0;
      if (now && Math.abs(gem.t - now.t) <= BEAT_TOLERANCE_S) strength = now.down ? 3 : 2;
      else if (now && next && Math.abs(gem.t - (now.t + next.t) / 2) <= BEAT_TOLERANCE_S) strength = 1;
      const previous = list[i - 1];
      const startsPhrase = !previous || gem.t - (previous.t + previous.dur) > PHRASE_GAP_S;
      gem.strength = strength + Math.min(gem.dur, 1) + (startsPhrase ? 1 : 0) + (gem.pitches.length > 1 ? 0.5 : 0);
      const measure = bars.length < 2 ? Math.floor(gem.t / FALLBACK_BAR_S) : bar;
      gem.section = Math.floor(measure / SECTION_BARS);
      if (!measures.has(measure)) measures.set(measure, []);
      measures.get(measure).push(gem);
    });
    // Por compás, para que ninguno se quede vacío en los niveles bajos
    measures.forEach(group => {
      [...group].sort((a, b) => b.strength - a.strength || a.t - b.t).forEach((gem, i) => {
        gem.level = Math.floor(i / group.length * LEVELS) + 1;
      });
    });
  }

  const levelLimit = (gem) => levelChoice === "auto" ? sectionLevels[gem.section] || 1 : Number(levelChoice);

  /* Las notas que se tocan según el nivel; lo demás se dibuja y califica como si no existiera */
  /* Si la cuerda repite el mismo traste, la nota sigue encendida hasta que cambie */
  function linkRepeats(list) {
    const lastOn = new Map();
    list.forEach(gem => gem.notes.forEach(note => {
      note.next = null;
      note.holdEnd = gem.t + gem.dur;
      const prev = lastOn.get(note.string);
      if (prev && prev.note.fret === note.fret && gem.t - prev.end < REPEAT_GAP_S) prev.note.next = note;
      lastOn.set(note.string, { note, end: gem.t + gem.dur });
      note.t = gem.t;
    }));
    for (let i = list.length - 1; i >= 0; i--) {
      list[i].notes.forEach(note => { if (note.next) note.holdEnd = Math.max(note.holdEnd, note.next.holdEnd); });
      list[i].reach = Math.max(list[i].t + list[i].dur, ...list[i].notes.map(n => n.next ? n.next.t : 0));
    }
  }

  function rebuildVisible() {
    gems = allGems.filter(g => g.level <= levelLimit(g));
    gems.forEach(g => { g.state = g.state || "pending"; });
    linkRepeats(gems);
    buildSequence();
    anchors = buildAnchors(gems);
    progress = buildProgress(gems);
    if (judge) judge.gems = gems;
    updateMastery();
  }

  function prepareTab() {
    allGems = buildGems(tab);
    const last = allGems[allGems.length - 1];
    lastEnd = last ? last.t + last.dur : api().duration();
    assignLevels(allGems);
    const count = last ? Math.max(...allGems.map(g => g.section)) + 1 : 0;
    const known = adaptive[tab.key];
    sectionLevels = known?.length === count ? known : new Array(count).fill(1);
    rebuildVisible();
  }

  /* Cuánto de la canción ya se muestra en Adaptable */
  function updateMastery() {
    const on = levelChoice === "auto" && allGems.length > 0;
    $("lnMasteryBox").hidden = !on;
    if (on) $("lnMastery").textContent = `${Math.round(allGems.filter(g => g.level <= levelLimit(g)).length / allGems.length * 100)}%`;
  }

  /* Dónde va la mano en cada tramo: se dibuja como una caja en el piso del mástil */
  function buildAnchors(list) {
    const result = [];
    let i = 0;
    while (i < list.length) {
      const from = list[i].t;
      const until = from + ANCHOR_S;
      let low = Infinity, high = -Infinity;
      for (; i < list.length && list[i].t < until; i++) {
        list[i].notes.forEach(n => {
          if (n.fret > 0) { low = Math.min(low, n.fret); high = Math.max(high, n.fret); }
        });
      }
      const previous = result[result.length - 1];
      const left = low === Infinity ? (previous ? previous.left : 0) : low - 1;
      const right = Math.max(high === -Infinity ? left + MIN_ANCHOR_FRETS : high, left + MIN_ANCHOR_FRETS);
      if (previous && previous.left === left && previous.right === right) previous.to = until;
      else {
        if (previous) previous.to = from;
        result.push({ from, to: until, left, right });
      }
    }
    return result;
  }

  function buildProgress(list) {
    const total = lastEnd || 1;
    const size = total / PROGRESS_SEGMENTS;
    const counts = Array.from({ length: PROGRESS_SEGMENTS }, (_, i) => ({ from: i * size, to: (i + 1) * size, gems: [] }));
    list.forEach(g => counts[Math.min(PROGRESS_SEGMENTS - 1, Math.floor(g.t / size))]?.gems.push(g));
    return counts;
  }

  const anchorAt = (pos) => anchors.find(a => pos >= a.from && pos < a.to)
    || anchors.find(a => a.from > pos) || anchors[anchors.length - 1];

  /* ---------- Dibujo ---------- */
  const TOUCH = matchMedia("(pointer: coarse)");
  const BAND_GAP = 10, PROGRESS_TOP = 62, PROGRESS_H = 22;
  /* Hasta dónde llegan, medido desde arriba de la pista, las franjas opacas del celular; 0 en el PC o con la cámara detrás */
  function topBands(canvasRect) {
    if (!TOUCH.matches || $("learn").classList.contains("camera-behind")) return 0;
    let bottom = 0;
    for (const id of ["lnNotesBand", "lnLyrics"]) {
      const el = $(id);
      if (!el || el.hidden) continue;
      bottom = Math.max(bottom, el.getBoundingClientRect().bottom - canvasRect.top);
    }
    return bottom ? bottom + BAND_GAP : 0;
  }

  function layout(canvas) {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = r.width, H = r.height;
    // En el celular los controles pueden ser una columna al lado (acostado): solo tapan el piso si van abajo
    const bar = $("lnControls");
    const barBelow = bar.offsetWidth >= W * 0.6 ? bar.offsetHeight : 0;
    const bands = topBands(r);
    return {
      g, W, H, bands,
      // Con la tablatura abajo la pista queda más baja: se inclina más para que las notas de adelante no tapen las de atrás
      // En el celular las franjas de arriba (números, notas, letra) son opacas: la pista empieza debajo de ellas
      horizon: Math.max(H * Math.max(0.03, horizonAt - (stripOn() ? 0.1 : 0)), bands ? bands + PROGRESS_H + BAND_GAP : 0),
      depth: depth + (stripOn() ? 0.35 : 0),
      // Los números de los trastes van debajo del mástil: no deben quedar tras los controles
      ground: Math.min(H * 0.84, H - barBelow - NUMBERS_ROOM),
      span: H * 0.27,
      unit: W * 0.82 / cam.frets,
    };
  }

  /* x en trastes, height de 0 (piso) a 1 (cuerda más alta), z en segundos hacia adelante */
  function project(view, x, height, z) {
    const s = 1 / (1 + Math.max(z, -0.5) * view.depth);
    return {
      x: view.W / 2 + (x - cam.center) * view.unit * s,
      y: view.horizon + (view.ground - height * view.span - view.horizon) * s,
      s,
    };
  }

  /* La cuerda grave va arriba, como en Rocksmith */
  const stringHeight = (string, count) => 0.12 + 0.88 * (count - 1 - string) / Math.max(count - 1, 1);

  function floorQuad(g, view, left, right, z1, z2) {
    const a = project(view, left, 0, z1), b = project(view, right, 0, z1);
    const c = project(view, right, 0, z2), d = project(view, left, 0, z2);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.lineTo(d.x, d.y); g.closePath();
  }

  /* La cámara llena la pantalla, recortada para no deformarse */
  function drawCamera(g, view) {
    const video = $("lnCam");
    if (!video.videoWidth) return false;
    const scale = Math.max(view.W / video.videoWidth, view.H / video.videoHeight);
    const w = video.videoWidth * scale, h = video.videoHeight * scale;
    g.drawImage(video, (view.W - w) / 2, (view.H - h) / 2, w, h);
    g.fillStyle = `rgba(5,7,9,${CAMERA_SHADE})`;
    g.fillRect(0, 0, view.W, view.H);
    return true;
  }

  /* Con la cámara no hay cielo ni piso: solo las líneas de los trastes, las notas y el mástil */
  function drawBackground(g, view) {
    if (transparent) g.clearRect(0, 0, view.W, view.H);
    const camera = transparent || (cameraBehind() && drawCamera(g, view));
    if (!camera) {
      const sky = g.createLinearGradient(0, 0, 0, view.H);
      sky.addColorStop(0, "#071318"); sky.addColorStop(0.45, "#0a1f26"); sky.addColorStop(1, "#050709");
      g.fillStyle = sky;
      g.fillRect(0, 0, view.W, view.H);
    }
    if (viewMode === "camTab") return;
    const low = Math.floor(cam.center - cam.frets), high = Math.ceil(cam.center + cam.frets);
    if (!camera) {
      floorQuad(g, view, low, high, 0, LOOK_AHEAD_S);
      const floor = g.createLinearGradient(0, view.horizon, 0, view.ground);
      floor.addColorStop(0, "rgba(14,40,50,.25)"); floor.addColorStop(1, "rgba(16,44,54,.9)");
      g.fillStyle = floor;
      g.fill();
    }
    g.lineWidth = 1;
    for (let f = Math.max(low, 0); f <= high; f++) {
      const a = project(view, f, 0, 0), b = project(view, f, 0, LOOK_AHEAD_S);
      g.strokeStyle = "rgba(120,190,205,.22)";
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    }
  }

  function drawBeats(g, view, pos) {
    const off = api().offsetS();
    const low = cam.center - cam.frets, high = cam.center + cam.frets;
    api().beats().forEach(b => {
      const z = b[0] / 1000 + off - pos;
      if (z < 0 || z > LOOK_AHEAD_S) return;
      const a = project(view, low, 0, z), c = project(view, high, 0, z);
      g.strokeStyle = b[1] === 1 ? "rgba(190,235,245,.5)" : "rgba(150,205,220,.16)";
      g.lineWidth = b[1] === 1 ? 2 * a.s : 1;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(c.x, c.y); g.stroke();
    });
  }

  function drawAnchors(g, view, pos) {
    anchors.forEach(a => {
      const z1 = Math.max(a.from - pos, 0), z2 = Math.min(a.to - pos, LOOK_AHEAD_S);
      if (z2 <= 0 || z1 >= LOOK_AHEAD_S) return;
      floorQuad(g, view, a.left, a.right, z1, z2);
      g.fillStyle = "rgba(47,208,232,.1)";
      g.fill();
      g.strokeStyle = ANCHOR_COLOR;
      g.lineWidth = 1.5;
      g.stroke();
      // Los números de los trastes llegan junto con cada caja
      if (a.from - pos > 0.05) {
        g.font = `700 ${Math.max(10, 24 * numberScale() * project(view, 0, 0, z1).s)}px ${DISPLAY_FONT}`;
        g.fillStyle = FRET_NUMBER_COLOR;
        g.textAlign = "center"; g.textBaseline = "top";
        for (let f = a.left + 1; f <= a.right; f++) {
          const p = project(view, f - 0.5, 0, z1);
          g.fillText(f, p.x, p.y + 3);
        }
      }
    });
  }

  function gemColor(gem, string) {
    if (gem.state === "hit") return HIT_GLOW;
    if (gem.state === "miss") return MISS_COLOR;
    return STRING_COLORS[string] || HIT_COLOR;
  }

  // Mientras el Estudio dibuja un video, el reloj es la canción y no la pantalla
  let videoClockMs = null;
  const hitAge = (gem) => gem.hitAt == null ? null : ((videoClockMs ?? performance.now()) - gem.hitAt) / 1000;

  /* Dónde cae una nota en el mástil; la cuerda al aire ocupa toda la caja de la mano */
  function notePlace(gem, note) {
    const anchor = anchorAt(gem.t);
    return note.fret === 0
      ? { x: (anchor.left + anchor.right) / 2, width: anchor.right - anchor.left }
      : { x: note.fret - 0.5, width: 0.72 };
  }

  function drawNote(g, view, gem, note, z, count) {
    const height = stringHeight(note.string, count);
    const color = gemColor(gem, note.string);
    const open = note.fret === 0;
    const { x, width: size } = notePlace(gem, note);
    // Hasta la siguiente vez que suena la misma nota: una banda que no se apaga
    if (note.next && note.next.t - gem.t + z > 0) {
      const near = project(view, x, height, Math.max(z, 0)), far = project(view, x, height, Math.min(note.next.t - gem.t + z, LOOK_AHEAD_S));
      g.strokeStyle = STRING_COLORS[note.string] || HIT_COLOR; g.globalAlpha = 0.55;
      g.lineWidth = Math.max(3, view.unit * (open ? 0.5 : 0.42) * near.s);
      g.lineCap = "round";
      g.beginPath(); g.moveTo(near.x, near.y); g.lineTo(far.x, far.y); g.stroke();
      g.lineCap = "butt";
      g.globalAlpha = 1;
    }
    if (gem.dur > 0.25 && z + gem.dur > 0 && !open) {
      const near = project(view, x, height, Math.max(z, 0)), far = project(view, x, height, Math.min(z + gem.dur, LOOK_AHEAD_S));
      g.strokeStyle = color; g.globalAlpha = 0.35;
      g.lineWidth = Math.max(2, view.unit * 0.3 * near.s);
      g.beginPath(); g.moveTo(near.x, near.y); g.lineTo(far.x, far.y); g.stroke();
      g.globalAlpha = 1;
    }
    if (z < -LOOK_BEHIND_S || z > LOOK_AHEAD_S) return;
    // Bien tocada: se enciende en amarillo, crece un poco y se desvanece
    const age = hitAge(gem);
    const fade = age == null ? 1 : Math.max(0, 1 - age / HIT_FADE_S);
    if (!fade) return;
    const arrival = z / api().rate();
    const warn = gem.state === "pending" && arrival >= 0 && arrival < WARN_S ? 1 - arrival / WARN_S : 0;
    const p = project(view, x, height, z);
    const foot = project(view, x, 0, z);
    g.strokeStyle = color; g.globalAlpha = 0.35 * fade; g.lineWidth = 1;
    g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(foot.x, foot.y); g.stroke();
    g.globalAlpha = gem.state === "miss" ? 0.55 : fade;
    const grow = 1 + (1 - fade) * 0.4;
    const w = view.unit * size * p.s * grow, h = Math.max(5, (open ? 10 : 24) * p.s) * grow;
    g.fillStyle = color + (age == null ? "40" : "b0");
    g.shadowColor = color;
    g.shadowBlur = age == null ? warn * 22 : 26;
    g.fillRect(p.x - w / 2, p.y - h / 2, w, h);
    g.strokeStyle = color; g.lineWidth = Math.max(1.5, (3.5 + warn * 2.5) * p.s);
    g.strokeRect(p.x - w / 2, p.y - h / 2, w, h);
    g.shadowBlur = 0;
    // El traste que hay que pisar, con borde oscuro para que se lea sobre cualquier color
    const numberSize = Math.max(GEM_NUMBER_MIN * numberScale(), GEM_NUMBER_SIZE * numberScale() * p.s);
    g.font = `700 ${numberSize}px ${DISPLAY_FONT}`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.lineJoin = "round";
    g.lineWidth = Math.max(2, numberSize * 0.2);
    g.strokeStyle = GEM_NUMBER_EDGE;
    // En un teclado el traste no dice nada: se muestra la nota
    const tag = keysOn() ? api().latinName(tab.openStrings[note.string] + note.fret) : note.fret;
    g.strokeText(tag, p.x, p.y);
    g.fillStyle = HIT_COLOR;
    g.fillText(tag, p.x, p.y);
    g.globalAlpha = 1;
  }

  function drawChordFrame(g, view, gem, z, count) {
    const frets = gem.notes.filter(n => n.fret > 0).map(n => n.fret);
    if (!frets.length || z < -LOOK_BEHIND_S || z > LOOK_AHEAD_S) return;
    const age = hitAge(gem);
    const fade = age == null ? 1 : Math.max(0, 1 - age / HIT_FADE_S);
    if (!fade) return;
    const left = Math.min(...frets) - 1, right = Math.max(...frets);
    const a = project(view, left, 0, z), b = project(view, right, 0, z), c = project(view, right, 1.08, z), d = project(view, left, 1.08, z);
    g.strokeStyle = gem.state === "hit" ? HIT_GLOW : gem.state === "miss" ? MISS_COLOR : ANCHOR_COLOR;
    g.lineWidth = Math.max(1, 2 * a.s);
    g.globalAlpha = 0.75 * fade;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.lineTo(d.x, d.y); g.closePath(); g.stroke();
    g.globalAlpha = 1;
  }

  function drawGems(g, view, pos, count) {
    let first = 0;
    while (first < gems.length && (gems[first].reach ?? gems[first].t + gems[first].dur) < pos - LOOK_BEHIND_S) first++;
    let last = first;
    while (last < gems.length && gems[last].t < pos + LOOK_AHEAD_S) last++;
    for (let i = last - 1; i >= first; i--) {
      const gem = gems[i], z = gem.t - pos;
      if (gem.notes.length > 1) drawChordFrame(g, view, gem, z, count);
      gem.notes.forEach(n => drawNote(g, view, gem, n, z, count));
    }
  }

  /* Cuerdas que debían sonar y siguen en silencio: parpadean en su color */
  /* ---------- Vista Piano: las notas caen sobre las teclas del teclado conectado ---------- */
  const isBlackKey = (pitch) => [1, 3, 6, 8, 10].includes(pitch % 12);

  function drawPianoView(g, view, pos) {
    const { keysBetween, drawKeys, drawNote: drawFalling } = api().piano;
    const keys = window.MidiKeys;
    const bar = $("lnControls");
    const bottom = view.H - (bar.offsetWidth >= view.W * 0.6 ? bar.offsetHeight : 0) - 10;
    const box = progressBox(view);
    const top = box.y + box.h + 12;
    const keysH = Math.min(PIANO_KEYS_MAX, (bottom - top) * PIANO_KEYS_SHARE * 1.2);
    const hit = bottom - keysH;
    const w = Math.min(PIANO_MAX_W, view.W - PIANO_SIDE * 2);
    const x0 = (view.W - w) / 2;
    const [lo, hi] = keys.range();
    const layout = keysBetween(lo, hi, w);
    const pxPerS = (hit - top) / PIANO_WINDOW_S;
    const Y = (t) => hit - (t - pos) * pxPerS;

    if (!transparent) { g.fillStyle = "#071015"; g.fillRect(0, 0, view.W, view.H); }
    else g.clearRect(0, 0, view.W, view.H);
    g.save();
    g.translate(x0, 0);
    g.save();
    g.beginPath(); g.rect(0, top, w, hit - top); g.clip();
    // Cada tecla negra baja su sombra, para seguir con la vista en qué tecla cae la nota
    layout.at.forEach((key, p) => {
      if (key.black) { g.fillStyle = "rgba(255,255,255,.035)"; g.fillRect(key.x, top, key.w, hit - top); }
      else if (p % 12 === 0) { g.fillStyle = "rgba(255,255,255,.16)"; g.fillRect(key.x, top, 1, hit - top); }
    });
    const off = api().offsetS();
    api().beats().forEach(([ms, down]) => {
      const t = ms / 1000 + off;
      if (t < pos || t > pos + PIANO_WINDOW_S) return;
      g.fillStyle = down ? "rgba(255,255,255,.22)" : "rgba(255,255,255,.08)";
      g.fillRect(0, Y(t), w, 1);
    });

    // De la más lejana a la más cercana, cortando cada nota donde su tecla se vuelve a tocar
    const falling = [];
    const nextOn = new Map();
    for (let i = gems.length - 1; i >= 0; i--) {
      const gem = gems[i];
      if (gem.t > pos + PIANO_WINDOW_S * 2) continue;
      if (gem.t + gem.dur < pos - HINT_S && gem.t < pos - HINT_S) { if (gem.reach < pos - HINT_S) break; continue; }
      const used = new Set(gem.pitches.map(p => keys.keyFor(p)));
      used.forEach(pitch => {
        const start = Y(gem.t);
        let end = Y(Math.min(gem.t + gem.dur, nextOn.get(pitch) ?? Infinity)) + PIANO_NOTE_GAP;
        const ceiling = nextOn.has(pitch) ? Y(nextOn.get(pitch)) + PIANO_NOTE_GAP : -Infinity;
        end = Math.max(Math.min(end, start - PIANO_MIN_NOTE), ceiling);
        nextOn.set(pitch, gem.t);
        const black = isBlackKey(pitch);
        const color = gem.state === "hit" ? PIANO_GOOD : gem.state === "miss" ? MISS_COLOR : gem === waiting ? PIANO_NEXT : black ? PIANO_BLACK : PIANO_WHITE;
        falling.push({ key: layout.at.get(pitch), color, y: end, height: Math.max(3, start - end), sounding: gem.state === "hit" || gem === waiting, pitch });
      });
    }
    g.textAlign = "center"; g.textBaseline = "alphabetic";
    falling.filter(n => !n.key.black).forEach(n => drawFalling(g, n, hit));
    falling.filter(n => n.key.black).forEach(n => drawFalling(g, n, hit));
    g.restore();

    // Las teclas: amarilla la que toca ahora, verde la que acierta y roja la que no es
    const rate = api().rate();
    const due = waiting ? [waiting] : gems.filter(gem => gem.state === "pending" && Math.abs(gem.t - pos) <= judgeWindow() * rate);
    const recent = gems.filter(gem => gem.state === "hit" && Math.abs(gem.t - pos) <= Math.max(gem.dur, BURST_S));
    const classes = (list) => new Set(list.flatMap(gem => gem.pitches.map(p => p % 12)));
    const good = classes([...due, ...recent]);
    const pressed = new Map();
    due.forEach(gem => gem.pitches.forEach(p => pressed.set(keys.keyFor(p), PIANO_NEXT)));
    const judging = judge && (waiting || api().isPlaying());
    keys.heldPitches().forEach(p => pressed.set(p, !judging ? PIANO_WHITE : good.has(p % 12) ? PIANO_GOOD : due.length ? PIANO_BAD : PIANO_WHITE));
    g.translate(0, hit);
    drawKeys(g, layout, keysH, pressed, true);
    g.fillStyle = PIANO_NEXT; g.fillRect(0, -2, w, 2);
    g.restore();
  }

  const judgeWindow = () => judge?.hitWindow || DEFAULT_TOLERANCE_MS / 1000;

  function silentStrings(pos) {
    const blink = new Map();
    if (!judge) return blink;
    const rate = api().rate();
    for (const gem of gems) {
      const age = (pos - gem.t) / rate;
      if (age < judge.hitWindow) break;
      if (age > HINT_S) continue;
      const silent = gem.state === "pending" ? gem.wrong == null && !gem.partial && gem.offMs == null : gem.reason === "silent";
      if (silent) gem.notes.forEach(n => blink.set(n.string, 0.6 + 0.4 * Math.sin(age * BLINK_SPEED)));
    }
    if (waiting) waiting.notes.forEach(n => blink.set(n.string, 0.35 + 0.25 * Math.sin(performance.now() / WAIT_PULSE_MS)));
    return blink;
  }

  function neckBox(g, view, x, width, height, scale) {
    const p = project(view, x, height, 0);
    const w = view.unit * width * scale, h = 26 * scale;
    g.strokeRect(p.x - w / 2, p.y - h / 2, w, h);
  }

  /* Si sonó otra nota: hacia dónde corregir. Supone la misma cuerda, porque el micrófono no sabe en cuál fue */
  function drawArrow(g, view, gem, count) {
    const note = gem.notes[0];
    // El camino más corto: una octava de más puede ser error del detector, y la octava también vale como acierto
    const raw = gem.pitches[0] - gem.wrong;
    const diff = raw - 12 * Math.round(raw / 12);
    if (!diff || keysOn()) return;   // la flecha cuenta trastes
    const playedFret = note.fret - diff;
    const p = project(view, notePlace(gem, note).x, stringHeight(note.string, count), 0);
    const dir = diff > 0 ? -1 : 1;
    const tip = p.y - 40 + dir * 14, base = p.y - 40 - dir * 14;
    g.fillStyle = WRONG_COLOR;
    g.strokeStyle = GEM_NUMBER_EDGE; g.lineWidth = 3; g.lineJoin = "round";
    g.beginPath(); g.moveTo(p.x, tip); g.lineTo(p.x + 15, base); g.lineTo(p.x - 15, base); g.closePath();
    g.stroke(); g.fill();
    if (playedFret < 0 || playedFret > HIGHEST_FRET) return;
    const label = `${Math.abs(diff)} ${Math.abs(diff) === 1 ? "traste" : "trastes"}`;
    g.font = `700 20px ${DISPLAY_FONT}`;
    g.textAlign = "left"; g.textBaseline = "middle";
    g.strokeText(label, p.x + 21, p.y - 40);
    g.fillText(label, p.x + 21, p.y - 40);
  }

  /* Mientras se repite la misma nota, su lugar en el mástil queda encendido */
  function drawHolds(g, view, pos, count) {
    for (const gem of gems) {
      if (gem.t > pos) break;
      gem.notes.forEach(note => {
        if (!note.next || note.next.t <= pos) return;
        const { x, width } = notePlace(gem, note);
        g.strokeStyle = STRING_COLORS[note.string] || HIT_COLOR;
        g.shadowColor = g.strokeStyle; g.shadowBlur = 18;
        g.lineWidth = 3.5;
        g.globalAlpha = 0.9;
        neckBox(g, view, x, width, stringHeight(note.string, count), 1);
      });
    }
    g.globalAlpha = 1;
    g.shadowBlur = 0;
  }

  function drawHints(g, view, pos, count) {
    const rate = api().rate();
    for (const gem of gems) {
      const arrival = (gem.t - pos) / rate;
      if (arrival > WARN_S) break;
      if (arrival < -HINT_S) continue;
      const age = hitAge(gem);
      gem.notes.forEach(note => {
        const { x, width } = notePlace(gem, note);
        const height = stringHeight(note.string, count);
        if (gem.state === "pending" && arrival >= 0) {
          // Aviso: un marco en el mástil que se cierra sobre el lugar donde va a caer
          g.strokeStyle = STRING_COLORS[note.string];
          g.shadowColor = g.strokeStyle; g.shadowBlur = 12;
          g.lineWidth = 2.5;
          g.globalAlpha = 1 - arrival / WARN_S;
          neckBox(g, view, x, width, height, 1 + arrival / WARN_S);
        } else if (age != null && age < BURST_S) {
          g.strokeStyle = HIT_GLOW;
          g.shadowColor = HIT_GLOW; g.shadowBlur = 30;
          g.lineWidth = 4;
          g.globalAlpha = 1 - age / BURST_S;
          neckBox(g, view, x, width, height, 1 + age / BURST_S);
        }
      });
      g.globalAlpha = 1;
      g.shadowBlur = 0;
      if (gem.wrong != null && gem.state !== "hit") drawArrow(g, view, gem, count);
    }
  }

  function drawNeck(g, view, pos, dt, count) {
    const anchor = anchorAt(pos + 0.05);
    if (anchor) {
      const a = project(view, anchor.left, 0, 0), b = project(view, anchor.right, 0, 0);
      const top = project(view, anchor.left, 1.08, 0);
      g.strokeStyle = ANCHOR_COLOR; g.lineWidth = 3;
      g.shadowColor = ANCHOR_COLOR; g.shadowBlur = 14;
      g.strokeRect(a.x, top.y, b.x - a.x, a.y - top.y);
      g.shadowBlur = 0;
    }
    flashes = flashes.map(f => ({ ...f, power: f.power - dt * FLASH_DECAY })).filter(f => f.power > 0);
    const blink = silentStrings(pos);
    for (let s = 0; s < count; s++) {
      const p = project(view, 0, stringHeight(s, count), 0);
      const flash = flashes.find(f => f.string === s)?.power || 0;
      const missing = blink.get(s) || 0;
      g.strokeStyle = STRING_COLORS[s];
      g.lineWidth = (count === 4 ? 5 : 4) - s * 0.35 + flash * 3 + missing * 6;
      g.shadowColor = flash ? HIT_GLOW : STRING_COLORS[s];
      g.shadowBlur = 8 + flash * 18 + missing * 30;
      g.beginPath(); g.moveTo(0, p.y); g.lineTo(view.W, p.y); g.stroke();
    }
    g.shadowBlur = 0;
    const low = Math.max(Math.floor(cam.center - cam.frets), 0), high = Math.ceil(cam.center + cam.frets);
    g.textAlign = "center"; g.textBaseline = "top";
    for (let f = low + 1; f <= high; f++) {
      const p = project(view, f - 0.5, 0, 0);
      const inside = anchor && f > anchor.left && f <= anchor.right;
      g.font = `700 ${inside ? 30 : 20}px ${DISPLAY_FONT}`;
      g.fillStyle = inside ? FRET_NUMBER_COLOR : "rgba(242,169,58,.35)";
      g.fillText(f, p.x, p.y + 10);
    }
  }

  /* En el celular la barra va justo debajo de las franjas opacas de arriba (view.bands) */
  function progressBox(view) {
    return { x: view.W * 0.12, y: view.bands || PROGRESS_TOP, w: view.W * 0.76, h: PROGRESS_H };
  }

  function drawProgress(g, view, pos) {
    const box = progressBox(view);
    const size = box.w / progress.length;
    progress.forEach((seg, i) => {
      const x = box.x + i * size;
      const score = segmentScore(seg.gems);
      g.fillStyle = "rgba(255,255,255,.06)";
      g.fillRect(x, box.y, size - 1.5, box.h);
      if (seg.gems.length) {
        g.fillStyle = score == null ? PROGRESS_COLOR : score >= MAP_GOOD ? MAP_GOOD_COLOR : score >= MAP_OK ? MAP_OK_COLOR : MAP_BAD_COLOR;
        g.globalAlpha = score != null ? 1 : seg.from <= pos ? 0.7 : 0.45;
        g.fillRect(x, box.y, size - 1.5, box.h);
        g.globalAlpha = 1;
      }
    });
    const xAt = (t) => box.x + Math.min(Math.max(t, 0) / (lastEnd || 1), 1) * box.w;
    if (loop) {
      g.strokeStyle = ANCHOR_COLOR; g.lineWidth = 2;
      g.strokeRect(xAt(loop.from), box.y - 4, xAt(loop.to) - xAt(loop.from), box.h + 8);
    }
    if (drag) {
      g.fillStyle = "rgba(47,208,232,.35)";
      g.fillRect(Math.min(drag.a, drag.b), box.y - 4, Math.abs(drag.b - drag.a), box.h + 8);
    }
    g.fillStyle = HIT_COLOR;
    g.fillRect(xAt(pos) - 1, box.y - 3, 2, box.h + 6);
  }

  /* Parte de las notas calificadas que salió bien a la primera; null si aún no hay ninguna */
  function segmentScore(list) {
    const judged = list.filter(n => n.state === "hit" || n.state === "miss");
    if (!judged.length) return null;
    return judged.filter(n => n.state === "hit" && !n.retried).length / judged.length;
  }

  const scoreOf = (s) => {
    const total = s.hits + s.misses;
    return total ? Math.round((s.hits - s.retries) / total * 100) : null;
  };

  function updateCamera(pos, dt) {
    const anchor = anchorAt(pos + CAMERA_LOOK_S);
    if (!anchor) return;
    const center = (anchor.left + anchor.right) / 2;
    const frets = Math.max(MIN_VISIBLE_FRETS, anchor.right - anchor.left + 3);
    const k = 1 - Math.exp(-dt * CAMERA_SPEED);
    cam.center += (center - cam.center) * k;
    cam.frets += (frets - cam.frets) * k;
  }

  function nextGem(pos) {
    return gems.find(g => g.t >= pos - 0.05) || null;
  }

  const namesOf = (pitches) => pitches.map(p => `${api().noteName(p)} = ${api().latinName(p)}`).join(" · ");

  function updateHud(pos) {
    const gem = nextGem(pos);
    $("lnExpected").textContent = gem && !blindNow() ? namesOf(gem.pitches) : "—";
    chordSoon = gems.some(g => g.pitches.length > 1 && Math.abs(g.t - pos) < 0.5);
    if (heard != null) {
      const p = Math.round(heard);
      const cents = (heard - p) * 100;
      tune = p === tunePitch ? tune + (cents - tune) * TUNE_SMOOTH : cents;
      tunePitch = p;
      const shown = Math.round(tune);
      $("lnHeard").textContent = `${api().noteName(p)} = ${api().latinName(p)}`;
      $("lnHeard").classList.remove("ln-off");
      $("lnTune").style.setProperty("--cents", String(shown));
      $("lnTune").dataset.state = Math.abs(shown) <= TUNE_OK_CENTS ? "ok" : "off";
      $("lnTuneText").textContent = Math.abs(shown) <= TUNE_OK_CENTS ? "Afinado" : shown > 0 ? `Alto +${shown}` : `Bajo ${shown}`;
    } else {
      tunePitch = null;
      $("lnHeard").textContent = keysOn() ? "Teclado MIDI" : mic ? "Sin señal" : "Sin micrófono";
      $("lnHeard").classList.toggle("ln-off", !mic && !keysOn());
      $("lnTune").dataset.state = "idle";
      $("lnTuneText").textContent = "—";
    }
    if (judge) {
      const s = judge.stats;
      const score = scoreOf(s);
      $("lnScore").textContent = score == null ? "—" : `${score}%`;
      $("lnStreak").textContent = s.streak;
      $("lnPoints").textContent = s.points.toLocaleString("es");
      $("lnMult").textContent = `×${window.NoteJudge.multiplier(s.streak)}`;
    }
    $("lnTime").textContent = `${formatTime(pos)} / ${formatTime(lastEnd)}`;
    $("lnMeter").style.setProperty("--level", String(Math.min(1, (tracker?.level || 0) * LEVEL_SCALE)));
    $("lnPlayIcon").setAttribute("d", api().isPlaying() ? "M3 1.5h3.5v13H3zM9.5 1.5H13v13H9.5z" : "M3 1.5v13l11-6.5z");
    $("lnPlay").setAttribute("aria-label", waiting ? "Saltar esta nota" : api().isPlaying() ? "Pausar" : "Reproducir");
  }

  const formatTime = (s) => `${Math.floor(Math.max(s, 0) / 60)}:${String(Math.floor(Math.max(s, 0) % 60)).padStart(2, "0")}`;

  function frame(now) {
    if (!open) return;
    const dt = Math.min((now - lastFrame) / 1000, 0.1);
    lastFrame = now;
    const ctx = api().audioContext();
    // Se ve lo que se está oyendo, no lo que acaba de salir del programa
    const pos = api().position() - (api().isPlaying() ? outputLatency(ctx) * api().rate() : 0);
    updateCamera(pos, dt);
    const view = layout($("lnCanvas"));
    const count = tab.openStrings.length;
    const piano = viewMode === "piano" && !blindNow();
    if (piano) drawPianoView(view.g, view, pos);
    else drawBackground(view.g, view);
    if (piano) {
      // La vista Piano ya está dibujada entera
    } else if (blindNow()) {
      // A ciegas: solo el pulso y el mástil, sin las notas que vienen
      drawBeats(view.g, view, pos);
      drawNeck(view.g, view, pos, dt, count);
    } else if (viewMode !== "camTab") {
      drawAnchors(view.g, view, pos);
      drawBeats(view.g, view, pos);
      drawGems(view.g, view, pos, count);
      drawNeck(view.g, view, pos, dt, count);
      drawHolds(view.g, view, pos, count);
      drawHints(view.g, view, pos, count);
    }
    if (mission?.pulse) clickPulse(pos, ctx);
    drawProgress(view.g, view, pos);
    if (!$("lnTabCanvas").hidden) api().drawTab($("lnTabCanvas"), tab, pos);
    if (!$("lnTuner").hidden) updateTuner(now);
    if (!$("lnSeq").hidden) updateSequence(pos);
    updateLyrics(pos);
    if (judge?.tick && api().isPlaying() && !waiting) judge.tick(api().position() - totalLatency(ctx) * api().rate(), api().rate());
    updateHud(pos);
    if (api().isPlaying() && !waiting) {
      const pendingGem = judge && $("lnWait").checked ? judge.current() : null;
      if (pendingGem && pos >= pendingGem.t) startWait(pendingGem);
      else if (loop && pos >= Math.min(loop.to + LOOP_TAIL_S * api().rate(), api().duration() - 0.1)) endPass();
      // Con el margen justo antes del final, para que la reproducción no se detenga sola antes del resultado
      else if (!loop && !finished && pos >= Math.min(lastEnd + END_PAUSE_S, api().duration() - 0.1)) finish();
    }
    frameId = requestAnimationFrame(frame);
  }

  const outputLatency = (ctx) => ctx.outputLatency || ctx.baseLatency || 0;

  /* ---------- Micrófono ---------- */
  const manualLatency = () => (Number($("lnLatency").value) || 0) / 1000;

  function totalLatency(ctx) {
    const input = mic?.stream.getAudioTracks()[0]?.getSettings().latency || 0;
    return outputLatency(ctx) + input + manualLatency();
  }

  function onBlock({ samples, time }) {
    if (!tracker) return;
    const result = tracker.push(samples, time, chordSoon);
    if (!result) return;
    heard = result.midi;
    const ctx = api().audioContext();
    if (judge && waiting) {
      judge.listen(waiting, { onset: result.onset != null, midi: result.midi, chroma: result.chroma });
      if (waiting.state === "hit") {
        waiting = null;
        api().resume();
      }
      return;
    }
    if (!judge || !api().isPlaying()) return;
    const rate = api().rate();
    const songAt = (t) => api().position() - (ctx.currentTime - t + totalLatency(ctx)) * rate;
    judge.update({
      pos: songAt(result.time),
      onsetPos: result.onset == null ? null : songAt(result.onset),
      midi: result.midi,
      chroma: result.chroma,
    }, rate);
  }

  /* ---------- Teclado MIDI ---------- */
  const keysOn = () => window.MidiKeys.isOpen();

  function onKeyPress(pitch, held, ageS) {
    heard = pitch;
    if (!judge?.press) return;
    if (waiting) {
      judge.pressWaiting(waiting, pitch, held);
      if (waiting.state === "hit") {
        waiting = null;
        api().resume();
      }
      return;
    }
    if (!api().isPlaying()) return;
    const rate = api().rate();
    judge.press(pitch, api().position() - (ageS + totalLatency(api().audioContext())) * rate, rate);
  }

  function keysMessage() {
    const busy = window.MidiKeys.busy();
    const names = window.MidiKeys.names().filter(n => !busy.includes(n));
    if (busy.length && !names.length) return `Otro programa está usando el teclado (${busy.join(", ")}). Ciérralo y vuelve a elegir «Teclado MIDI».`;
    return names.length ? `Teclado listo (${names.join(", ")}). Toca unas teclas: deberías oírlo.`
      : "No veo ningún teclado MIDI. Conéctalo por USB y enciéndelo; aparece solo.";
  }

  async function startKeys() {
    stopMic();
    const ctx = api().audioContext();
    await ctx.resume();
    setStartMessage("Cargando el sonido del teclado…");
    applyKeysSound();
    await window.MidiKeys.open(ctx, api().liveOutput(), {
      onPress: onKeyPress,
      onRelease: (held) => { heard = held.length ? held[held.length - 1] : null; },
      onChange: () => setStartMessage(keysMessage()),
      onRange: showOctave,
      onVolume: (level) => setKeysVolume(Math.round(level * KEYS_VOLUME_MAX)),
    });
    applyKeysVolume();
    fitKeys();
    setStartMessage(keysMessage());
    if (window.MidiKeys.names().length && !window.MidiKeys.calibrated()) calibrateKeys();
    if (viewMode === "game") {
      let wanted = null;
      try { wanted = localStorage.getItem(KEYS_VIEW_KEY); } catch {}
      if (wanted !== "game") setView("piano");
    }
  }

  function fitKeys() {
    if (!tab) return;
    window.MidiKeys.fitTo(allGems.flatMap(g => g.pitches));
    const moved = readOctaves()[octaveId()];
    if (moved) window.MidiKeys.transpose(moved);
    showOctave();
  }

  /* La octava que se eligió a mano queda guardada para esa canción y ese instrumento */
  const octaveId = () => `${window.Library.currentId?.() ?? ""}|${tab.key}`;
  function readOctaves() {
    try { return JSON.parse(localStorage.getItem(KEYS_OCTAVES_KEY)) || {}; } catch { return {}; }
  }

  function moveOctave(step) {
    if (!tab || !window.MidiKeys.transpose(step)) return;
    const all = readOctaves();
    all[octaveId()] = (all[octaveId()] || 0) + step;
    try { localStorage.setItem(KEYS_OCTAVES_KEY, JSON.stringify(all)); } catch {}
    showOctave();
  }

  function showOctave() {
    const [lo, hi] = window.MidiKeys.range();
    document.querySelectorAll(".ln-oct-text").forEach(el => { el.textContent = `${api().noteName(lo)} a ${api().noteName(hi)}`; });
  }

  /* Los avisos del teclado se leen en la pantalla de inicio o, ya tocando, encima de la pista */
  function keysNotice(text, kind = "off") {
    setStartMessage(text);
    if ($("lnStart").hidden) showFeedback(text, kind, KEYS_NOTICE_MS);
  }

  function calibrateKeys() {
    keysNotice("Toca la primera tecla de la izquierda de tu teclado (el Do más grave).");
    window.MidiKeys.calibrate((transposed) => {
      keysNotice(transposed
        ? "Listo: tu teclado estaba transpuesto y quedó corregido. Si no tocaste la primera tecla, pulsa Ajustar mi teclado otra vez."
        : "Listo: las teclas de la pantalla ya son las de tu teclado.", "good");
      showOctave();
    });
  }

  /* Cuánto pasa entre la tecla y el sonido, según lo que informa la salida de audio */
  function showDelay() {
    if (!keysOn()) return;
    const ms = Math.round(outputLatency(api().audioContext()) * 1000 + SYNTH_DELAY_MS);
    $("lnKeysDelay").textContent = ms <= DELAY_OK_MS ? `${ms} ms: bien` : `${ms} ms: se nota. Baja el búfer de tu interfaz o prueba otra salida`;
  }

  const instrumentKind = () => tab?.openStrings[0] < 36 && tab.openStrings.length <= 5 ? "bass" : tab?.openStrings.length ? "guitar" : "other";

  /* «Automático» sigue al instrumento que se practica */
  /* El sonido también se recuerda por canción: una lleva bajo de sintetizador y otra bajo eléctrico */
  function applyKeysSound() {
    const all = Object.values(window.Sampler.SOUNDS).flat();
    const id = tab && readKeysSounds()[octaveId()] || "auto";
    const sound = all.find(s => s.id === id) || all.find(s => s.id === KEYS_AUTO[instrumentKind()]);
    KEYS_SOUND_LISTS.forEach(list => {
      $(list).value = id;
      if (!$(list).value) $(list).value = "auto";
    });
    $("lnKeysSoundHint").textContent = sound.live?.hint || "";
    window.MidiKeys.setSound(sound);
  }

  function readKeysSounds() {
    try { return JSON.parse(localStorage.getItem(KEYS_SOUND_KEY)) || {}; } catch { return {}; }
  }

  function chooseKeysSound(id) {
    if (!tab) return;
    const all = readKeysSounds();
    all[octaveId()] = id;
    try { localStorage.setItem(KEYS_SOUND_KEY, JSON.stringify(all)); } catch {}
    applyKeysSound();
  }

  function setKeysVolume(percent) {
    document.querySelectorAll(".ln-keys-vol").forEach(slider => { slider.value = percent; });
    document.querySelectorAll(".ln-keys-vol-text").forEach(el => { el.textContent = `${percent} %`; });
    applyKeysVolume();
    try { localStorage.setItem(KEYS_VOLUME_KEY, percent); } catch {}
  }

  function applyKeysVolume() {
    window.MidiKeys.setVolume(Number($("lnKeysVol").value));
  }

  function fillKeysSounds() {
    const kinds = { bass: "Bajo", guitar: "Guitarra", other: "Otros" };
    KEYS_SOUND_LISTS.forEach(id => {
      $(id).replaceChildren(new Option("Automático: el del instrumento que practicas", "auto"), ...Object.entries(kinds).map(([kind, label]) => {
        const group = document.createElement("optgroup");
        group.label = label;
        group.append(...window.Sampler.SOUNDS[kind].map(s => new Option(s.label, s.id)));
        return group;
      }));
      $(id).addEventListener("change", () => chooseKeysSound($(id).value));
    });
  }

  /* Lo que solo sirve con teclado o solo con cuerdas */
  function showInputKind() {
    const keys = $("lnMicStart").value === KEYS;
    $("lnKeysStart").hidden = !keys;
    $("lnMicHint").hidden = keys;
    $("lnTuneRow").hidden = keys;
    $("lnTuning").hidden = keys;
    document.querySelectorAll("#lnControls .ln-keys").forEach(el => { el.hidden = $("lnMic").value !== KEYS; });
  }

  /* Cambiar la entrada en la pantalla de inicio: el teclado se abre ya, para probar que suena */
  async function chooseStartInput() {
    const keys = $("lnMicStart").value === KEYS;
    writeFlag(KEYS_KEY, keys);
    $("lnMic").value = $("lnMicStart").value;
    showInputKind();
    setStartMessage("");
    if (!keys) { window.MidiKeys.close(); heard = null; if (viewMode === "piano") setView("game"); return; }
    try { await startKeys(); } catch (e) { setStartMessage(micError(e)); }
  }

  async function startMic(deviceId) {
    if (deviceId === KEYS) return startKeys();
    stopMic();
    const ctx = api().audioContext();
    await ctx.resume();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no da acceso al micrófono.");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    await ctx.audioWorklet.addModule("mic-tap.js");
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "mic-tap");
    const sink = ctx.createGain();
    sink.gain.value = 0;          // el navegador solo procesa lo que llega a la salida; aquí no se oye
    source.connect(node); node.connect(sink); sink.connect(ctx.destination);
    node.port.onmessage = (e) => onBlock(e.data);
    tracker = new window.PitchTracker(ctx.sampleRate);
    mic = { stream, source, node, sink };
    await fillDevices(stream.getAudioTracks()[0]?.getSettings().deviceId);
  }

  function stopMic() {
    window.MidiKeys.close();
    heard = null;
    if (!mic) return;
    mic.stream.getTracks().forEach(t => t.stop());
    mic.node.port.onmessage = null;
    mic.source.disconnect(); mic.node.disconnect(); mic.sink.disconnect();
    mic = null;
    tracker = null;
    heard = null;
  }

  async function fillDevices(selected) {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput");
    if (window.MidiKeys.supported()) devices.push({ deviceId: KEYS, label: "Teclado MIDI" });
    if (selected == null && readFlag(KEYS_KEY, false)) selected = KEYS;
    ["lnMicStart", "lnMic"].forEach(id => {
      const box = $(id);
      box.replaceChildren(...devices.map(d => new Option(window.AudioInput.cleanLabel(d.label) || "Micrófono", d.deviceId)));
      if (devices.some(d => d.deviceId === selected)) box.value = selected;
    });
    showInputKind();
  }

  async function changeMic(deviceId) {
    const keys = deviceId === KEYS;
    writeFlag(KEYS_KEY, keys);
    $("lnMicStart").value = deviceId;
    showInputKind();
    try {
      await startMic(deviceId);
      if (!keys) setStartMessage(window.AudioInput.monoNotice(mic.stream));
    } catch (e) {
      setStartMessage(micError(e));
    }
    // Las cuerdas y las teclas se califican distinto: con la otra entrada se empieza a contar desde aquí
    if (judge && keys !== !!judge.press) {
      stopWaiting();
      judge = createJudge();
      judge.reset(api().position());
      applyTolerance();
    }
  }

  function createJudge() {
    const created = new (keysOn() ? window.KeyJudge : window.NoteJudge)(gems, onResult);
    created.onWrong = onWrongWhileWaiting;
    return created;
  }

  function micError(e) {
    if ($("lnMicStart").value === KEYS) {
      return e.name === "NotAllowedError" || e.name === "SecurityError"
        ? "El navegador no tiene permiso para usar el teclado MIDI. Dáselo en el candado de la barra de direcciones › Dispositivos MIDI, y vuelve a elegirlo."
        : `No pude abrir el teclado MIDI: ${e.message}`;
    }
    if (e.name === "NotAllowedError") {
      if (document.documentElement.classList.contains("offline-app")) return "Sin permiso para el micrófono. Dáselo en Ajustes del celular › Apps › MidiToDlc Práctica › Permisos › Micrófono. Mientras tanto puedes practicar sin micrófono.";
      if (TOUCH.matches) return "Sin permiso para el micrófono. Toca el candado junto a la dirección › Permisos › Micrófono, y vuelve a intentar. Mientras tanto puedes practicar sin micrófono.";
      return "El navegador no tiene permiso para usar el micrófono. Puedes dárselo en el candado de la barra de direcciones.";
    }
    if (e.name === "NotFoundError") return "No encontré ningún micrófono conectado. Conecta la interfaz o el micrófono, o practica sin micrófono.";
    return `No pude abrir el micrófono: ${e.message}`;
  }

  function setStartMessage(text) {
    $("lnStartMsg").textContent = text;
    // En el celular el aviso podría quedar debajo de «Empezar»: se lleva a la vista
    if (text && TOUCH.matches) $("lnStartMsg").scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /* ---------- Sesión ---------- */
  /* Sin duración, se queda hasta el siguiente mensaje */
  function showFeedback(text, kind, ms = 700) {
    const box = $("lnFeedback");
    box.textContent = text;
    box.className = "ln-feedback show " + kind;
    clearTimeout(feedbackTimer);
    if (ms) feedbackTimer = setTimeout(hideFeedback, ms);
  }

  function hideFeedback() {
    clearTimeout(feedbackTimer);
    $("lnFeedback").className = "ln-feedback";
  }

  function onResult(gem) {
    if (gem.state === "hit" && gem.waited) {
      gem.notes.forEach(n => flashes.push({ string: n.string, power: 1 }));
      showFeedback(gem.retried ? "¡Ahora sí!" : "¡Bien!", "good");
    } else if (gem.state === "hit") {
      const off = Math.round(gem.errorMs);
      gem.notes.forEach(n => flashes.push({ string: n.string, power: 1 }));
      if (Math.abs(off) <= window.NoteJudge.PERFECT_MS) showFeedback("¡Perfecto!", "good");
      else if (Math.abs(off) <= window.NoteJudge.GOOD_MS) showFeedback(`Bien · ${off > 0 ? "+" : ""}${off} ms`, "good");
      else showFeedback(off < 0 ? `Temprano · ${-off} ms` : `Tarde · ${off} ms`, "off");
    } else if (gem.reason === "timing") {
      const off = Math.round(gem.offMs);
      showFeedback(`A destiempo · ${Math.abs(off)} ms ${off < 0 ? "temprano" : "tarde"}`, "off");
    } else if (gem.partial) {
      showFeedback("Acorde incompleto", "bad");
    } else if (gem.wrong != null) {
      showFeedback(`Nota equivocada · sonó ${api().noteName(gem.wrong)} = ${api().latinName(gem.wrong)}`, "bad");
    } else if (gem.notes.length > 1) {
      showFeedback("No sonó el acorde", "bad");
    } else {
      showFeedback(keysOn() ? `No sonó · ${api().latinName(gem.pitches[0])}` : `No sonó · cuerda ${tab.openStrings.length - gem.notes[0].string}`, "bad");
    }
    if (gem.state === "hit" && !gem.waited && window.NoteJudge.MILESTONES.includes(judge.stats.streak)) {
      showFeedback(`¡Racha de ${judge.stats.streak}! ×${window.NoteJudge.multiplier(judge.stats.streak)}`, "mile", MILESTONE_MS);
    }
    adaptSection(gem);
  }

  /* Adaptable: al terminar una sección completa, la próxima vez trae más notas o menos */
  function adaptSection(gem) {
    if (levelChoice !== "auto" || gem.waited) return;
    const list = gems.filter(g => g.section === gem.section);
    if (!list.every(g => g.state === "hit" || g.state === "miss")) return;
    const score = segmentScore(list);
    const level = sectionLevels[gem.section];
    const next = score >= LEVEL_UP_SCORE ? Math.min(LEVELS, level + 1) : score < LEVEL_DOWN_SCORE ? Math.max(1, level - 1) : level;
    if (next === level) return;
    sectionLevels[gem.section] = next;
    adaptive[tab.key] = sectionLevels;
    updateMastery();
    window.Library.touch();
    if (next > level) showFeedback("¡Esta parte tendrá más notas!", "mile", MILESTONE_MS);
  }

  function firstPosition() {
    const first = allGems[0]?.t ?? 0;
    return Math.max(first - LEAD_IN_S, 0);
  }

  function restart(pos = firstPosition()) {
    stopWaiting();
    finished = false;
    rebuildVisible();
    if (loop) {
      loop.pass = 1;
      loop.last = null;
      goToLoopStart();
      updateLoopUi();
      return;
    }
    wholeRun = true;
    runSpeed = Math.round(api().rate() * 100);
    judge?.reset(pos);
    api().seek(pos);
  }

  function seekTo(pos) {
    pos = Math.max(0, Math.min(pos, lastEnd));
    if (mission && loop) pos = Math.max(loopStart(), Math.min(pos, loop.to));   // la misión no suelta su tramo
    stopWaiting();
    finished = false;
    wholeRun = false;
    if (loop && (pos < loopStart() || pos > loop.to)) clearLoop();
    if (loop) judge?.reset(Math.max(pos, loop.from), loop.to);
    else judge?.reset(pos);
    api().seek(pos);
  }

  /* ---------- Modo espérame ---------- */
  function startWait(gem) {
    waiting = gem;
    api().pause();
    api().seek(gem.t);
    judge.beginWait(gem);
    showFeedback(`Te espero: ${namesOf(gem.pitches)}`, "off", 0);
  }

  function stopWaiting() {
    if (!waiting) return;
    waiting = null;
    hideFeedback();
  }

  function onWrongWhileWaiting(gem) {
    if (gem.partial) showFeedback("Acorde incompleto: inténtalo de nuevo", "bad", 0);
    else showFeedback(`Sonó ${api().noteName(gem.wrong)} = ${api().latinName(gem.wrong)}: inténtalo de nuevo`, "bad", 0);
  }

  /* ---------- Repetir un tramo ---------- */
  const downbeats = () => api().beats().filter(b => b[1]).map(b => b[0] / 1000 + api().offsetS());

  /* A compases completos, si la canción los tiene */
  function snapRange(a, b) {
    const bars = downbeats();
    const from = bars.filter(t => t <= a).pop() ?? a;
    const to = bars.find(t => t >= b) ?? Math.min(b, lastEnd);
    return { from, to };
  }

  const loopStart = () => Math.max(0, loop.from - LOOP_LEAD_S * api().rate());

  function goToLoopStart() {
    rebuildVisible();
    judge?.reset(loop.from, loop.to);
    api().seek(loopStart());
  }

  function setLoop(a, b) {
    const { from, to } = snapRange(a, b);
    if (!gems.some(g => g.t >= from && g.t < to)) {
      showFeedback("Ese tramo no tiene notas", "off");
      return false;
    }
    stopWaiting();
    finished = false;
    wholeRun = false;
    $("lnResult").hidden = true;
    loop = { from, to, pass: 1, last: null };
    goToLoopStart();
    updateLoopUi();
    return true;
  }

  function clearLoop() {
    loop = null;
    updateLoopUi();
  }

  function toggleLoop() {
    if (mission) return;
    if (loop) {
      const pos = api().position();
      clearLoop();
      judge?.reset(pos);
      return;
    }
    const pos = Math.max(api().position(), gems[0]?.t ?? 0);
    const bars = downbeats();
    const first = bars.findIndex(t => t > pos);
    const end = first < 0 ? lastEnd : bars[first + LOOP_BARS - 1] ?? lastEnd;
    setLoop(pos, end);
  }

  function endPass() {
    const score = judge ? scoreOf(judge.stats) : null;
    if (mission) { missionPass(score); return; }
    if (score != null && !judge.stats.misses && !judge.stats.retries) { leaveLoop(); return; }
    if (score != null) {
      loop.last = score;
      const speed = Math.round(api().rate() * 100);
      if (score < PASS_SCORE) showFeedback(`${score}%: otra vuelta`, "off", PASS_MESSAGE_MS);
      else if (speed < MAX_SPEED && $("lnAuto").checked) {
        const next = Math.min(MAX_SPEED, speed + SPEED_STEP);
        api().setRate(next);
        $("lnRate").value = String(next);
        showFeedback(`${score}%: sube a ${next}%`, "good", PASS_MESSAGE_MS);
      } else showFeedback(`${score}%: ¡tramo dominado!`, "good", PASS_MESSAGE_MS);
    }
    loop.pass++;
    goToLoopStart();
    updateLoopUi();
  }

  /* Tramo perfecto: la canción sigue sonando desde donde va */
  function leaveLoop() {
    const pos = api().position();
    clearLoop();
    showFeedback("100%: ¡sigue la canción!", "good", PASS_MESSAGE_MS);
    if (gems.some(g => g.t >= pos)) judge.reset(pos);   // sin más notas, el resultado es el del tramo
  }

  function updateLoopUi() {
    $("lnLoop").setAttribute("aria-pressed", String(!!loop));
    $("lnLoopInfo").hidden = !loop;
    if (!loop) return;
    $("lnLoopRange").textContent = `${formatTime(loop.from)} – ${formatTime(loop.to)}`;
    $("lnLoopPass").textContent = `Vuelta ${loop.pass}` + (loop.last == null ? "" : ` · última ${loop.last}%`);
  }

  /* ---------- Misión de "Estudiar tema" ---------- */
  function setRatePercent(percent) {
    api().setRate(percent);
    $("lnRate").value = String(percent);
  }

  function applyMission() {
    if (mission.speed) setRatePercent(mission.speed);
    if (mission.noHighway) {
      if (stripBeforeMission == null) stripBeforeMission = stripOn();
      $("lnTabCanvas").hidden = true;
      $("lnSeq").hidden = true;
      $("lnTabStripOn").disabled = true;
      $("lnSeqOn").disabled = true;
    }
    if (mission.noSong && songGainBefore == null) {
      const out = api().songOutput();
      songGainBefore = out.gain.value;
      out.gain.value = 0;
    }
    pulseBeat = -1;
    setLoop(mission.from, mission.to);
  }

  function leaveMission() {
    if (songGainBefore != null) api().songOutput().gain.value = songGainBefore;
    if (stripBeforeMission != null) $("lnTabCanvas").hidden = !stripBeforeMission;
    songGainBefore = null;
    stripBeforeMission = null;
    $("lnTabStripOn").disabled = false;
    $("lnSeqOn").disabled = false;
    $("lnMission").hidden = true;
    $("lnStudyBack").hidden = true;
    $("lnChange").hidden = false;
    mission = null;
  }

  /* El metrónomo de la misión: un clic en cada tiempo, más agudo en el primero del compás */
  function clickPulse(pos, ctx) {
    const beats = api().beats();
    const off = api().offsetS();
    const at = (i) => beats[i][0] / 1000 + off;
    if (!api().isPlaying() || !beats.length) { pulseBeat = -1; return; }
    if (pulseBeat < 0 || at(pulseBeat) > pos) {
      // Al empezar o al volver al inicio del tramo solo se ubica, sin sonar
      const next = beats.findIndex((_, i) => at(i) > pos);
      pulseBeat = next < 0 ? beats.length - 1 : next - 1;
      if (pulseBeat < 0) pulseBeat = 0;
      return;
    }
    let i = pulseBeat;
    while (i + 1 < beats.length && at(i + 1) <= pos) i++;
    if (i === pulseBeat) return;
    pulseBeat = i;
    countClick(ctx, !!beats[i][1]);
  }

  function missionPass(score) {
    const speed = Math.round(api().rate() * 100);
    const notes = gems.filter(g => g.t >= loop.from && g.t < loop.to)
      .map(g => ({ t: g.t, judged: g.state === "hit" || g.state === "miss", ok: g.state === "hit" && !g.retried }));
    const verdict = score == null
      ? { text: "Con el micrófono apagado la pasada no se califica", kind: "off" }
      : mission.onPass({ score, speed, notes, from: loop.from, to: loop.to, waited: judge.stats.waited > 0 }) || {};
    loop.last = score;
    if (verdict.speed) setRatePercent(verdict.speed);
    if (verdict.done) { endMission(verdict); return; }
    showFeedback(verdict.text || `${score}%`, verdict.kind || "good", PASS_MESSAGE_MS);
    loop.pass++;
    goToLoopStart();
    updateLoopUi();
  }

  function endMission(verdict) {
    api().pause();
    hideFeedback();
    finished = true;
    $("lnResult").hidden = false;
    $("lnWeak").hidden = true;
    $("lnAdjust").hidden = true;
    $("lnStars").textContent = verdict.stars || "";
    $("lnSummary").textContent = verdict.title || "¡Misión cumplida!";
    $("lnDetails").textContent = verdict.text || "";
    $("lnRunNote").textContent = verdict.note || "";
    $("lnTip").textContent = "";
    $("lnStudyBack").focus();
  }

  /* El pedazo con más errores, para sugerir repetirlo */
  function weakestStretch() {
    let worst = null;
    for (let i = 0; i + WEAK_SEGMENTS <= progress.length; i++) {
      const part = progress.slice(i, i + WEAK_SEGMENTS);
      const list = part.flatMap(seg => seg.gems).filter(n => n.state === "hit" || n.state === "miss");
      if (list.length < WEAK_MIN_NOTES) continue;
      const score = segmentScore(list);
      if (score < MAP_GOOD && (!worst || score < worst.score)) worst = { from: part[0].from, to: part[WEAK_SEGMENTS - 1].to, score };
    }
    return worst;
  }

  function offerWeakStretch() {
    const weak = weakestStretch();
    showTip(weak);
    $("lnWeak").hidden = !weak;
    if (!weak) return;
    $("lnWeak").dataset.from = weak.from;
    $("lnWeak").dataset.to = weak.to;
    $("lnWeak").textContent = `Repetir lo más difícil: ${formatTime(weak.from)} – ${formatTime(weak.to)} (${Math.round(weak.score * 100)}%)`;
  }

  function selectTab(source) {
    tab = source;
    lastTabKey = source.key;
    [...$("lnArrs").children].forEach(b => b.setAttribute("aria-pressed", String(b.dataset.key === source.key)));
    const names = source.openStrings.map(p => `${api().noteName(p)} = ${api().latinName(p)}`).join(" · ");
    $("lnTuning").textContent = `Afina así, de la cuerda grave a la aguda: ${names}.`;
    prepareTab();
    fitKeys();
    applyKeysSound();
    renderRecords();
    renderTheory();
  }

  /* ---------- Teoría en esta canción ---------- */
  const LISTEN_BARS = 2;
  let theory = null;           // { notes, barStart, analysis }: la línea del instrumento elegido y lo que usa
  let listenUntil = null;      // fin del pedazo que suena desde una tarjeta de teoría

  function analyzeTab() {
    const off = api().offsetS();
    const beats = api().beats().map(b => ({ t: b[0] / 1000 + off, bar: Boolean(b[1]) }));
    const bars = beats.filter(b => b.bar).map(b => b.t);
    const barOf = (t) => {
      if (bars.length < 2) return Math.floor(t / FALLBACK_BAR_S);
      let lo = 0, hi = bars.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bars[mid] <= t + 0.02) lo = mid; else hi = mid - 1; }
      return lo;
    };
    const notes = tab.notes
      .map(([ms, dur, string, fret, pitch]) => ({ t: ms / 1000 + off, dur: dur / 1000, string, fret, pitch }))
      .sort((a, b) => a.t - b.t);
    notes.forEach(n => { n.bar = barOf(n.t); });
    const barCount = notes.length ? notes[notes.length - 1].bar + 1 : 0;
    const barStart = (i) => (bars.length < 2 ? i * FALLBACK_BAR_S : bars[i] ?? bars[bars.length - 1]);
    return { notes, barStart, analysis: window.Theory ? window.Theory.analyze({ notes, barCount, beats }) : null };
  }

  function listenFrom(bar) {
    const from = theory.barStart(bar);
    listenUntil = theory.barStart(bar + LISTEN_BARS);
    if (!(listenUntil > from)) listenUntil = from + LISTEN_BARS * FALLBACK_BAR_S;
    api().seek(from);
    api().play();
    const watch = () => {
      if (listenUntil == null) return;
      if (!api().isPlaying()) { listenUntil = null; return; }
      if (api().position() >= listenUntil) { listenUntil = null; api().pause(); return; }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  }

  function renderTheory() {
    theory = analyzeTab();
    const cards = window.Theory ? window.Theory.concepts(theory.analysis) : [];
    $("lnTheory").hidden = !cards.length;
    $("lnTheoryList").replaceChildren(...cards.map(c => {
      const card = document.createElement("div");
      card.className = "ln-theory-card";
      const level = document.createElement("small");
      level.textContent = `Nivel ${c.level} · ${c.levelName}`;
      const title = document.createElement("b");
      title.textContent = c.title;
      const text = document.createElement("p");
      text.textContent = c.text;
      card.append(level, title, text);
      if (c.bar != null) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn mini";
        b.textContent = `Escuchar el compás ${c.bar + 1}`;
        b.addEventListener("click", () => listenFrom(c.bar));
        card.append(b);
      }
      return card;
    }));
  }

  /* El consejo para la parte donde más fallaste, según lo que tiene esa parte */
  function showTip(weak) {
    const notes = weak && theory ? theory.notes.filter(n => n.t >= weak.from && n.t < weak.to) : [];
    $("lnTip").textContent = notes.length && window.Theory ? `Consejo: ${window.Theory.tip(theory.analysis, notes)}` : "";
  }

  const levelName = (choice) => choice === "auto" ? "Adaptable" : choice === ALL_NOTES ? "Todas las notas" : `Nivel ${choice}`;
  const starText = (n) => "★".repeat(n) + "☆".repeat(5 - n);

  /* Todas las notas al 100% de velocidad es lo único que da 5 estrellas */
  function starsFor(pct, share, speed) {
    if (!pct) return 0;
    const earned = 1 + STAR_SCORES.filter(s => pct >= s).length;
    const cap = (share >= 1 ? 5 : share >= MANY_NOTES_SHARE ? 4 : 3) - (speed < MAX_SPEED ? 1 : 0);
    return Math.min(earned, cap);
  }

  /* La última partida de cada instrumento, aunque haya sido con espera o saltando partes */
  function saveLast(entry) {
    lastRuns[tab.key] = { ...entry, date: new Date().toISOString(), speed: runSpeed, level: levelChoice };
    window.Library.touch();
  }

  function saveRun(entry) {
    const key = `${entry.speed}|${entry.level}`;
    const mine = records[tab.key] = records[tab.key] || {};
    const previous = mine[key];
    const isRecord = !previous || entry.points > previous.points;
    if (isRecord) mine[key] = { pct: entry.pct, points: entry.points, stars: entry.stars, date: entry.date };
    const past = history[tab.key] = history[tab.key] || [];
    past.push(entry);
    if (past.length > HISTORY_MAX) past.shift();
    if (entry.pct > (best[tab.key] || 0)) best[tab.key] = entry.pct;
    window.Library.touch();
    renderRecords();
    return { isRecord, previous };
  }

  function renderRecords() {
    const line = (text, cls = "hint") => {
      const p = document.createElement("p");
      p.className = cls;
      p.textContent = text;
      return p;
    };
    const mine = Object.entries(records[tab.key] || {}).map(([key, r]) => {
      const [speed, level] = key.split("|");
      return { ...r, speed, level };
    }).sort((a, b) => b.stars - a.stars || b.points - a.points).slice(0, RECORDS_SHOWN);
    const past = history[tab.key] || [];
    const rows = [];
    if (mine.length) {
      rows.push(line("Tus récords", "ln-rec-title"));
      mine.forEach(r => rows.push(line(`${starText(r.stars)}  ${r.points.toLocaleString("es")} puntos · ${r.pct}% · velocidad ${r.speed}% · ${levelName(r.level)}`, "ln-rec")));
    } else if (best[tab.key]) {
      rows.push(line(`Tu mejor resultado: ${best[tab.key]}%.`));
    }
    if (past.length) {
      rows.push(line(past.length > 1 ? `Tu historial: de ${past[0].pct}% a ${past[past.length - 1].pct}% en ${past.length} intentos` : "Tu historial", "ln-rec-title"));
      past.slice(-HISTORY_SHOWN).reverse().forEach(h => {
        rows.push(line(`${new Date(h.date).toLocaleDateString("es", { day: "numeric", month: "short" })} · ${starText(h.stars)} ${h.pct}% · velocidad ${h.speed}% · ${levelName(h.level)}`, "ln-rec"));
      });
    }
    if (!rows.length) rows.push(line("Aún no has tocado este instrumento de principio a fin."));
    $("lnRecords").replaceChildren(...rows);
  }

  /* Dificultad con botones (celular): los mismos valores de la lista #lnLevel, con nombres cortos */
  const LEVEL_BUTTONS = [["1", "Fácil"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "Todas"], ["auto", "Adaptable"]];
  function buildLevelButtons() {
    $("lnLevelSeg").replaceChildren(...LEVEL_BUTTONS.map(([value, label]) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn mini"; b.textContent = label; b.dataset.value = value;
      b.addEventListener("click", () => {
        $("lnLevel").value = value;
        $("lnLevel").dispatchEvent(new Event("change"));
      });
      return b;
    }));
  }
  function syncLevelButtons() {
    [...$("lnLevelSeg").children].forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === $("lnLevel").value)));
  }

  function fillArrangements() {
    const tabs = api().tabs();
    $("lnArrs").replaceChildren(...tabs.map(t => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn mini"; b.textContent = `${t.name} · ${t.notes.length} notas`; b.dataset.key = t.key;
      b.addEventListener("click", () => selectTab(t));
      return b;
    }));
    const wanted = tabs.find(t => t.key === lastTabKey) || tabs.find(t => t.key === "lead") || tabs[0];
    if (wanted) selectTab(wanted);
  }

  /* ---------- Notas en orden ---------- */
  // Cuerda 1 es la más aguda, como se dice al enseñar
  const stringNumber = (string) => tab.openStrings.length - string;
  const gemSignature = (gem) => gem.notes.map(n => `${n.string}:${n.fret}`).sort().join(",");

  function buildSequence() {
    sequence = [];
    gems.forEach(gem => {
      const last = sequence[sequence.length - 1];
      if (last && last.signature === gemSignature(gem) && gem.t - last.end < REPEAT_GAP_S) {
        last.count++;
        last.end = gem.t + gem.dur;
        return;
      }
      sequence.push({ t: gem.t, end: gem.t + gem.dur, count: 1, signature: gemSignature(gem), gem });
    });
    seqIndex = -1;
    if (!$("lnSeq").hidden) renderSequence();
  }

  function sequenceItem(item, i) {
    const li = document.createElement("li");
    const gem = item.gem;
    const notes = [...gem.notes].sort((a, b) => b.string - a.string);
    const names = gem.pitches.map(p => `${api().noteName(p)} (${api().latinName(p)})`).join(" + ");
    const where = notes.map(n => `cuerda ${stringNumber(n.string)} · traste ${n.fret}`).join(" / ");
    const time = document.createElement("span");
    time.className = "ln-seq-time"; time.textContent = formatTime(item.t);
    const name = document.createElement("b");
    name.textContent = names;
    const count = document.createElement("span");
    count.className = "ln-seq-count"; count.textContent = item.count > 1 ? `×${item.count}` : "";
    const place = document.createElement("small");
    place.textContent = where;
    place.style.color = notes.length === 1 ? STRING_COLORS[notes[0].string] : "";
    li.append(time, name, count, place);
    li.dataset.index = i;
    li.title = "Ir a esta nota";
    return li;
  }

  function renderSequence() {
    $("lnSeqList").replaceChildren(...sequence.map(sequenceItem));
    $("lnSeqCount").textContent = `${gems.length} notas`;
    seqIndex = -1;
  }

  function updateSequence(pos) {
    let i = seqIndex >= 0 && sequence[seqIndex]?.t <= pos + 0.05 ? seqIndex : 0;
    while (i + 1 < sequence.length && sequence[i + 1].t <= pos + 0.05) i++;
    if (!sequence.length || sequence[0].t > pos + 0.05) i = -1;
    if (i === seqIndex) return;
    $("lnSeqList").children[seqIndex]?.classList.remove("current");
    seqIndex = i;
    const li = $("lnSeqList").children[i];
    if (!li) return;
    li.classList.add("current");
    // A mano: scrollIntoView también movería la pantalla del juego
    const list = $("lnSeqList");
    list.scrollTo({ top: li.offsetTop - list.offsetTop - list.clientHeight / 2, behavior: "smooth" });
  }

  function showSequence(on) {
    $("lnSeq").hidden = !on;
    $("lnSeqOn").setAttribute("aria-pressed", String(on));
    writeFlag(SEQ_KEY, on);
    if (on && tab) renderSequence();
  }

  /* ---------- Letra ---------- */
  function buildLines(syllables) {
    const lines = [];
    let line = null;
    syllables.forEach(s => {
      if (!line) { line = { syllables: [] }; lines.push(line); }
      if (s.w) line.syllables.push(s);
      if (s.e) line = null;
    });
    return lines.filter(l => l.syllables.length).map(l => ({
      ...l, start: l.syllables[0].t, end: Math.max(...l.syllables.map(s => s.t + s.d)),
    }));
  }

  async function loadLyrics() {
    const id = window.Library.currentId?.();
    if (id === lyrics.songId) return;
    lyrics = { songId: id, lines: [] };
    lyricLine = -2;
    if (id) {
      try {
        const res = await fetch(`/api/songs/${id}/lyrics`);
        if (res.ok && lyrics.songId === id) lyrics.lines = buildLines(await res.json());
      } catch {}
    }
    $("lnLyricsLabel").hidden = !lyrics.lines.length;
    $("lnLyrics").hidden = true;
  }

  function lyricSpans(line) {
    return line.syllables.map((s, i) => {
      const span = document.createElement("span");
      span.textContent = s.w + (s.j || i === line.syllables.length - 1 ? "" : " ");
      return span;
    });
  }

  function updateLyrics(pos) {
    const on = lyrics.lines.length > 0 && $("lnLyricsOn").checked;
    const t = pos - api().offsetS();
    let index = -1;
    if (on) {
      for (let i = 0; i < lyrics.lines.length; i++) {
        if (lyrics.lines[i].start - LYRIC_LEAD_S <= t) index = i; else break;
      }
      const line = lyrics.lines[index];
      const next = lyrics.lines[index + 1];
      // Entre estrofas, si falta mucho para la siguiente, no se deja la anterior en pantalla
      if (line && t > line.end + LYRIC_HOLD_S && !(next && next.start - LYRIC_LEAD_S * 2 <= t)) index = -1;
    }
    $("lnLyrics").hidden = index < 0;
    $("learn").classList.toggle("with-lyrics", index >= 0);
    if (index < 0) { lyricLine = -1; return; }
    if (index !== lyricLine) {
      lyricLine = index;
      lyricSung = -1;
      $("lnLyricNow").replaceChildren(...lyricSpans(lyrics.lines[index]));
      const next = lyrics.lines[index + 1];
      $("lnLyricNext").replaceChildren(...(next ? lyricSpans(next) : []));
    }
    const syllables = lyrics.lines[index].syllables;
    let sung = -1;
    while (sung + 1 < syllables.length && syllables[sung + 1].t <= t) sung++;
    if (sung === lyricSung) return;
    lyricSung = sung;
    [...$("lnLyricNow").children].forEach((span, i) => span.classList.toggle("sung", i <= sung));
  }

  /* ---------- Vista: juego, o la cámara con el juego o la tablatura encima ---------- */
  async function chooseView(mode) {
    if (keysOn() && (mode === "game" || mode === "piano")) { try { localStorage.setItem(KEYS_VIEW_KEY, mode); } catch {} }
    if (mode.startsWith("cam") && !window.Recorder.isOn()) {
      $("lnViewMode").disabled = true;
      await window.Recorder.turnOn();
      $("lnViewMode").disabled = false;
      if (!window.Recorder.isOn()) { setView("game"); $("lnRecBox").open = true; return; }
    }
    setView(mode);
  }

  function setView(mode) {
    if (mode === "camTab" && viewMode !== "camTab") { stripBefore = !$("lnTabCanvas").hidden; showTabStrip(true); }
    if (mode !== "camTab" && viewMode === "camTab" && stripBefore != null) { showTabStrip(stripBefore); stripBefore = null; }
    viewMode = mode;
    $("lnViewMode").value = mode;
    $("learn").classList.toggle("camera-behind", cameraBehind());
    $("learn").classList.toggle("piano-view", mode === "piano");
  }

  /* ---------- Afinador ---------- */
  function openTuner() {
    tuner = { string: -1, since: 0, cents: 0, done: new Set() };
    $("lnStart").hidden = true;
    $("lnTuner").hidden = false;
    $("lnTunerStrings").replaceChildren(...tab.openStrings.map((p, i) => {
      const chip = document.createElement("span");
      chip.className = "ln-tuner-string";
      chip.dataset.i = i;
      chip.textContent = `${api().noteName(p)} = ${api().latinName(p)}`;
      return chip;
    }));
    $("lnTunerGo").focus();
  }

  /* La cuerda que suena es la al aire más cercana; se marca lista al sostenerla afinada */
  function updateTuner(now) {
    const bar = $("lnTunerBar");
    const chips = [...$("lnTunerStrings").children];
    if (heard == null) {
      bar.dataset.state = "idle";
      $("lnTunerNote").textContent = "—";
      $("lnTunerText").textContent = !mic ? "Micrófono apagado"
        : window.AudioInput.isMono(mic.stream) ? "Toca una cuerda al aire. ¿No reacciona? Tu entrada llega en mono: si usas la entrada 2 de la tarjeta, ponla en 2 canales en Windows (mmsys.cpl)."
        : "Toca una cuerda al aire";
      chips.forEach(c => c.classList.remove("current"));
      tuner.string = -1;
      return;
    }
    const p = Math.round(heard);
    $("lnTunerNote").textContent = `${api().noteName(p)} = ${api().latinName(p)}`;
    let string = -1, diff = Infinity;
    tab.openStrings.forEach((open, i) => {
      if (Math.abs(heard - open) < Math.abs(diff)) { diff = heard - open; string = i; }
    });
    if (Math.abs(diff) > TUNER_NEAR) {
      bar.dataset.state = "idle";
      $("lnTunerText").textContent = "No se parece a ninguna cuerda al aire";
      chips.forEach(c => c.classList.remove("current"));
      tuner.string = -1;
      return;
    }
    const raw = diff * 100;
    tuner.cents = string === tuner.string ? tuner.cents + (raw - tuner.cents) * TUNE_SMOOTH : raw;
    if (string !== tuner.string) tuner.since = now;
    tuner.string = string;
    const cents = Math.round(tuner.cents);
    const ok = Math.abs(cents) <= TUNER_OK_CENTS;
    if (!ok) tuner.since = now;
    else if (now - tuner.since >= TUNER_HOLD_MS) tuner.done.add(string);
    bar.style.setProperty("--cents", String(Math.max(-TUNER_RANGE, Math.min(TUNER_RANGE, cents))));
    bar.dataset.state = ok ? "ok" : "off";
    $("lnTunerText").textContent = ok ? "Afinada" : cents > 0 ? `Alta +${cents}: afloja la cuerda` : `Baja ${cents}: aprieta la cuerda`;
    chips.forEach((c, i) => {
      c.classList.toggle("current", i === string);
      c.classList.toggle("done", tuner.done.has(i));
    });
  }

  async function begin(withMic) {
    if (!tab) return;
    setStartMessage("");
    if (withMic) {
      try {
        const keys = $("lnMicStart").value === KEYS;
        if (!keys || !keysOn()) await startMic($("lnMicStart").value);
        if (!keys) setStartMessage(window.AudioInput.monoNotice(mic.stream));
      } catch (e) {
        setStartMessage(micError(e));
        return;
      }
    } else {
      stopMic();
    }
    if (withMic && !keysOn() && $("lnTuneFirst").checked) { openTuner(); return; }
    await launch(withMic);
  }

  async function launch(withMic) {
    $("lnTuner").hidden = true;
    judge = null;
    prepareTab();
    window.MidiKeys.calibrate(null);
    judge = withMic ? createJudge() : null;
    loop = null;
    waiting = null;
    updateLoopUi();
    $("lnWait").disabled = !withMic;
    applyTolerance();
    finished = false;
    const anchor = anchors[0];
    if (anchor) cam = { center: (anchor.left + anchor.right) / 2, frets: Math.max(MIN_VISIBLE_FRETS, anchor.right - anchor.left + 3) };
    $("lnStart").hidden = true;
    $("lnResult").hidden = true;
    $("lnTitle").textContent = `${$("title").value || "Canción"} · ${tab.name}`;
    if (open && navigator.mediaSession && "MediaMetadata" in window) navigator.mediaSession.metadata = new MediaMetadata({ title: $("lnTitle").textContent, artist: "MidiToDlc · Aprende la canción" });
    if (tab.track || api().trackOf(tab)) api().setTrackMuted(tab.trackId, $("lnMute").checked);
    restart();
    if (mission) applyMission();
    await api().play();
    // Se entró por «Grabar video» (hoja de la canción del celular): ya en la pista, se abre el asistente de grabar
    if (recordAfterLaunch) {
      recordAfterLaunch = false;
      api().pause();
      showMore(true);
      $("lnRecBox").open = true;
    }
  }

  /* «Grabar video» desde la hoja de la canción: se prepara la práctica como siempre y al empezar se abre Grabar */
  let recordAfterLaunch = false;
  function openForRecording() {
    openLearn();
    recordAfterLaunch = open;
  }

  function finish() {
    finished = true;
    api().pause();
    const s = judge?.stats;
    $("lnResult").hidden = false;
    $("lnWeak").hidden = true;
    $("lnStars").textContent = "";
    $("lnStars").removeAttribute("aria-label");
    $("lnRunNote").textContent = "";
    $("lnTip").textContent = "";
    if (!s) {
      $("lnSummary").textContent = "Terminaste la canción. Con el micrófono encendido verás cuántas notas acertaste.";
      $("lnDetails").textContent = "";
      $("lnAdjust").hidden = true;
      return;
    }
    const total = s.hits + s.misses;
    if (!total) {
      $("lnSummary").textContent = "Sin notas";
      $("lnDetails").textContent = "Saltaste hasta el final, así que no hubo notas que calificar.";
      $("lnAdjust").hidden = true;
      return;
    }
    const pct = scoreOf(s);
    const timed = s.hits - s.waited;
    const mean = timed ? Math.round(s.totalError / timed) : 0;
    offerWeakStretch();
    if (s.hits) saveLast({ pct, points: s.points, stars: s.waited ? 0 : starsFor(pct, gems.length / (allGems.length || 1), runSpeed), waited: s.waited > 0, whole: wholeRun });
    if (s.waited) {
      // Con la canción esperándote no hay tiempo que medir, y el resultado no compite con el récord
      $("lnSummary").textContent = `${pct}% · ${s.hits - s.retries} de ${total} a la primera`;
      $("lnDetails").textContent = `Con espera no se mide el tiempo. Reintentos en ${s.retries} ${s.retries === 1 ? "nota" : "notas"} · Mejor racha ${s.bestStreak}`;
      $("lnAdjust").hidden = true;
      return;
    }
    const share = gems.length / (allGems.length || 1);
    const stars = starsFor(pct, share, runSpeed);
    $("lnStars").textContent = starText(stars);
    $("lnStars").setAttribute("aria-label", `${stars} de 5 estrellas`);
    $("lnSummary").textContent = `${s.points.toLocaleString("es")} puntos · ${pct}%`;
    $("lnDetails").textContent = `${s.hits} de ${total} notas · Perfectas ${s.perfect} · Bien ${s.good} · Tempranas ${s.early} · Tardías ${s.late} · Mejor racha ${s.bestStreak}`;
    if (!s.hits) {
      $("lnRunNote").textContent = "Ninguna nota acertada: este intento no cuenta. Si estabas tocando, revisa la entrada de audio en Ajustes.";
    } else if (wholeRun) {
      const { isRecord, previous } = saveRun({ date: new Date().toISOString(), speed: runSpeed, level: levelChoice, pct, points: s.points, stars });
      const capped = share < 1 || runSpeed < MAX_SPEED;
      $("lnRunNote").textContent = (isRecord ? "¡Nuevo récord!" : `Tu récord aquí es ${previous.points.toLocaleString("es")} puntos.`)
        + (capped ? " Las 5 estrellas son con todas las notas al 100% de velocidad." : "");
    } else {
      $("lnRunNote").textContent = "Saltaste partes de la canción: este intento no cuenta para el récord ni el historial.";
    }
    $("lnAdjust").hidden = !s.hits;
    $("lnAdjust").dataset.mean = mean;
    const onTime = Math.abs(mean) < ADJUST_MIN_MS;
    $("lnAdjust").textContent = onTime ? "Vas justo a tiempo" : `Vas ${Math.abs(mean)} ms ${mean > 0 ? "tarde" : "temprano"} en promedio: compensar`;
    $("lnAdjust").disabled = onTime;
  }

  function openLearn() {
    recordAfterLaunch = false;
    if (!api().tabs().length) return;
    const p = api();
    saved = { rate: p.rate(), source: p.source(), muted: p.mutedTracks() };
    p.pause();
    p.setSourceMode(p.hasAudio() ? "audio" : "notes");
    $("lnSource").value = p.source();
    [...$("lnSource").options].forEach(o => { o.disabled = o.value !== "notes" && !p.hasAudio(); });
    $("lnLatency").value = readLatency();
    $("lnTolerance").value = String(readTolerance());
    if (!$("lnTolerance").value) $("lnTolerance").value = String(DEFAULT_TOLERANCE_MS);
    $("lnWait").checked = readFlag(WAIT_KEY, false);
    $("lnAuto").checked = readFlag(AUTO_KEY, true);
    $("lnRate").value = String(Math.round(p.rate() * 100));
    if (!$("lnRate").value) { $("lnRate").value = "100"; p.setRate(100); }
    open = true;
    $("learn").hidden = false;
    $("lnStart").hidden = false;
    $("lnResult").hidden = true;
    $("lnTuner").hidden = true;
    $("lnTuneFirst").checked = readFlag(TUNE_FIRST_KEY, true);
    showTabStrip(readFlag(TAB_STRIP_KEY, false));
    $("lnLyricsOn").checked = readFlag(LYRICS_KEY, true);
    loadLyrics();
    $("lnLevel").value = levelChoice;
    syncLevelButtons();
    $("lnMission").hidden = !mission;
    $("lnMission").textContent = mission?.title || "";
    $("lnStudyBack").hidden = !mission;
    $("lnChange").hidden = !!mission;
    fillArrangements();
    const wanted = mission && api().tabs().find(t => t.key === mission.tabKey);
    if (wanted) selectTab(wanted);
    showSequence(readFlag(SEQ_KEY, false));
    lastFrame = performance.now();
    if (!tab) return;
    frameId = requestAnimationFrame(frame);
    bindMediaSession(true);
    keepAwake(true);
    $("lnBegin").focus();
    navigator.mediaDevices?.enumerateDevices().then(() => fillDevices()).then(async () => {
      // El teclado que se usó la última vez queda sonando desde que se abre la pantalla
      if (open && !keysOn() && $("lnMicStart").value === KEYS && await window.MidiKeys.granted()) await chooseStartInput();
    }).catch(() => {});
  }

  function close() {
    const ended = mission;
    if (mission) leaveMission();
    open = false;
    bindMediaSession(false);
    keepAwake(false);
    showMore(false);
    cancelAnimationFrame(frameId);
    const p = api();
    p.pause();
    stopMic();
    window.Recorder.shutdown();
    window.Recorder.hideDone();
    setView("game");
    judge = null;
    loop = null;
    waiting = null;
    drag = null;
    hideFeedback();
    $("lnTuner").hidden = true;
    $("learn").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    p.setRate(Math.round(saved.rate * 100));
    p.setSourceMode(saved.source);
    if (tab) p.setTrackMuted(tab.trackId, saved.muted.includes(tab.trackId));
    if (ended) ended.onExit?.();
    else $("learnOpen").focus();
  }

  function readLatency() {
    try { return Number(localStorage.getItem(LATENCY_KEY)) || 0; } catch { return 0; }
  }

  function writeLatency() {
    try { localStorage.setItem(LATENCY_KEY, String(Number($("lnLatency").value) || 0)); } catch {}
  }

  function readTolerance() {
    try { return Number(localStorage.getItem(TOLERANCE_KEY)) || DEFAULT_TOLERANCE_MS; } catch { return DEFAULT_TOLERANCE_MS; }
  }

  function applyTolerance() {
    if (judge) judge.hitWindow = Number($("lnTolerance").value) / 1000;
  }

  /* 50 es la vista de siempre; más alto, el horizonte sube y la pista se alarga hacia el fondo */
  function applyTilt() {
    const t = Number($("lnTilt").value) / 100;
    horizonAt = 0.32 - 0.24 * t;
    depth = 0.55 + 0.8 * t;
    $("lnTiltText").textContent = `${$("lnTilt").value}`;
  }

  function applyNumbers() {
    const k = Number($("lnNumbers").value) / 100;
    window.MidiToDlcNumberScale = k;
    $("lnNumbersText").textContent = `${$("lnNumbers").value} %`;
    // Notas más grandes necesitan más espacio entre cuerdas para no montarse unas sobre otras
    $("lnTabCanvas").style.height = `min(${Math.round(STRIP_HEIGHT * Math.max(1, k * 0.85))}px, 38vh)`;
  }

  function readNumber(key, fallback) {
    try { const v = Number(localStorage.getItem(key)); return localStorage.getItem(key) == null || !Number.isFinite(v) ? fallback : v; } catch { return fallback; }
  }

  function readFlag(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value == null ? fallback : value === "1";
    } catch { return fallback; }
  }

  function writeFlag(key, value) {
    try { localStorage.setItem(key, value ? "1" : "0"); } catch {}
  }

  function showTabStrip(on) {
    $("lnTabStripOn").checked = on;
    $("lnTabCanvas").hidden = !on;
    writeFlag(TAB_STRIP_KEY, on);
  }

  /* ---------- Cuenta antes de arrancar (al grabar) ---------- */
  const COUNT_IN_S = 2;
  let counting = 0;

  function countClick(ctx, first) {
    const osc = ctx.createOscillator(), gain = ctx.createGain(), now = ctx.currentTime;
    osc.frequency.value = first ? 1760 : 1320;
    gain.gain.setValueAtTime(0.25, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);   // directo a los parlantes: no entra en la canción que se graba
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /* Dos segundos para acomodarse: la canción arranca sola al final y antes no se califica nada */
  function countIn() {
    if (!open || counting || api().isPlaying() || !$("lnStart").hidden) return false;
    if (finished) { $("lnResult").hidden = true; restart(); }
    let left = COUNT_IN_S;
    const ctx = api().audioContext();
    ctx.resume().catch(() => {});
    const show = () => {
      $("lnCount").textContent = String(left);
      $("lnCount").hidden = false;
      countClick(ctx, left === COUNT_IN_S);
    };
    show();
    counting = setInterval(() => {
      left -= 1;
      if (left > 0) { show(); return; }
      cancelCount();
      api().play();
    }, 1000);
    return true;
  }

  function cancelCount() {
    clearInterval(counting);
    counting = 0;
    $("lnCount").hidden = true;
  }

  function togglePlay() {
    if (waiting) {
      const gem = waiting;
      waiting = null;
      judge.skipWait(gem);
      api().resume();
      return;
    }
    if (finished) { $("lnResult").hidden = true; restart(); }
    api().isPlaying() ? api().pause() : api().play();
  }

  function onKey(ev) {
    if (!open || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      // Esc cierra primero el panel abierto (Ajustes, Grabar, «⋯»); solo sin paneles sale de la vista
      const panel = $("learn").querySelector("details[open]");
      if (panel) panel.open = false;
      else if ($("lnControls").classList.contains("more-open")) showMore(false);
      else close();
      return;
    }
    if (!$("lnStart").hidden || !$("lnTuner").hidden || ev.target.closest?.("select, input")) return;
    // Los pedales Bluetooth de pasar página mandan PageDown/PageUp: pedal = reproducir/pausar, el otro = atrás
    if ((ev.key === " " && !ev.target.closest?.("button")) || ev.key === "PageDown" || ev.key === "MediaPlayPause") { ev.preventDefault(); togglePlay(); }
    else if (ev.key === "ArrowLeft" || ev.key === "PageUp") { ev.preventDefault(); seekTo(api().position() - SEEK_STEP_S); }
    else if (ev.key === "ArrowRight") { ev.preventDefault(); seekTo(api().position() + SEEK_STEP_S); }
    else if (ev.key.toLowerCase() === "r") restart();
    else if (ev.key.toLowerCase() === "l") toggleLoop();
  }

  /* En el celular solo quedan a la vista −5 s, Tramo, Play, Velocidad y «Más»; el resto vive en la hoja «Más» */
  function showMore(on) {
    $("lnControls").classList.toggle("more-open", on);
    $("lnMore").setAttribute("aria-expanded", String(on));
    $("lnMore").setAttribute("aria-label", on ? "Cerrar los demás controles" : "Más controles");
  }

  /* Grabar en el celular: tres pasos; el CSS muestra en cada uno solo lo que lleva data-step */
  const REC_STEPS = ["Cámara y formato", "Sonido", "Listo para grabar"];
  let recStepOnOpen = 1;
  function recStep(n) {
    $("lnRecBody").dataset.step = String(n);
    $("lnRecStepTitle").textContent = `Paso ${n} de ${REC_STEPS.length} · ${REC_STEPS[n - 1]}`;
    $("lnRecPrev").hidden = n === 1;
    $("lnRecNext").hidden = n === REC_STEPS.length;
  }
  const currentRecStep = () => Number($("lnRecBody").dataset.step) || 1;
  const recording = () => !$("lnRecTime").hidden;

  function bindRecSteps() {
    $("lnRecBox").addEventListener("toggle", () => {
      if ($("lnRecBox").open) recStep(recStepOnOpen);
      recStepOnOpen = 1;
    });
    $("lnRecPrev").addEventListener("click", () => recStep(Math.max(1, currentRecStep() - 1)));
    $("lnRecNext").addEventListener("click", () => recStep(Math.min(REC_STEPS.length, currentRecStep() + 1)));
    $("lnRecClose").addEventListener("click", () => { $("lnRecBox").open = false; });
    // Al empezar a grabar se ve la pista: se cierran el asistente y la hoja «Más»
    $("lnRecToggle").addEventListener("click", () => setTimeout(() => {
      if (TOUCH.matches && recording()) { $("lnRecBox").open = false; showMore(false); }
    }));
    // El tiempo en rojo detiene; al guardarse, el celular muestra «Video listo»
    $("lnRecTime").addEventListener("click", () => { if (recording()) $("lnRecToggle").click(); });
  }

  /* Abre Grabar en un paso (desde «Video listo» → Grabar otra toma) */
  function openRecorder(step) {
    showMore(true);
    if ($("lnRecBox").open) { recStep(step); return; }
    recStepOnOpen = step;
    $("lnRecBox").open = true;
  }

  /* La hoja se cierra con su ✕, tocando lo oscuro de afuera o al usar un botón que hace algo (Reiniciar, Notas en orden) */
  function bindSheet() {
    $("lnSheetClose").addEventListener("click", () => showMore(false));
    $("lnControls").addEventListener("click", (ev) => {
      if (ev.target === $("lnControls") && $("lnControls").classList.contains("more-open")) showMore(false);
    });
    $("lnSheet").addEventListener("click", (ev) => {
      const button = ev.target.closest("button");
      if (TOUCH.matches && button && button.parentElement === $("lnSheet")) showMore(false);
    });
  }

  /* Mientras la vista está abierta la pantalla no se apaga: tocando no se toca el celular.
     El navegador suelta el bloqueo al cambiar de app o apagar la pantalla, por eso se pide otra vez al volver */
  let wakeLock = null;
  async function keepAwake(on) {
    if (!on) { wakeLock?.release().catch(() => {}); wakeLock = null; return; }
    if (!("wakeLock" in navigator) || wakeLock || document.visibilityState !== "visible") return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch { wakeLock = null; /* batería baja o el navegador no lo permite: se apaga como siempre */ }
  }

  /* Botón de pausa de audífonos, pedales y controles Bluetooth, y la notificación del celular */
  function bindMediaSession(on) {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const handlers = {
      play: () => { if (!api().isPlaying() || waiting) togglePlay(); },
      pause: () => { if (api().isPlaying()) togglePlay(); },
      seekbackward: () => seekTo(api().position() - SEEK_STEP_S),
      seekforward: () => seekTo(api().position() + SEEK_STEP_S),
      previoustrack: () => seekTo(api().position() - SEEK_STEP_S),
      nexttrack: () => toggleLoop(),
    };
    for (const [action, fn] of Object.entries(handlers)) {
      try { ms.setActionHandler(action, on ? fn : null); } catch { /* acción no soportada en este navegador */ }
    }
    if (on && "MediaMetadata" in window) ms.metadata = new MediaMetadata({ title: $("lnTitle").textContent, artist: "MidiToDlc · Aprende la canción" });
  }

  /* Los paneles de Ajustes y Grabar se abren hacia arriba desde su botón: se corren para que no se salgan de la pantalla */
  const PANEL_MARGIN = 8;
  function fitPanel(details) {
    const body = details.querySelector(".ln-settings-body");
    if (!details.open || !body) return;
    if (matchMedia("(pointer: coarse)").matches) {
      // En el celular el panel es una hoja inferior (CSS) y solo hay una abierta a la vez
      body.style.left = body.style.maxHeight = "";
      document.querySelectorAll("#learn details.ln-settings[open]").forEach(d => { if (d !== details) d.open = false; });
      return;
    }
    body.style.left = "0px";
    body.style.maxHeight = `${Math.max(160, details.getBoundingClientRect().top - 10 - PANEL_MARGIN)}px`;
    const r = body.getBoundingClientRect();
    let shift = 0;
    if (r.right > innerWidth - PANEL_MARGIN) shift = innerWidth - PANEL_MARGIN - r.right;
    if (r.left + shift < PANEL_MARGIN) shift = PANEL_MARGIN - r.left;
    body.style.left = `${shift}px`;
  }

  function init() {
    $("learnOpen").addEventListener("click", openLearn);
    document.querySelectorAll("#learn details.ln-settings").forEach(d => {
      d.addEventListener("toggle", () => fitPanel(d));
      // Al encender la cámara el panel crece: se vuelve a acomodar
      new ResizeObserver(() => fitPanel(d)).observe(d.querySelector(".ln-settings-body"));
    });
    window.addEventListener("resize", () => document.querySelectorAll("#learn details.ln-settings[open]").forEach(fitPanel));
    $("lnClose").addEventListener("click", close);
    $("lnMore").addEventListener("click", () => showMore(!$("lnControls").classList.contains("more-open")));
    bindSheet();
    bindRecSteps();
    $("lnStartClose").addEventListener("click", close);
    $("lnBegin").addEventListener("click", () => begin(true));
    $("lnNoMic").addEventListener("click", () => begin(false));
    $("lnTunerGo").addEventListener("click", () => launch(true));
    $("lnTunerBack").addEventListener("click", () => { $("lnTuner").hidden = true; $("lnStart").hidden = false; });
    $("lnTuneFirst").addEventListener("change", () => writeFlag(TUNE_FIRST_KEY, $("lnTuneFirst").checked));
    $("lnTabStripOn").addEventListener("change", () => showTabStrip($("lnTabStripOn").checked));
    $("lnViewMode").addEventListener("change", () => chooseView($("lnViewMode").value));
    $("lnSeqOn").addEventListener("click", () => showSequence($("lnSeq").hidden));
    $("lnSeqClose").addEventListener("click", () => showSequence(false));
    $("lnSeqList").addEventListener("click", (ev) => {
      const li = ev.target.closest("li");
      if (li) seekTo(sequence[Number(li.dataset.index)].t - LOOP_LEAD_S * api().rate());
    });
    $("lnLyricsOn").addEventListener("change", () => writeFlag(LYRICS_KEY, $("lnLyricsOn").checked));
    $("lnPlay").addEventListener("click", togglePlay);
    $("lnBack").addEventListener("click", () => seekTo(api().position() - SEEK_STEP_S));
    $("lnRestart").addEventListener("click", () => { $("lnResult").hidden = true; restart(); });
    $("lnAgain").addEventListener("click", () => { $("lnResult").hidden = true; restart(); api().play(); });
    $("lnChange").addEventListener("click", () => { api().pause(); $("lnResult").hidden = true; $("lnStart").hidden = false; });
    $("lnRate").addEventListener("change", () => {
      api().setRate(Number($("lnRate").value));
      runSpeed = Math.min(runSpeed, Number($("lnRate").value));
    });
    $("lnLevel").addEventListener("change", () => {
      levelChoice = $("lnLevel").value;
      rebuildVisible();
      window.Library.touch();
      syncLevelButtons();
    });
    buildLevelButtons();
    $("lnSource").addEventListener("change", () => api().setSourceMode($("lnSource").value));
    $("lnMute").addEventListener("change", () => { if (tab) api().setTrackMuted(tab.trackId, $("lnMute").checked); });
    $("lnLatency").addEventListener("change", writeLatency);
    $("lnTilt").value = readNumber(TILT_KEY, 50);
    $("lnNumbers").value = readNumber(NUMBERS_KEY, 100);
    applyTilt();
    applyNumbers();
    $("lnTilt").addEventListener("input", () => { applyTilt(); try { localStorage.setItem(TILT_KEY, $("lnTilt").value); } catch {} });
    $("lnNumbers").addEventListener("input", () => { applyNumbers(); try { localStorage.setItem(NUMBERS_KEY, $("lnNumbers").value); } catch {} });
    $("lnTolerance").addEventListener("change", () => {
      applyTolerance();
      try { localStorage.setItem(TOLERANCE_KEY, $("lnTolerance").value); } catch {}
    });
    $("lnMic").addEventListener("change", () => changeMic($("lnMic").value));
    $("lnMicStart").addEventListener("change", chooseStartInput);
    fillKeysSounds();
    document.querySelectorAll(".ln-oct-down").forEach(b => b.addEventListener("click", () => moveOctave(-1)));
    document.querySelectorAll(".ln-oct-up").forEach(b => b.addEventListener("click", () => moveOctave(1)));
    document.querySelectorAll(".ln-keys-fit").forEach(b => b.addEventListener("click", () => { if (keysOn()) calibrateKeys(); }));
    $("lnSettings").addEventListener("toggle", showDelay);
    setKeysVolume(readNumber(KEYS_VOLUME_KEY, KEYS_VOLUME));
    document.querySelectorAll(".ln-keys-vol").forEach(slider => slider.addEventListener("input", () => setKeysVolume(Number(slider.value))));
    $("lnAdjust").addEventListener("click", () => {
      $("lnLatency").value = (Number($("lnLatency").value) || 0) + Number($("lnAdjust").dataset.mean);
      writeLatency();
      $("lnAdjust").disabled = true;
      $("lnAdjust").textContent = "Compensado: aplica desde la próxima vez";
    });
    $("lnLoop").addEventListener("click", toggleLoop);
    $("lnStudyBack").addEventListener("click", close);
    $("lnWait").addEventListener("change", () => {
      writeFlag(WAIT_KEY, $("lnWait").checked);
      if (waiting && !$("lnWait").checked) {
        stopWaiting();
        api().resume();
      }
    });
    $("lnAuto").addEventListener("change", () => writeFlag(AUTO_KEY, $("lnAuto").checked));
    $("lnWeak").addEventListener("click", () => {
      if (setLoop(Number($("lnWeak").dataset.from), Number($("lnWeak").dataset.to))) api().play();
    });
    // En la barra de arriba: un clic salta, arrastrar elige el tramo que se repite
    const canvas = $("lnCanvas");
    const barTime = (x) => {
      const r = canvas.getBoundingClientRect();
      const box = progressBox({ W: r.width, bands: topBands(r) });
      return Math.max(0, Math.min((x - box.x) / box.w, 1)) * lastEnd;
    };
    const canvasX = (ev) => ev.clientX - canvas.getBoundingClientRect().left;
    canvas.addEventListener("pointerdown", (ev) => {
      if (!$("lnStart").hidden || !$("lnResult").hidden) return;
      const r = canvas.getBoundingClientRect();
      const box = progressBox({ W: r.width, bands: topBands(r) });
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      if (y < box.y - 6 || y > box.y + box.h + 6 || x < box.x || x > box.x + box.w) return;
      drag = { a: x, b: x };
      try { canvas.setPointerCapture(ev.pointerId); } catch {}
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (drag) drag.b = canvasX(ev);
    });
    canvas.addEventListener("pointerup", (ev) => {
      if (!drag) return;
      const { a } = drag, b = canvasX(ev);
      drag = null;
      if (mission || Math.abs(b - a) < DRAG_MIN_PX) seekTo(barTime(b));
      else setLoop(barTime(Math.min(a, b)), barTime(Math.max(a, b)));
    });
    canvas.addEventListener("pointercancel", () => { drag = null; });
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", () => { if (open) keepAwake(true); });
  }

  /* ---------- Estudio de videos: la canción tocada sola, cuadro por cuadro ---------- */
  const VIDEO_GROUND = 0.86;
  let videoSaved = null;

  /* Prepara el instrumento con todas las notas; devuelve null si Aprende está abierto o no existe */
  function videoBegin(tabKey) {
    if (open || videoSaved) return null;
    const wanted = api().tabs().find(t => t.key === tabKey);
    if (!wanted) return null;
    videoSaved = { tab, levelChoice, viewMode, transparent, judge, cam: { ...cam } };
    tab = wanted; levelChoice = ALL_NOTES; viewMode = "game"; transparent = false; judge = null;
    prepareTab();
    flashes = [];
    return { tab: wanted, end: lastEnd };
  }

  /* Un cuadro en un lienzo de tamaño fijo. first: salto (sin destellos y con la cámara ya en su sitio) */
  function videoFrame(g, W, H, pos, dt, first) {
    if (!videoSaved) return;
    videoClockMs = pos * 1000;
    // Lo que ya pasó quedó bien tocado: se enciende en amarillo y la cuerda destella al llegar
    gems.forEach(gem => {
      const on = gem.t <= pos;
      if (on && !first && gem.state !== "hit") gem.notes.forEach(n => flashes.push({ string: n.string, power: 1 }));
      gem.state = on ? "hit" : "pending";
      gem.hitAt = on ? gem.t * 1000 : null;
    });
    if (first) flashes = [];
    updateCamera(pos, first ? 60 : dt);
    const view = { g, W, H, horizon: H * horizonAt, depth, ground: H * VIDEO_GROUND, span: H * 0.27, unit: W * 0.82 / cam.frets };
    const count = tab.openStrings.length;
    drawBackground(g, view);
    drawAnchors(g, view, pos);
    drawBeats(g, view, pos);
    drawGems(g, view, pos, count);
    drawNeck(g, view, pos, first ? 0 : dt, count);
    drawHolds(g, view, pos, count);
    drawProgress(g, view, pos);
    videoClockMs = null;
  }

  function videoEnd() {
    if (!videoSaved) return;
    ({ tab, levelChoice, viewMode, transparent, judge } = videoSaved);
    cam = videoSaved.cam;
    videoSaved = null;
    flashes = [];
    if (tab) prepareTab();
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return {
    isOpen: () => open,
    openForRecording,
    openRecorder,
    videoBegin, videoFrame, videoEnd,
    showTabStrip,
    cameraBehind,
    cameraOff: () => setView("game"),
    countIn,
    cancelCount,
    // Para ponerle la tab a un video ya grabado: la canción entera desde el principio, sin cuenta
    playFromStart: () => {
      if (!open) return false;
      cancelCount();
      $("lnResult").hidden = true;
      restart(0);
      api().play();
      return true;
    },
    // Lo mismo desde otro punto (para seguir un video donde se repitió o se saltó una parte)
    playAt: (pos) => {
      if (!open) return false;
      cancelCount();
      $("lnResult").hidden = true;
      restart(Math.max(0, pos));
      api().play();
      return true;
    },
    setTransparent: (on) => { transparent = on; },
    /* Abre la práctica con una misión de Estudiar tema: { tabKey, title, from, to, speed, noHighway, noSong, pulse, onPass, onExit } */
    startMission: (m) => {
      if (open || !api().tabs().length) return false;
      mission = m;
      openLearn();
      return true;
    },
    getState: () => ({ best, tab: lastTabKey, records, history, adaptive, level: levelChoice, last: lastRuns, study: window.Study?.getState() }),
    setState: (state) => {
      window.Study?.setState(state?.study);
      best = state?.best || {};
      lastTabKey = state?.tab ?? null;
      records = state?.records || {};
      history = state?.history || {};
      adaptive = state?.adaptive || {};
      lastRuns = state?.last || {};
      levelChoice = state?.level ?? ALL_NOTES;
    },
  };
})();
