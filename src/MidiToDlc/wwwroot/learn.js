/* "Aprende la canción": las notas vienen hacia el mástil y el micrófono valida cada una, en nota y en tiempo. */
window.Learn = (() => {
  const LOOK_AHEAD_S = 3.5;
  const LOOK_BEHIND_S = 0.2;
  const DEPTH = 0.95;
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
  const HIGHEST_FRET = 24;
  const TUNE_SMOOTH = 0.35, TUNE_OK_CENTS = 15;
  const TOLERANCE_KEY = "midiToDlc.hitWindowMs";
  const DEFAULT_TOLERANCE_MS = 150;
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
  let levelChoice = ALL_NOTES; // "1"…"5" o "auto"
  let allGems = [];
  let sectionLevels = [];
  let wholeRun = false;        // de principio a fin, sin saltar: lo único que cuenta para el récord
  let runSpeed = 100;
  let lastTabKey = null;
  let chordSoon = false;
  let feedbackTimer = null;
  let tune = 0;
  let tunePitch = null;
  let loop = null;             // { from, to, pass, last }: el tramo que se repite
  let waiting = null;          // la nota en la que la canción se detuvo a esperar
  let drag = null;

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
  function rebuildVisible() {
    gems = allGems.filter(g => g.level <= levelLimit(g));
    gems.forEach(g => { g.state = g.state || "pending"; });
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
  function layout(canvas) {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = r.width, H = r.height;
    return {
      g, W, H,
      horizon: H * 0.2,
      // Los números de los trastes van debajo del mástil: no deben quedar tras los controles
      ground: Math.min(H * 0.84, H - $("lnControls").offsetHeight - NUMBERS_ROOM),
      span: H * 0.27,
      unit: W * 0.82 / cam.frets,
    };
  }

  /* x en trastes, height de 0 (piso) a 1 (cuerda más alta), z en segundos hacia adelante */
  function project(view, x, height, z) {
    const s = 1 / (1 + Math.max(z, -0.5) * DEPTH);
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

  function drawBackground(g, view) {
    const sky = g.createLinearGradient(0, 0, 0, view.H);
    sky.addColorStop(0, "#071318"); sky.addColorStop(0.45, "#0a1f26"); sky.addColorStop(1, "#050709");
    g.fillStyle = sky;
    g.fillRect(0, 0, view.W, view.H);
    const low = Math.floor(cam.center - cam.frets), high = Math.ceil(cam.center + cam.frets);
    floorQuad(g, view, low, high, 0, LOOK_AHEAD_S);
    const floor = g.createLinearGradient(0, view.horizon, 0, view.ground);
    floor.addColorStop(0, "rgba(14,40,50,.25)"); floor.addColorStop(1, "rgba(16,44,54,.9)");
    g.fillStyle = floor;
    g.fill();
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
        g.font = `700 ${Math.max(10, 24 * project(view, 0, 0, z1).s)}px ${DISPLAY_FONT}`;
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

  const hitAge = (gem) => gem.hitAt == null ? null : (performance.now() - gem.hitAt) / 1000;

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
    const numberSize = Math.max(GEM_NUMBER_MIN, GEM_NUMBER_SIZE * p.s);
    g.font = `700 ${numberSize}px ${DISPLAY_FONT}`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.lineJoin = "round";
    g.lineWidth = Math.max(2, numberSize * 0.2);
    g.strokeStyle = GEM_NUMBER_EDGE;
    g.strokeText(note.fret, p.x, p.y);
    g.fillStyle = HIT_COLOR;
    g.fillText(note.fret, p.x, p.y);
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
    while (first < gems.length && gems[first].t + gems[first].dur < pos - LOOK_BEHIND_S) first++;
    let last = first;
    while (last < gems.length && gems[last].t < pos + LOOK_AHEAD_S) last++;
    for (let i = last - 1; i >= first; i--) {
      const gem = gems[i], z = gem.t - pos;
      if (gem.notes.length > 1) drawChordFrame(g, view, gem, z, count);
      gem.notes.forEach(n => drawNote(g, view, gem, n, z, count));
    }
  }

  /* Cuerdas que debían sonar y siguen en silencio: parpadean en su color */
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
    if (!diff) return;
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

  function progressBox(view) {
    return { x: view.W * 0.12, y: 62, w: view.W * 0.76, h: 22 };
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
    $("lnExpected").textContent = gem ? namesOf(gem.pitches) : "—";
    chordSoon = gems.some(g => g.pitches.length > 1 && Math.abs(g.t - pos) < 0.5);
    if (heard != null) {
      const p = Math.round(heard);
      const cents = (heard - p) * 100;
      tune = p === tunePitch ? tune + (cents - tune) * TUNE_SMOOTH : cents;
      tunePitch = p;
      const shown = Math.round(tune);
      $("lnHeard").textContent = `${api().noteName(p)} = ${api().latinName(p)}`;
      $("lnTune").style.setProperty("--cents", String(shown));
      $("lnTune").dataset.state = Math.abs(shown) <= TUNE_OK_CENTS ? "ok" : "off";
      $("lnTuneText").textContent = Math.abs(shown) <= TUNE_OK_CENTS ? "Afinado" : shown > 0 ? `Alto +${shown}` : `Bajo ${shown}`;
    } else {
      tunePitch = null;
      $("lnHeard").textContent = mic ? "Sin señal" : "Micrófono apagado";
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
    drawBackground(view.g, view);
    drawAnchors(view.g, view, pos);
    drawBeats(view.g, view, pos);
    drawGems(view.g, view, pos, count);
    drawNeck(view.g, view, pos, dt, count);
    drawHints(view.g, view, pos, count);
    drawProgress(view.g, view, pos);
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

  async function startMic(deviceId) {
    stopMic();
    const ctx = api().audioContext();
    await ctx.resume();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no da acceso al micrófono.");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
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
    ["lnMicStart", "lnMic"].forEach(id => {
      const box = $(id);
      box.replaceChildren(...devices.map(d => new Option(d.label || "Micrófono", d.deviceId)));
      if (devices.some(d => d.deviceId === selected)) box.value = selected;
    });
  }

  async function changeMic(deviceId) {
    try {
      await startMic(deviceId);
      setStartMessage("");
    } catch (e) {
      setStartMessage(micError(e));
    }
  }

  function micError(e) {
    if (e.name === "NotAllowedError") return "El navegador no tiene permiso para usar el micrófono. Puedes dárselo en el candado de la barra de direcciones.";
    if (e.name === "NotFoundError") return "No encontré ningún micrófono conectado.";
    return `No pude abrir el micrófono: ${e.message}`;
  }

  function setStartMessage(text) { $("lnStartMsg").textContent = text; }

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
      showFeedback(`No sonó · cuerda ${tab.openStrings.length - gem.notes[0].string}`, "bad");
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

  function updateLoopUi() {
    $("lnLoop").setAttribute("aria-pressed", String(!!loop));
    $("lnLoopInfo").hidden = !loop;
    if (!loop) return;
    $("lnLoopRange").textContent = `${formatTime(loop.from)} – ${formatTime(loop.to)}`;
    $("lnLoopPass").textContent = `Vuelta ${loop.pass}` + (loop.last == null ? "" : ` · última ${loop.last}%`);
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
    renderRecords();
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

  async function begin(withMic) {
    if (!tab) return;
    setStartMessage("");
    if (withMic) {
      try {
        await startMic($("lnMicStart").value);
      } catch (e) {
        setStartMessage(micError(e));
        return;
      }
    } else {
      stopMic();
    }
    judge = null;
    prepareTab();
    judge = withMic ? new window.NoteJudge(gems, onResult) : null;
    if (judge) judge.onWrong = onWrongWhileWaiting;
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
    if (tab.track || api().trackOf(tab)) api().setTrackMuted(tab.trackId, $("lnMute").checked);
    restart();
    await api().play();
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
    $("lnLevel").value = levelChoice;
    fillArrangements();
    lastFrame = performance.now();
    if (!tab) return;
    frameId = requestAnimationFrame(frame);
    $("lnBegin").focus();
    navigator.mediaDevices?.enumerateDevices().then(() => fillDevices()).catch(() => {});
  }

  function close() {
    open = false;
    cancelAnimationFrame(frameId);
    const p = api();
    p.pause();
    stopMic();
    judge = null;
    loop = null;
    waiting = null;
    drag = null;
    hideFeedback();
    $("learn").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    p.setRate(Math.round(saved.rate * 100));
    p.setSourceMode(saved.source);
    if (tab) p.setTrackMuted(tab.trackId, saved.muted.includes(tab.trackId));
    $("learnOpen").focus();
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

  function readFlag(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value == null ? fallback : value === "1";
    } catch { return fallback; }
  }

  function writeFlag(key, value) {
    try { localStorage.setItem(key, value ? "1" : "0"); } catch {}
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
    if (ev.key === "Escape") { ev.preventDefault(); close(); return; }
    if (!$("lnStart").hidden || ev.target.closest?.("select, input")) return;
    if (ev.key === " " && !ev.target.closest?.("button")) { ev.preventDefault(); togglePlay(); }
    else if (ev.key === "ArrowLeft") { ev.preventDefault(); seekTo(api().position() - SEEK_STEP_S); }
    else if (ev.key === "ArrowRight") { ev.preventDefault(); seekTo(api().position() + SEEK_STEP_S); }
    else if (ev.key.toLowerCase() === "r") restart();
    else if (ev.key.toLowerCase() === "l") toggleLoop();
  }

  function init() {
    $("learnOpen").addEventListener("click", openLearn);
    $("lnClose").addEventListener("click", close);
    $("lnStartClose").addEventListener("click", close);
    $("lnBegin").addEventListener("click", () => begin(true));
    $("lnNoMic").addEventListener("click", () => begin(false));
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
    });
    $("lnSource").addEventListener("change", () => api().setSourceMode($("lnSource").value));
    $("lnMute").addEventListener("change", () => { if (tab) api().setTrackMuted(tab.trackId, $("lnMute").checked); });
    $("lnLatency").addEventListener("change", writeLatency);
    $("lnTolerance").addEventListener("change", () => {
      applyTolerance();
      try { localStorage.setItem(TOLERANCE_KEY, $("lnTolerance").value); } catch {}
    });
    $("lnMic").addEventListener("change", () => changeMic($("lnMic").value));
    $("lnAdjust").addEventListener("click", () => {
      $("lnLatency").value = (Number($("lnLatency").value) || 0) + Number($("lnAdjust").dataset.mean);
      writeLatency();
      $("lnAdjust").disabled = true;
      $("lnAdjust").textContent = "Compensado: aplica desde la próxima vez";
    });
    $("lnLoop").addEventListener("click", toggleLoop);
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
      const box = progressBox({ W: canvas.getBoundingClientRect().width });
      return Math.max(0, Math.min((x - box.x) / box.w, 1)) * lastEnd;
    };
    const canvasX = (ev) => ev.clientX - canvas.getBoundingClientRect().left;
    canvas.addEventListener("pointerdown", (ev) => {
      if (!$("lnStart").hidden || !$("lnResult").hidden) return;
      const r = canvas.getBoundingClientRect();
      const box = progressBox({ W: r.width });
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
      if (Math.abs(b - a) < DRAG_MIN_PX) seekTo(barTime(b));
      else setLoop(barTime(Math.min(a, b)), barTime(Math.max(a, b)));
    });
    canvas.addEventListener("pointercancel", () => { drag = null; });
    document.addEventListener("keydown", onKey);
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return {
    isOpen: () => open,
    getState: () => ({ best, tab: lastTabKey, records, history, adaptive, level: levelChoice }),
    setState: (state) => {
      best = state?.best || {};
      lastTabKey = state?.tab ?? null;
      records = state?.records || {};
      history = state?.history || {};
      adaptive = state?.adaptive || {};
      levelChoice = state?.level ?? ALL_NOTES;
    },
  };
})();
