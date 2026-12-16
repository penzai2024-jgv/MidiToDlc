/* Teclado MIDI como instrumento de "Aprende la canción": oye todas las teclas de los teclados conectados,
   las hace sonar con un instrumento del banco y avisa a learn.js para calificarlas. */
window.MidiKeys = (() => {
  const CHANNEL = 0;
  const MODULATION_CC = 1, VOLUME_CC = 7, SUSTAIN_CC = 64;
  const NOTE_OFF = 0x80, NOTE_ON = 0x90, CONTROL = 0xb0, PITCH_BEND = 0xe0;
  const OCTAVE = 12;
  const SPAN = 24, HOME = 48;  // un teclado de 25 teclas: de Do a Do, sin mover su octava
  const MAX_OCTAVES = 4, TOP_NOTE = 127;
  const LOWEST_KEY = "midiToDlc.keysLowest";
  // Para que se oiga encima de la canción: más salida, y una tecla suave no suena casi muda
  const LIVE_GAIN = 3.2, VELOCITY = [76, 120];
  const SHAPER_RANGE = 8, SHAPER_POINTS = 4097, CLEAN_PEAK = 0.6;   // hasta ahí no cambia nada; más fuerte, se redondea
  const CHECK_MS = 300, SILENT_PEAK = 0.0001;
  const TONE_LEVEL = 0.18, TONE_RELEASE_S = 0.08;

  let access = null;
  let synth = null, synthLoading = null;
  let gain = null;
  let handlers = null;         // { onPress, onRelease, onChange } mientras está abierto
  let held = new Map();        // tecla → nota que suena (la octava pudo cambiar con la tecla abajo)
  let shift = 0;
  let lowest = readLowest() ?? HOME;   // la nota que manda la primera tecla; cambia con los botones de octava del teclado
  let calibrating = null;      // espera la primera tecla para saber en qué octava está el teclado
  let volume = 1;
  let audio = null;            // el contexto de audio donde suena
  let meter = null;            // mide la salida del teclado, para saber si de verdad suena
  let checked = false;
  let useTones = true;         // tonos simples mientras carga el banco, o si el banco no da sonido
  const tones = new Map();     // nota → oscilador que suena
  let known = "";              // los teclados conectados la última vez que se miró
  let sound = null;
  let shown = "";

  const supported = () => !!navigator.requestMIDIAccess && !document.documentElement.classList.contains("offline-app");
  const isOpen = () => !!handlers;
  const names = () => access ? [...new Set([...access.inputs.values()].filter(i => i.state === "connected").map(i => i.name))] : [];

  function readLowest() {
    try {
      const saved = localStorage.getItem(LOWEST_KEY);
      return saved == null ? null : Number(saved);
    } catch { return null; }
  }
  const calibrated = () => readLowest() != null;

  /* La siguiente tecla es la primera de la izquierda. done(transpuesto); con null se cancela */
  function calibrate(done) { calibrating = done; }

  function applyCalibration(key) {
    const done = calibrating;
    calibrating = null;
    const from = lowest + shift;   // la pantalla se queda donde está: lo que cambia es qué tecla es cuál
    lowest = key;
    shift = from - lowest;
    try { localStorage.setItem(LOWEST_KEY, String(key)); } catch {}
    // La primera tecla es un Do: si manda otra nota, el teclado está transpuesto y shift ya lo corrige
    done(key % OCTAVE !== 0);
  }

  /* Si el permiso ya está dado se puede abrir sin preguntar */
  async function granted() {
    try { return (await navigator.permissions.query({ name: "midi" })).state === "granted"; } catch { return false; }
  }

  /* En Windows un teclado solo lo puede usar un programa a la vez: se anota cuáles no se dejaron abrir */
  let busy = new Set();
  async function bind() {
    const taken = new Set();
    await Promise.all([...access.inputs.values()].filter(i => i.state === "connected").map(async input => {
      input.onmidimessage = onMessage;
      try { await input.open(); } catch { taken.add(input.name); }
    }));
    busy = taken;
  }

  function onMessage(ev) {
    if (!handlers) return;
    const [status, a, b] = ev.data;
    const kind = status & 0xf0;
    if (kind === NOTE_ON && b > 0) press(a, b, ev.timeStamp);
    else if (kind === NOTE_OFF || kind === NOTE_ON) release(a);
    else if (kind === CONTROL && a === VOLUME_CC) handlers.onVolume?.(b / 127);
    else if (kind === CONTROL && a === SUSTAIN_CC && sound?.live?.mono) return;   // el pedal dejaría sonando varias notas a la vez
    else if (kind === CONTROL && (a === SUSTAIN_CC || a === MODULATION_CC)) synth?.controllerChange(CHANNEL, a, b);
    else if (kind === PITCH_BEND) synth?.pitchWheel(CHANNEL, (b << 7) | a);
  }

  function press(key, velocity, timeStamp) {
    if (held.has(key)) release(key);
    if (calibrating) applyCalibration(key);
    const pitch = key + shift;
    if (pitch < 0 || pitch > 127) return;
    while (key < lowest) lowest -= OCTAVE;
    while (key > lowest + SPAN) lowest += OCTAVE;
    if (range().join() !== shown) { shown = range().join(); handlers.onRange?.(); }
    if (sound?.live?.mono) held.forEach(soundOff);
    held.set(key, pitch);
    soundOn(pitch, velocity);
    handlers.onPress(pitch, [...held.values()], Math.max(0, performance.now() - timeStamp) / 1000);
  }

  function release(key) {
    const pitch = held.get(key);
    if (pitch == null) return;
    held.delete(key);
    soundOff(pitch);
    handlers?.onRelease([...held.values()]);
  }

  function soundOn(pitch, velocity) {
    if (!gain) return;
    if (audio.state !== "running") audio.resume();
    if (useTones) { toneOn(pitch); return; }
    const [softest, loudest] = sound?.live?.velocity || VELOCITY;
    synth.noteOn(CHANNEL, pitch, Math.round(softest + (loudest - softest) * velocity / 127));
    if (!checked) { checked = true; setTimeout(() => checkSound(pitch), CHECK_MS); }
  }

  function soundOff(pitch) {
    toneOff(pitch);
    synth?.noteOff(CHANNEL, pitch);
  }

  /* Con la primera tecla se comprueba que el banco suena; si no, se sigue con tonos simples */
  function checkSound(pitch) {
    if (![...held.values()].includes(pitch) || audio.state !== "running") { checked = false; return; }
    const wave = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(wave);
    if (volume > 0 && wave.every(v => Math.abs(v) < SILENT_PEAK)) {
      useTones = true;
      held.forEach(p => toneOn(p));
    }
  }

  function toneOn(pitch) {
    toneOff(pitch);
    const osc = audio.createOscillator(), level = audio.createGain();
    osc.type = "triangle";
    osc.frequency.value = 440 * 2 ** ((pitch - 69) / OCTAVE);
    level.gain.value = 0;
    level.gain.setTargetAtTime(TONE_LEVEL, audio.currentTime, 0.005);
    osc.connect(level); level.connect(gain);
    osc.start();
    tones.set(pitch, { osc, level });
  }

  function toneOff(pitch) {
    const tone = tones.get(pitch);
    if (!tone) return;
    tones.delete(pitch);
    tone.level.gain.setTargetAtTime(0, audio.currentTime, TONE_RELEASE_S / 3);
    tone.osc.stop(audio.currentTime + TONE_RELEASE_S * 2);
  }

  function silence() {
    held.clear();
    [...tones.keys()].forEach(toneOff);
    synth?.controllerChange(CHANNEL, SUSTAIN_CC, 0);
    synth?.stopAll(true);
  }

  async function loadSynth(ctx, out) {
    if (!synthLoading) synthLoading = window.Sampler.createLive(ctx, gain).catch(e => { synthLoading = null; throw e; });
    synth = await synthLoading;
    if (sound) window.Sampler.configureLive(synth, sound);
    [...tones.keys()].forEach(toneOff);
    useTones = false;
    checked = false;
  }

  /* Pide permiso, escucha los teclados (también los que se conecten después) y carga el sonido */
  async function open(ctx, out, on) {
    if (!supported()) throw new Error("Este navegador no recibe teclados MIDI. Usa Chrome o Edge en el PC.");
    access = access || await navigator.requestMIDIAccess();
    audio = ctx;
    if (!gain) {
      gain = ctx.createGain();
      const safety = ctx.createWaveShaper();   // sin retraso, a diferencia de un compresor
      safety.curve = safetyCurve();
      gain.connect(safety);
      safety.connect(out);
      meter = ctx.createAnalyser();
      gain.connect(meter);
      applyVolume();
    }
    handlers = on;
    access.onstatechange = async (ev) => {
      // Abrir una entrada también avisa aquí: solo interesa cuando se conecta o se quita un teclado
      const now = names().join();
      if (!handlers || ev.port.type !== "input" || now === known) return;
      known = now;
      await bind();
      if (!handlers) return;
      // Al desconectarlo, una tecla abajo nunca avisaría que se soltó
      if (!names().length) { silence(); handlers.onRelease([]); }
      handlers.onChange();
    };
    known = names().join();
    await bind();
    await loadSynth(ctx, out);
  }

  function close() {
    if (!handlers) return;
    handlers = null;
    calibrating = null;
    access.onstatechange = null;
    access.inputs.forEach(input => { input.onmidimessage = null; });
    silence();
  }

  function setSound(next) {
    sound = next;
    if (synth) { silence(); window.Sampler.configureLive(synth, sound); }
  }

  function applyVolume() {
    if (gain) gain.gain.value = volume * LIVE_GAIN / SHAPER_RANGE;
  }

  function safetyCurve() {
    const room = 1 - CLEAN_PEAK;
    return Float32Array.from({ length: SHAPER_POINTS }, (_, i) => {
      const x = (i / (SHAPER_POINTS - 1) * 2 - 1) * SHAPER_RANGE, size = Math.abs(x);
      return size <= CLEAN_PEAK ? x : Math.sign(x) * (CLEAN_PEAK + room * Math.tanh((size - CLEAN_PEAK) / room));
    });
  }
  function setVolume(percent) {
    volume = percent / 100;
    applyVolume();
  }

  /* Mueve el teclado las octavas que hagan falta para que le queden dentro todas las notas que se pueda */
  function fitTo(pitches) {
    let best = -1;
    shift = 0;
    for (let octaves = -MAX_OCTAVES; octaves <= MAX_OCTAVES; octaves++) {
      const from = HOME + octaves * OCTAVE;
      const inside = pitches.filter(p => p >= from && p <= from + SPAN).length;
      if (inside > best) { best = inside; shift = from - lowest; }
    }
  }

  /* Sube o baja el teclado respecto a la canción; false si ya no hay más notas hacia ese lado */
  function transpose(octaves) {
    const from = lowest + shift + octaves * OCTAVE;
    if (from < 0 || from + SPAN > TOP_NOTE) return false;
    shift += octaves * OCTAVE;
    return true;
  }

  /* Las notas que suenan en la primera y la última tecla, y en qué tecla se toca una nota que se sale */
  const range = () => [lowest + shift, lowest + shift + SPAN];
  function keyFor(pitch) {
    const [lo, hi] = range();
    while (pitch < lo) pitch += OCTAVE;
    while (pitch > hi) pitch -= OCTAVE;
    return pitch;
  }
  const heldPitches = () => [...held.values()];

  return { supported, granted, isOpen, names, busy: () => [...busy], open, close, setSound, setVolume, calibrated, calibrate, transpose, fitTo, range, keyFor, heldPitches, simpleSound: () => useTones };
})();
