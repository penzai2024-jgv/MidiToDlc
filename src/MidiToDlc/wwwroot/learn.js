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
  const HIT_GLOW = "#ffd23c";
  const WRONG_COLOR = "#ff8a80";
  const WARN_S = 0.5;          // desde cuándo se avisa de la nota que llega
  const HIT_FADE_S = 0.35;
  const BURST_S = 0.45;
  const HINT_S = 0.9;          // cuánto dura la indicación de un fallo
  const BLINK_SPEED = 22;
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
  let lastTabKey = null;
  let chordSoon = false;
  let feedbackTimer = null;
  let tune = 0;
  let tunePitch = null;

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
      const judged = seg.gems.filter(n => n.state === "hit" || n.state === "miss");
      const hits = judged.filter(n => n.state === "hit").length;
      g.fillStyle = "rgba(255,255,255,.06)";
      g.fillRect(x, box.y, size - 1.5, box.h);
      if (seg.gems.length) {
        g.fillStyle = PROGRESS_COLOR;
        g.globalAlpha = seg.to <= pos && judged.length ? 0.25 + 0.75 * hits / judged.length : seg.from <= pos ? 1 : 0.45;
        g.fillRect(x, box.y, size - 1.5, box.h);
        g.globalAlpha = 1;
      }
    });
    const x = box.x + Math.min(pos / (lastEnd || 1), 1) * box.w;
    g.fillStyle = HIT_COLOR;
    g.fillRect(x - 1, box.y - 3, 2, box.h + 6);
  }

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
      const total = s.hits + s.misses;
      $("lnScore").textContent = total ? `${Math.round(s.hits / total * 100)}%` : "—";
      $("lnStreak").textContent = s.streak;
    }
    $("lnTime").textContent = `${formatTime(pos)} / ${formatTime(lastEnd)}`;
    $("lnMeter").style.setProperty("--level", String(Math.min(1, (tracker?.level || 0) * LEVEL_SCALE)));
    $("lnPlayIcon").setAttribute("d", api().isPlaying() ? "M3 1.5h3.5v13H3zM9.5 1.5H13v13H9.5z" : "M3 1.5v13l11-6.5z");
    $("lnPlay").setAttribute("aria-label", api().isPlaying() ? "Pausar" : "Reproducir");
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
    // Con el margen justo antes del final, para que la reproducción no se detenga sola antes del resultado
    if (!finished && api().isPlaying() && pos >= Math.min(lastEnd + END_PAUSE_S, api().duration() - 0.1)) finish();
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
  function showFeedback(text, kind) {
    const box = $("lnFeedback");
    box.textContent = text;
    box.className = "ln-feedback show " + kind;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { box.className = "ln-feedback"; }, 700);
  }

  function onResult(gem) {
    if (gem.state === "hit") {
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
  }

  function firstPosition() {
    const first = gems[0]?.t ?? 0;
    return Math.max(first - LEAD_IN_S, 0);
  }

  function restart(pos = firstPosition()) {
    finished = false;
    judge?.reset(pos);
    api().seek(pos);
  }

  function seekTo(pos) {
    pos = Math.max(0, Math.min(pos, lastEnd));
    finished = false;
    judge?.reset(pos);
    api().seek(pos);
  }

  function selectTab(source) {
    tab = source;
    lastTabKey = source.key;
    [...$("lnArrs").children].forEach(b => b.setAttribute("aria-pressed", String(b.dataset.key === source.key)));
    const names = source.openStrings.map(p => `${api().noteName(p)} = ${api().latinName(p)}`).join(" · ");
    $("lnTuning").textContent = `Afina así, de la cuerda grave a la aguda: ${names}.`;
    $("lnBest").textContent = best[source.key] ? `Tu mejor resultado: ${best[source.key]}%.` : "";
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
    gems = buildGems(tab);
    lastEnd = gems.length ? gems[gems.length - 1].t + gems[gems.length - 1].dur : api().duration();
    anchors = buildAnchors(gems);
    progress = buildProgress(gems);
    judge = withMic ? new window.NoteJudge(gems, onResult) : null;
    applyTolerance();
    gems.forEach(g => { g.state = g.state || "pending"; });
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
    const pct = Math.round(s.hits / total * 100);
    const mean = s.hits ? Math.round(s.totalError / s.hits) : 0;
    $("lnSummary").textContent = `${pct}% · ${s.hits} de ${total} notas`;
    $("lnDetails").textContent = `Perfectas ${s.perfect} · Bien ${s.good} · Tempranas ${s.early} · Tardías ${s.late} · Mejor racha ${s.bestStreak}`;
    $("lnAdjust").hidden = !s.hits;
    $("lnAdjust").dataset.mean = mean;
    $("lnAdjust").textContent = mean === 0 ? "Vas justo a tiempo" : `Vas ${Math.abs(mean)} ms ${mean > 0 ? "tarde" : "temprano"} en promedio: compensar`;
    $("lnAdjust").disabled = mean === 0;
    if (tab && pct > (best[tab.key] || 0)) {
      best[tab.key] = pct;
      window.Library.touch();
    }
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
    $("lnRate").value = String(Math.round(p.rate() * 100));
    if (!$("lnRate").value) { $("lnRate").value = "100"; p.setRate(100); }
    open = true;
    $("learn").hidden = false;
    $("lnStart").hidden = false;
    $("lnResult").hidden = true;
    fillArrangements();
    lastFrame = performance.now();
    if (!tab) return;
    gems = buildGems(tab);
    lastEnd = gems.length ? gems[gems.length - 1].t + gems[gems.length - 1].dur : p.duration();
    anchors = buildAnchors(gems);
    progress = buildProgress(gems);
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

  function togglePlay() {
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
    $("lnRate").addEventListener("change", () => api().setRate(Number($("lnRate").value)));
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
    $("lnCanvas").addEventListener("click", (ev) => {
      const r = $("lnCanvas").getBoundingClientRect();
      const box = progressBox({ W: r.width });
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      if (y >= box.y - 6 && y <= box.y + box.h + 6 && x >= box.x && x <= box.x + box.w) seekTo((x - box.x) / box.w * lastEnd);
    });
    document.addEventListener("keydown", onKey);
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return {
    isOpen: () => open,
    getState: () => ({ best, tab: lastTabKey }),
    setState: (state) => { best = state?.best || {}; lastTabKey = state?.tab ?? null; },
  };
})();
