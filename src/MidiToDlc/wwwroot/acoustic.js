/* "Guitarra acústica": la canción con sus acordes encima de la letra, para quien empieza. Tres pasos (afinar, los
   acordes uno por uno y tocarla), con una profe que habla. Los acordes los saca chords.js y las frases coach.js. */
window.Acoustic = (() => {
  const STORE_KEY = "midiToDlc.acoustic";
  const EARLY_S = 0.2, LATE_S = 0.25;          // margen alrededor de cada acorde
  const ANALYSIS_LAG_S = 0.085;                 // media ventana del análisis: lo que se oye ya pasó hace esto
  const GOOD_STRUMS = 3, STRUM_FRAMES = 2;      // rasgueos para dar un acorde por aprendido, y cuadros que debe sonar
  const SETTLE_S = 0.1;                         // tras el rasgueo, el análisis aún oye sobre todo el acorde anterior
  const ANDROID_LATENCY_S = 0.1;                // el WebView no dice cuánto tarda en sonar el celular; medido en uno
  const FIX_EVERY_MS = 6000, FIX_MISSES = 3;
  const CALL_AHEAD_S = 0.9;                     // con cuánto adelanto se dice el próximo acorde
  const TUNE_NEAR = 2.5, TUNE_OK_CENTS = 8, TUNE_HOLD_MS = 600, TUNE_SMOOTH = 0.25;
  const MIN_RATE = 40, MAX_RATE = 125, FIRST_RATE = 70;
  const STRUM_GAP_S = 0.035, STRUM_S = 2.4, STRUM_GAIN = 0.22;
  const END_S = 1, FEW_TRIES = 8;
  const STRING_NAMES = ["6 · Mi", "5 · La", "4 · Re", "3 · Sol", "2 · Si", "1 · Mi"];
  const NS = "http://www.w3.org/2000/svg";

  const C = window.Chords, Voice = window.Voice, Coach = window.Coach;
  const $ = (id) => document.getElementById(id);
  const api = () => window.Preview.learn;

  let store = { level: "simple", capo: true, wait: false, call: false, songs: {} };
  try { store = { ...store, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") }; } catch {}

  let open = false, screen = "home", frameId = 0, saved = null, wakeLock = null;
  let songId = null, syllables = [], tokens = [], chords = [], capo = 0, sheet = { rows: [], sections: [] };
  let pieces = [];               // { el, dots, token, t } en orden, para pintar sin buscar en la página
  let mic = null, tracker = null, micNote = "";
  let lastSaid = "";
  let tuner = null, lesson = null, play = null;

  const remember = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch {} };
  const songStore = () => (store.songs[songId || "-"] ||= { learned: [], edits: {}, best: null, rate: FIRST_RATE });
  const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text != null) n.textContent = text; return n; };

  /* ---------- La profe ---------- */
  function say(text) {
    lastSaid = text;
    $("acSays").textContent = text;
    return Voice.say(text);
  }

  function syncVoice() {
    const ok = Voice.available();
    $("acVoice").setAttribute("aria-pressed", String(ok && Voice.isOn()));
    $("acVoice").textContent = Voice.isOn() && ok ? "🔊 Voz" : "🔇 Voz";
    $("acVoice").title = ok ? "Que la profe hable o solo escriba" : "Este equipo no tiene una voz en español: la profe escribe sus consejos";
  }

  /* ---------- La canción ---------- */
  function build() {
    const { grid, chords: perBeat, key } = C.estimate(api().allTracks(), api().beats(), { simple: store.level === "simple" });
    const edits = songStore().edits;
    tokens = C.toTokens({ grid, chords: perBeat.map(c => (c && edits[C.nameOf(c)]) ? C.make(edits[C.nameOf(c)].root, edits[C.nameOf(c)].kind) : c), key });
    capo = store.capo ? C.bestCapo(tokens) : 0;
    tokens = C.withCapo(tokens, capo);
    chords = C.uniqueChords(tokens);
    sheet = C.buildSheet(tokens, syllables);
    $("acChordNames").textContent = chords.map(c => C.nameOf(c.chord)).join(" · ") || "No encontré acordes en esta canción";
    $("acCapo").textContent = capo ? `traste ${capo}` : "aquí no hace falta";
    $("acCapoOn").checked = store.capo;
    document.querySelectorAll("[data-ac-level]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.acLevel === store.level)));
    drawSheet();
    drawSteps();
  }

  function drawSteps() {
    const s = songStore();
    const known = chords.filter(c => s.learned.includes(C.nameOf(c.chord))).length;
    $("acStepTune").dataset.done = String(!!tuner && tuner.done.size === 6);
    $("acStepChords").dataset.done = String(chords.length > 0 && known === chords.length);
    $("acChordsInfo").textContent = `${known} de ${chords.length} aprendidos`;
    $("acPlayInfo").textContent = s.best != null ? `Tu mejor: ${s.best} %` : "La letra con los acordes encima";
    $("acStepPlay").dataset.done = String((s.best || 0) >= 90);
  }

  /* ---------- Dibujo del acorde ---------- */
  function svg(tag, attrs, text) {
    const n = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    if (text != null) n.textContent = text;
    return n;
  }

  function diagram(chord) {
    const { frets, fingers, barre } = C.shapeOf(chord);
    const used = frets.filter(f => f > 0);
    const base = Math.max(...used) > 4 ? Math.min(...used) : 1;
    const x = (i) => 24 + i * 22, y = (f) => 32 + f * 30;
    const root = svg("svg", { viewBox: "0 0 158 200", class: "ac-diagram", role: "img", "aria-label": `${C.spokenName(chord)}. ${C.describe(chord).steps.join(". ")}` });
    for (let f = 0; f <= 5; f++) root.append(svg("line", { x1: x(0), x2: x(5), y1: y(f), y2: y(f), class: f === 0 && base === 1 ? "nut" : "fret" }));
    for (let i = 0; i < 6; i++) root.append(svg("line", { x1: x(i), x2: x(i), y1: y(0), y2: y(5), class: "string", "stroke-width": String(2.6 - i * 0.32) }));
    if (base > 1) root.append(svg("text", { x: 8, y: y(0.5) + 5, class: "base" }, String(base)));
    // Un dedo que pisa varias cuerdas en el mismo traste es una barra
    for (let finger = 1; finger <= 4; finger++) {
      const at = fingers.flatMap((f, i) => (f === finger ? [i] : []));
      const row = at.length ? Math.min(...at.map(i => frets[i])) : 0;
      const line = at.filter(i => frets[i] === row);
      if (line.length > 1 && (!barre || finger === 1)) root.append(svg("line", { x1: x(line[0]), x2: x(line[line.length - 1]), y1: y(row - base + 0.5), y2: y(row - base + 0.5), class: "bar" }));
    }
    frets.forEach((f, i) => {
      if (f <= 0) { root.append(svg("text", { x: x(i), y: 20, class: f < 0 ? "mute" : "open" }, f < 0 ? "✕" : "○")); return; }
      root.append(svg("circle", { cx: x(i), cy: y(f - base + 0.5), r: 10 }), svg("text", { x: x(i), y: y(f - base + 0.5) + 5, class: "finger" }, String(fingers[i])));
    });
    return root;
  }

  /* Suena el acorde: cada cuerda es un pellizco de ruido que se apaga dando vueltas (Karplus-Strong) */
  async function strum(chord) {
    const ctx = api().audioContext();
    await ctx.resume();
    const rate = ctx.sampleRate, length = Math.round(STRUM_S * rate);
    const out = ctx.createGain();
    out.gain.value = STRUM_GAIN;
    out.connect(ctx.destination);
    C.pitchesOf(chord, capo).forEach((pitch, n) => {
      const period = rate / (440 * 2 ** ((pitch - 69) / 12));
      const size = Math.floor(period), part = period - size;
      const buffer = ctx.createBuffer(1, length, rate), data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        if (i <= size) { data[i] = Math.random() * 2 - 1; continue; }
        const now = data[i - size] * (1 - part) + data[i - size - 1] * part;
        const before = i > size + 1 ? data[i - size - 1] * (1 - part) + data[i - size - 2] * part : now;
        data[i] = 0.4985 * (now + before);
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(out);
      source.start(ctx.currentTime + 0.02 + n * STRUM_GAP_S);
    });
    setTimeout(() => out.disconnect(), (STRUM_S + 1) * 1000);
  }

  /* ---------- Micrófono ---------- */
  async function openMic(deviceId) {
    closeMic();
    try {
      const ctx = api().audioContext();
      await ctx.resume();
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no da acceso al micrófono.");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: deviceId ? { exact: deviceId } : undefined, channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (!open) { stream.getTracks().forEach(t => t.stop()); return; }
      await ctx.audioWorklet.addModule("mic-tap.js");
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "mic-tap");
      const sink = ctx.createGain();
      sink.gain.value = 0;
      source.connect(node); node.connect(sink); sink.connect(ctx.destination);
      tracker = new window.PitchTracker(ctx.sampleRate, { strums: true });
      node.port.onmessage = (e) => onBlock(e.data);
      mic = { stream, source, node, sink };
      micNote = "";
      const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput");
      $("acMic").replaceChildren(...inputs.map(d => new Option(window.AudioInput.cleanLabel(d.label) || "Micrófono", d.deviceId)));
      $("acMic").value = stream.getAudioTracks()[0]?.getSettings().deviceId || "";
    } catch (e) {
      micNote = e.name === "NotAllowedError" ? "No diste permiso para el micrófono: puedes seguir, pero no sabré si el acorde sonó."
        : e.name === "NotFoundError" ? "No encuentro un micrófono: puedes seguir, pero no sabré si el acorde sonó." : `No pude usar el micrófono: ${e.message}`;
    }
    syncMic();
  }

  function closeMic() {
    if (!mic) return;
    mic.stream.getTracks().forEach(t => t.stop());
    mic.node.port.onmessage = null;
    mic.source.disconnect(); mic.node.disconnect(); mic.sink.disconnect();
    mic = null; tracker = null;
  }

  function syncMic() {
    $("acMicOn").textContent = mic ? "🎤 Te escucho" : "🎤 Prender micrófono";
    $("acMicOn").setAttribute("aria-pressed", String(!!mic));
    $("acMic").hidden = !mic;
    $("acMicNote").textContent = micNote || (mic ? "Usa audífonos: así el micrófono oye tu guitarra y no la canción." : "Con el micrófono te digo si el acorde sonó bien.");
  }

  function onBlock({ samples, time }) {
    const heard = tracker?.push(samples, time, screen !== "tune");
    // Mientras la profe habla, el micrófono la oye a ella
    if (!heard || Voice.speaking()) return;
    if (heard.time - tracker.lastOnset < SETTLE_S) heard.chroma = null;
    if (screen === "tune") onTune(heard);
    else if (screen === "chords") onLesson(heard);
    else if (screen === "play") onPlay(heard);
  }

  /* ---------- Paso 1: afinar ---------- */
  function openTuner() {
    show("tune");
    tuner = { string: -1, cents: 0, since: 0, done: new Set() };
    $("acStrings").replaceChildren(...STRING_NAMES.map(n => el("li", "", n)));
    if (!mic) openMic();
    say(Coach.tune());
  }

  function onTune({ midi }) {
    const needle = $("acNeedle");
    if (midi == null) { needle.dataset.state = "idle"; return; }
    let string = 0;
    C.OPEN_STRINGS.forEach((p, i) => { if (Math.abs(midi - p) < Math.abs(midi - C.OPEN_STRINGS[string])) string = i; });
    const raw = (midi - C.OPEN_STRINGS[string]) * 100;
    if (Math.abs(raw) > TUNE_NEAR * 100) { needle.dataset.state = "idle"; $("acTuneText").textContent = "Toca una cuerda al aire"; return; }
    const now = performance.now();
    if (string !== tuner.string) { tuner.string = string; tuner.cents = raw; tuner.since = now; }
    else tuner.cents += (raw - tuner.cents) * TUNE_SMOOTH;
    const cents = Math.round(tuner.cents), ok = Math.abs(cents) <= TUNE_OK_CENTS;
    if (!ok) tuner.since = now;
    else if (now - tuner.since > TUNE_HOLD_MS && !tuner.done.has(string)) {
      tuner.done.add(string);
      drawSteps();
      if (tuner.done.size === 6) say(Coach.tuned());
    }
    needle.dataset.state = ok ? "ok" : "off";
    needle.style.setProperty("--cents", String(Math.max(-50, Math.min(50, cents))));
    $("acTuneString").textContent = STRING_NAMES[string];
    $("acTuneText").textContent = ok ? "Afinada" : cents > 0 ? "Está alta: afloja" : "Está baja: aprieta";
    [...$("acStrings").children].forEach((li, i) => { li.classList.toggle("current", i === string); li.classList.toggle("done", tuner.done.has(i)); });
  }

  /* ---------- Paso 2: los acordes, uno por uno ---------- */
  function openChords(index) {
    show("chords");
    const learned = songStore().learned;
    const first = chords.findIndex(c => !learned.includes(C.nameOf(c.chord)));
    showChord(index ?? Math.max(0, first));
  }

  function showChord(index) {
    const { chord } = chords[index] || {};
    if (!chord) return;
    lesson = { index, chord, good: 0, frames: 0, rung: false, misses: 0, lastFix: performance.now() };
    $("acTabs").replaceChildren(...chords.map((c, i) => {
      const b = el("button", "", C.nameOf(c.chord));
      b.type = "button";
      b.setAttribute("aria-pressed", String(i === index));
      b.classList.toggle("done", songStore().learned.includes(C.nameOf(c.chord)));
      b.addEventListener("click", () => showChord(i));
      return b;
    }));
    $("acChordName").textContent = C.nameOf(chord);
    $("acChordSpoken").textContent = C.spokenName(chord);
    $("acDiagram").replaceChildren(diagram(chord));
    const d = C.describe(chord);
    $("acHow").replaceChildren(...[...d.steps, d.strum].map(s => el("li", "", s)));
    $("acNextChord").textContent = index + 1 < chords.length ? "Siguiente acorde" : "Tocar la canción";
    showEdit(chord);
    showGood();
    say(Coach.chord(chord));
  }

  function showGood() {
    $("acGood").replaceChildren(...Array.from({ length: GOOD_STRUMS }, (_, i) => el("i", i < lesson.good ? "on" : "")));
    $("acGood").setAttribute("aria-label", `${lesson.good} de ${GOOD_STRUMS} rasgueos buenos`);
  }

  function onLesson({ onset, chroma, level }) {
    if (!lesson || lesson.good >= GOOD_STRUMS) return;
    if (onset != null) {
      if (lesson.rung && lesson.frames < STRUM_FRAMES) lesson.misses++;
      lesson.rung = true; lesson.frames = 0; lesson.counted = false;
    }
    if (!chroma || !lesson.rung || lesson.counted) return;
    const real = C.transposed(lesson.chord, capo);
    if (C.matches(chroma, real, chords.map(c => c.real))) {
      if (++lesson.frames < STRUM_FRAMES) return;
      lesson.counted = true; lesson.good++; lesson.misses = 0;
      showGood();
      if (lesson.good >= GOOD_STRUMS) learn(lesson.chord);
      $("acSays").textContent = Coach.good(GOOD_STRUMS - lesson.good);
      if (lesson.good >= GOOD_STRUMS) say(Coach.good(0));
    } else if (lesson.misses >= FIX_MISSES && performance.now() - lesson.lastFix > FIX_EVERY_MS && level) {
      lesson.misses = 0; lesson.lastFix = performance.now();
      const other = C.heardAs(chroma, chords.map(c => c.real));
      say(other && !C.same(other, real) ? `Eso sonó como ${C.spokenName(C.transposed(other, -capo))}. Mira el dibujo y revisa cada dedo.` : Coach.fix(lesson.chord, chroma, capo));
    }
  }

  function learn(chord) {
    const { learned } = songStore();
    if (!learned.includes(C.nameOf(chord))) learned.push(C.nameOf(chord));
    remember();
    [...$("acTabs").children][lesson.index]?.classList.add("done");
    drawSteps();
  }

  /* Corregir un acorde mal sacado: se cambia en toda la canción */
  function showEdit(chord) {
    const real = C.transposed(chord, capo);
    const options = Array.from({ length: 12 }, (_, i) => i).flatMap(root => ["", "m", "7", "m7"].map(kind => C.make(root, kind)));
    $("acEdit").replaceChildren(...options.map(c => new Option(`${C.nameOf(c)} (${C.spokenName(c)})`, C.nameOf(c))));
    $("acEdit").value = C.nameOf(chord);
    $("acEdit").onchange = () => {
      const shown = options.find(c => C.nameOf(c) === $("acEdit").value);
      const wanted = C.transposed(shown, capo), edits = songStore().edits;
      // Puede ser un acorde ya corregido: se cambia el original
      const origins = Object.keys(edits).filter(k => C.same(edits[k], real));
      (origins.length ? origins : [C.nameOf(real)]).forEach(k => { edits[k] = { root: wanted.root, kind: wanted.kind }; });
      remember();
      build();
      showChord(Math.max(0, chords.findIndex(c => C.same(c.real, wanted))));
    };
    $("acEditReset").hidden = !Object.keys(songStore().edits).length;
  }

  /* ---------- Paso 3: la canción ---------- */
  function drawSheet() {
    pieces = [];
    const names = new Map(sheet.sections.map(s => [s.row, s.name]));
    $("acSheet").replaceChildren(...sheet.rows.flatMap((row, i) => {
      const line = el("div", "ac-row " + row.kind);
      line.dataset.row = i;
      row.pieces.forEach(p => {
        const box = el("span", "ac-piece" + (p.token ? " has" : ""));
        const item = { el: box, token: p.token, t: p.t, row: i, dots: null };
        if (p.token) {
          const name = el("b", "", C.nameOf(p.token.chord));
          item.dots = el("i", "ac-dots");
          for (let d = 0; d < p.token.beats; d++) item.dots.append(el("u"));
          box.append(name, item.dots);
        }
        if (row.kind === "line") box.append(el("span", "ac-text", p.text || "\u00a0"));
        line.append(box);
        pieces.push(item);
      });
      line.addEventListener("click", () => jump(row.a));
      return names.has(i) ? [el("h4", "", names.get(i)), line] : [line];
    }));
    $("acSections").replaceChildren(...sheet.sections.map(s => {
      const b = el("button", "", s.name);
      b.type = "button"; b.dataset.row = s.row;
      b.addEventListener("click", () => jump(sheet.rows[s.row].a));
      return b;
    }));
  }

  const songTime = () => api().position() - api().offsetS();

  function openPlay() {
    show("play");
    play = { at: -1, row: -1, waiting: false, called: -1, from: 0, strum: -1, finished: false, started: false };
    tokens.forEach(t => { t.hit = null; t.delay = 0; });
    $("acWait").checked = store.wait;
    $("acCall").checked = store.call;
    $("acResult").hidden = true;
    setRate(songStore().rate || FIRST_RATE);
    if (tokens.length) api().seek(Math.max(0, tokens[0].a + api().offsetS() - 2 * (api().rate() || 1)));
    pieces.forEach(p => p.el.classList.remove("hit", "miss", "now", "sung"));
    paint(true);
    if (tokens.length) say(Coach.start(tokens[0].chord, songStore().rate, store.wait && !!mic));
  }

  function setRate(value) {
    const rate = Math.max(MIN_RATE, Math.min(MAX_RATE, Math.round(value)));
    songStore().rate = rate;
    api().setRate(rate);
    $("acRate").value = rate;
    $("acRateText").textContent = `${rate} %`;
  }

  async function toggle() {
    if (screen !== "play" || !play) return;
    Voice.stop();
    $("acResult").hidden = true;
    if (play.waiting) { play.waiting = false; play.skip = play.at; api().resume(); return; }
    if (api().isPlaying()) {
      api().pause();
      const a = Coach.analyse(tokens), tips = Coach.tips(a);
      if (a.count >= FEW_TRIES && tips.length) say(tips[0]);
      return;
    }
    if (play.finished) return openPlay();
    play.started = true;
    $("acPlay").disabled = true;
    try { await api().play(); } finally { $("acPlay").disabled = false; }
    if (!open || screen !== "play") api().pause();
  }

  function jump(seconds) {
    if (!play) return;
    play.waiting = false; play.finished = false; play.called = -1;
    play.from = Math.max(0, tokens.findIndex(t => t.a >= seconds - 0.01));   // lo de antes no se intentó
    $("acResult").hidden = true;
    tokens.forEach(t => { if (t.a >= seconds - 0.01) { t.hit = null; t.delay = 0; } });
    pieces.forEach(p => { if (p.t >= seconds - 0.01) p.el.classList.remove("hit", "miss"); });
    api().seek(Math.max(0, seconds + api().offsetS() - 0.05));
    paint(true);
  }

  const tokenAt = (t) => { let i = -1; while (i + 1 < tokens.length && tokens[i + 1].a <= t) i++; return i; };
  const pieceOf = (token) => pieces.find(p => p.token === token);

  function onPlay({ time, onset, chroma }) {
    if (!play || play.finished || (!chroma && onset == null)) return;
    const real = tokens.length ? chords.map(c => c.real) : [];
    if (play.waiting) {
      if (!chroma) return;
      const token = tokens[play.at];
      if (sure(token, C.matches(chroma, token.real, real))) { play.waiting = false; mark(token, true); api().resume(); }
      return;
    }
    if (!api().isPlaying()) return;
    const ctx = api().audioContext();
    const latency = ctx.outputLatency || (window.AndroidApp ? ANDROID_LATENCY_S : ctx.baseLatency) || 0;
    const songAt = (when) => songTime() - (ctx.currentTime - when + latency) * api().rate();
    // A tiempo o tarde se mide por el rasgueo: reconocer el acorde toma más, porque el anterior sigue sonando
    if (onset != null) play.strum = songAt(onset);
    if (!chroma) return;
    const t = songAt(time - ANALYSIS_LAG_S);
    const i = tokenAt(t);
    // El que suena ahora, el que acaba de pasar y el que está por entrar
    for (const k of [i, i + 1, i - 1]) {
      const token = tokens[k];
      if (!token || k < play.from || token.hit || t < token.a - EARLY_S || t > token.b + LATE_S) continue;
      if (sure(token, C.matches(chroma, token.real, real))) {
        const struck = play.strum >= token.a - EARLY_S && play.strum <= t ? play.strum : t;
        token.delay = Math.max(0, struck - token.a) / api().rate();
        mark(token, true);
        return;
      }
    }
  }

  /* Con un solo cuadro no basta: tiene que sonar en varios seguidos */
  function sure(token, matched) {
    token.seen = matched ? (token.seen || 0) + 1 : 0;
    return token.seen >= STRUM_FRAMES;
  }

  function mark(token, hit) {
    token.hit = hit;
    const piece = pieceOf(token);
    piece?.el.classList.toggle("hit", hit);
    piece?.el.classList.toggle("miss", !hit);
    const tried = tokens.filter(t => t.hit != null);
    $("acScore").textContent = `${Math.round(100 * tried.filter(t => t.hit).length / tried.length)} %`;
  }

  function paint(force) {
    const t = songTime(), i = tokenAt(t);
    const playing = api().isPlaying();
    if (!mic && !tokens.some(x => x.hit != null)) $("acScore").textContent = "—";
    $("acPlay").textContent = play.waiting ? "Seguir ▶" : playing ? "Pausa ⏸" : "Tocar ▶";
    if (playing && mic && i >= 0) {
      // Lo que ya pasó sin sonar
      for (let k = i - 1; k >= play.from && k > i - 4; k--) if (tokens[k].hit == null && play.started && t > tokens[k].b + LATE_S * 2) mark(tokens[k], false);
      if (store.wait && i !== play.skip && !tokens[i].hit && !play.waiting) { play.at = i; play.waiting = true; api().pause(); $("acSays").textContent = `Te espero: toca ${C.spokenName(tokens[i].chord)}.`; }
    }
    if (playing && store.call && Voice.isOn()) callNext(i, t);
    pieces.forEach(p => { if (p.token) p.el.classList.toggle("now", p.token === tokens[i]); p.el.classList.toggle("sung", p.t <= t + 0.05); p.dots?.classList.toggle("gone", p.token.b <= t); });
    const now = tokens[i], piece = now && pieceOf(now);
    if (piece) {
      const beat = Math.min(now.beats - 1, Math.floor((t - now.a) / ((now.b - now.a) / now.beats)));
      [...piece.dots.children].forEach((u, d) => u.classList.toggle("gone", d < beat || (d === beat && t > now.b)));
    }
    if (i !== play.at || force) {
      if (!play.waiting) play.at = i;
      const next = tokens.slice(Math.max(0, i + 1)).find(x => !now || !C.same(x.chord, now.chord));
      const main = now || tokens[0];
      $("acNow").replaceChildren(...(main ? [el("b", "", C.nameOf(main.chord)), diagram(main.chord)] : []));
      $("acNext").replaceChildren(...(next ? [el("span", "", "Sigue"), el("b", "", C.nameOf(next.chord)), diagram(next.chord)] : []));
      pieces.forEach(p => { if (p.dots && p.token.a > t) [...p.dots.children].forEach(u => u.classList.remove("gone")); });
    }
    const row = piece ? piece.row : 0;
    if (row !== play.row || force) {
      play.row = row;
      const line = $("acSheet").querySelector(`[data-row="${row}"]`);
      if (line) $("acScroll").scrollTo({ top: Math.max(0, line.offsetTop - $("acScroll").clientHeight * 0.3), behavior: force ? "auto" : "smooth" });
      const marks = [...$("acSections").children];
      const current = marks.filter(b => Number(b.dataset.row) <= row).pop();
      marks.forEach(b => b.setAttribute("aria-pressed", String(b === current)));
    }
  }

  function callNext(i, t) {
    const next = tokens[i + 1];
    if (!next || play.called === i + 1 || C.same(next.chord, tokens[i]?.chord)) return;
    if (next.a - t > CALL_AHEAD_S * api().rate()) return;
    play.called = i + 1;
    Voice.say(C.spokenName(next.chord));
  }

  function finish() {
    play.finished = true; play.waiting = false;
    api().pause();
    const a = Coach.analyse(tokens), s = songStore();
    const r = Coach.result(a, s.rate);
    if (a.score != null && a.count >= tokens.length / 2) s.best = Math.max(s.best || 0, a.score);
    s.rate = r.rate;
    remember();
    drawSteps();
    $("acResultText").textContent = r.text;
    $("acResultWeak").hidden = !a.weak;
    if (a.weak) {
      $("acResultWeak").textContent = `Practicar ${C.nameOf(a.weak.chord)}`;
      $("acResultWeak").onclick = () => openChords(chords.findIndex(c => C.same(c.chord, a.weak.chord)));
    }
    $("acResult").hidden = false;
    say(r.text);
  }

  /* ---------- Pantallas ---------- */
  function show(name) {
    if (screen === "play" && name !== "play") { api().pause(); play = null; }
    Voice.stop();
    screen = name;
    $("acoustic").dataset.screen = name;
    ["home", "tune", "chords", "play"].forEach(s => { $(`ac-${s}`).hidden = s !== name; });
    $("acBack").textContent = name === "home" ? "✕" : "←";
    $("acBack").setAttribute("aria-label", name === "home" ? "Cerrar" : "Volver a los pasos");
  }

  function home(greet) {
    show("home");
    drawSteps();
    if (greet) say(chords.length ? Coach.welcome($("acTitle").textContent, chords.map(c => c.chord), capo) : "No encontré acordes en esta canción: sus pistas no traen guitarra ni piano.");
  }

  function back() {
    if (screen === "home") close(); else home(false);
  }

  function frame() {
    if (!open) return;
    if (screen === "play" && play) {
      paint(false);
      const last = tokens[tokens.length - 1];
      if (last && !play.finished && api().isPlaying() && (songTime() > last.b + END_S || api().position() > api().duration() - 0.15)) finish();
    }
    frameId = requestAnimationFrame(frame);
  }

  async function keepAwake(on) {
    if (!on) { wakeLock?.release().catch(() => {}); wakeLock = null; return; }
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { wakeLock = null; }
  }

  async function openAcoustic() {
    if (open || !api().allTracks().length) return;
    open = true;
    songId = window.Library.currentId?.() || null;
    const p = api();
    saved = { rate: p.rate(), source: p.source() };
    p.pause();
    p.setSourceMode(p.hasAudio() ? "audio" : "notes");
    p.audioContext();
    $("acTitle").textContent = $("title")?.value || "esta canción";
    $("acArtist").textContent = $("artist")?.value || "";
    $("acoustic").hidden = false;
    tuner = null; lesson = null; play = null;
    syllables = [];
    try {
      const res = songId && await fetch(`/api/songs/${songId}/lyrics`);
      if (res?.ok) syllables = await res.json();
    } catch {}
    if (!open) return;
    syncVoice(); syncMic();
    build();
    home(true);
    keepAwake(true);
    frameId = requestAnimationFrame(frame);
    $("acStepTune").focus();
  }

  function close() {
    open = false;
    cancelAnimationFrame(frameId);
    Voice.stop();
    closeMic();
    keepAwake(false);
    remember();
    const p = api();
    p.pause();
    p.setRate(Math.round(saved.rate * 100));
    p.setSourceMode(saved.source);
    play = null;
    $("acoustic").hidden = true;
    $("acousticOpen").focus();
  }

  function onKey(ev) {
    if (!open) return;
    if (ev.key === "Escape") { ev.preventDefault(); back(); return; }
    if (ev.key === " " && screen === "play" && !/^(BUTTON|SELECT|INPUT)$/.test(ev.target.tagName)) { ev.preventDefault(); toggle(); }
  }

  function init() {
    $("acousticOpen").addEventListener("click", openAcoustic);
    $("acBack").addEventListener("click", back);
    $("acVoice").addEventListener("click", () => { Voice.setOn(!Voice.isOn()); syncVoice(); if (Voice.isOn()) Voice.say(lastSaid); });
    $("acRepeat").addEventListener("click", () => say(lastSaid));
    document.querySelectorAll("[data-ac-level]").forEach(b => b.addEventListener("click", () => { store.level = b.dataset.acLevel; remember(); build(); home(false); }));
    $("acCapoOn").addEventListener("change", () => { store.capo = $("acCapoOn").checked; remember(); build(); });
    $("acStepTune").addEventListener("click", openTuner);
    $("acStepChords").addEventListener("click", () => chords.length && openChords());
    $("acStepPlay").addEventListener("click", () => chords.length && openPlay());
    $("acTuneDone").addEventListener("click", () => chords.length && openChords());
    $("acHear").addEventListener("click", () => { Voice.stop(); strum(lesson.chord); });
    $("acNextChord").addEventListener("click", () => { if (lesson.index + 1 < chords.length) showChord(lesson.index + 1); else openPlay(); });
    $("acEditReset").addEventListener("click", () => { songStore().edits = {}; remember(); build(); showChord(0); });
    $("acMicOn").addEventListener("click", () => { if (mic) { closeMic(); syncMic(); } else openMic(); });
    $("acMic").addEventListener("change", () => openMic($("acMic").value));
    $("acPlay").addEventListener("click", toggle);
    $("acRate").addEventListener("input", () => { $("acRateText").textContent = `${$("acRate").value} %`; });
    $("acRate").addEventListener("change", () => { setRate(Number($("acRate").value)); remember(); });
    $("acWait").addEventListener("change", () => { store.wait = $("acWait").checked; remember(); if (store.wait && !mic) openMic(); });
    $("acCall").addEventListener("change", () => { store.call = $("acCall").checked; remember(); });
    $("acAgain").addEventListener("click", openPlay);
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", () => { if (open && document.visibilityState === "visible") keepAwake(true); });
    window.speechSynthesis?.addEventListener?.("voiceschanged", syncVoice);
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return { isOpen: () => open, back, close, voiceReady: syncVoice };
})();
