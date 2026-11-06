/* Grabar en "Aprende la canción": video MP4 con la cámara, el audio que se elija y, si se quiere, el juego encima. */
window.Recorder = (() => {
  const $ = (id) => document.getElementById(id);
  const SYSTEM_AUDIO = "system";
  const MP4_TYPES = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4"];
  const VIDEO_BITS = 8000000;
  const AUDIO_BITS = 192000;
  const FPS = 30;
  const HORIZONTAL = { w: 1920, h: 1080 };
  const VERTICAL = { w: 1080, h: 1920 };
  const CHUNK_MS = 1000;
  const CLEAN_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  const CLIP = 0.98;
  const CLIP_HOLD_MS = 2000;
  const MAX_DELAY_S = 1;
  const STRIP_SHADE = 0.55;
  const METER_FLOOR_DB = -48;  // lo que queda a la izquierda del medidor
  const PEAK_HOLD_MS = 1500;
  const CHANNELS = ["Input", "Song", "Mix"];

  let camera = null;
  let audio = null;
  let recorder = null;
  let mix = null;
  let clipAt = 0;
  let clipText = "";
  let composite = null;        // lienzo donde se arma el video cuando hay recorte o algo encima
  let frameId = 0;
  let startedAt = 0;

  const say = (text) => { $("lnRecMsg").textContent = text; };
  const mp4Type = () => MP4_TYPES.find(t => window.MediaRecorder?.isTypeSupported(t));
  const isOn = () => Boolean(camera);
  const isRecording = () => recorder?.state === "recording";
  const overlay = () => $("lnRecOverlay").value;
  const withGame = () => overlay() === "game" || overlay() === "both";
  const withTab = () => overlay() === "tab" || overlay() === "both";

  async function fillDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const fill = (box, kind, fallback, extra = []) => {
      const selected = box.value;
      const found = devices.filter(d => d.kind === kind).map((d, i) => new Option(d.label || `${fallback} ${i + 1}`, d.deviceId));
      box.replaceChildren(...found, ...extra);
      if ([...box.options].some(o => o.value === selected)) box.value = selected;
    };
    fill($("lnRecCamera"), "videoinput", "Cámara");
    fill($("lnRecAudio"), "audioinput", "Entrada", [new Option("Lo que suena en el PC", SYSTEM_AUDIO)]);
  }

  /* Windows solo entrega el sonido del PC al compartir la pantalla; la imagen de esa pantalla no se usa */
  async function openAudio() {
    const choice = $("lnRecAudio").value;
    if (choice !== SYSTEM_AUDIO) {
      return navigator.mediaDevices.getUserMedia({
        audio: { ...CLEAN_AUDIO, deviceId: choice ? { exact: choice } : undefined },
      });
    }
    const shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: CLEAN_AUDIO });
    shared.getVideoTracks().forEach(t => t.stop());
    if (shared.getAudioTracks().length) return new MediaStream(shared.getAudioTracks());
    throw new Error("Al compartir, elige Toda la pantalla y activa el audio del sistema.");
  }

  /* La canción no pasa por la interfaz: se toma de la página y se mezcla con la entrada.
     Se retrasa lo que tarda en llegar a tus oídos y lo que tarda tu instrumento en entrar, para que
     queden juntos como los oíste. Con el sonido del PC la canción ya viene incluida. */
  function startMix() {
    const preview = window.Preview.learn;
    const ctx = preview.audioContext();
    const input = ctx.createMediaStreamSource(audio);
    const inputGain = ctx.createGain();
    inputGain.channelCount = 1;                 // una entrada de instrumento suele llegar por un solo lado
    inputGain.channelCountMode = "explicit";
    const songGain = ctx.createGain();
    const delay = ctx.createDelay(MAX_DELAY_S);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.003; limiter.release.value = 0.1;
    const out = ctx.createMediaStreamDestination();
    // La suma pasa por un nodo propio para medirla antes del limitador: ahí se ve si la mezcla satura
    const bus = ctx.createGain();
    const raw = ctx.createAnalyser(), level = ctx.createAnalyser(), songLevel = ctx.createAnalyser(), mixLevel = ctx.createAnalyser();
    input.connect(raw); input.connect(inputGain);
    inputGain.connect(level); inputGain.connect(bus);
    const song = $("lnRecAudio").value === SYSTEM_AUDIO ? null : preview.songOutput();
    if (song) {
      const inputLatency = audio.getAudioTracks()[0]?.getSettings().latency || 0;
      delay.delayTime.value = Math.min(MAX_DELAY_S, (ctx.outputLatency || 0) + ctx.baseLatency + inputLatency);
      song.connect(songGain); songGain.connect(songLevel); songGain.connect(delay); delay.connect(bus);
    }
    bus.connect(mixLevel); bus.connect(limiter);
    limiter.connect(out);
    mix = {
      song, songGain, inputGain, raw, level, out,
      meters: { Input: level, Song: songLevel, Mix: mixLevel },
      nodes: [input, inputGain, songGain, delay, bus, limiter, raw, level, songLevel, mixLevel],
      samples: new Float32Array(raw.fftSize),
    };
    $("lnRecChanSong").classList.toggle("off", !song);
    CHANNELS.forEach(resetClip);
    applyVolumes();
    ctx.resume().catch(() => {});
  }

  function applyVolumes() {
    if (!mix) return;
    mix.inputGain.gain.value = Number($("lnRecInputVol").value) / 100;
    mix.songGain.gain.value = Number($("lnRecSongVol").value) / 100;
  }

  function peak(analyser) {
    analyser.getFloatTimeDomainData(mix.samples);
    return mix.samples.reduce((top, s) => Math.max(top, Math.abs(s)), 0);
  }

  /* La onda de lo que entra, como al probar un micrófono */
  function drawWave(samples, clipping) {
    const canvas = $("lnRecWave");
    const g = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "rgba(255,255,255,.14)";
    g.fillRect(0, H / 2, W, 1);
    g.strokeStyle = clipping ? "#ff5a4f" : "#7cf29a";
    g.lineWidth = 1.5;
    g.beginPath();
    const step = samples.length / W;
    for (let x = 0; x < W; x++) {
      const y = H / 2 - Math.max(-1, Math.min(1, samples[Math.floor(x * step)])) * (H / 2 - 1);
      if (x) g.lineTo(x, y); else g.moveTo(x, y);
    }
    g.stroke();
  }

  const toDb = (value) => value > 0 ? 20 * Math.log10(value) : -Infinity;
  const meterSpot = (db) => Math.max(0, Math.min(1, (db - METER_FLOOR_DB) / -METER_FLOOR_DB));
  const peaks = {};

  /* Como en una consola: la luz de CLIP se queda prendida hasta que la borres */
  function resetClip(name) {
    peaks[name] = { db: -Infinity, at: 0 };
    $(`lnRec${name}Led`).classList.remove("on");
  }

  function showMeter(name, value) {
    const db = toDb(value), now = performance.now();
    const held = peaks[name] || (peaks[name] = { db: -Infinity, at: 0 });
    if (db >= held.db || now - held.at > PEAK_HOLD_MS) { held.db = db; held.at = now; }
    const meter = $(`lnRec${name}Vu`);
    meter.style.setProperty("--level", String(meterSpot(db)));
    meter.style.setProperty("--peak", String(meterSpot(held.db)));
    $(`lnRec${name}Db`).textContent = held.db === -Infinity ? "−∞ dB" : `${held.db.toFixed(1)} dB`;
    if (value >= CLIP) $(`lnRec${name}Led`).classList.add("on");
  }

  /* Si satura antes del volumen, es la perilla de la interfaz; si después, el volumen de aquí */
  function showLevel() {
    const before = peak(mix.raw);
    const levels = Object.fromEntries(CHANNELS.map(name => [name, peak(mix.meters[name])]));
    if (before >= CLIP) { clipAt = performance.now(); clipText = "Tu interfaz satura: baja la perilla de ganancia de esa entrada."; }
    else if (levels.Input >= CLIP) { clipAt = performance.now(); clipText = "Satura: baja el volumen de tu instrumento."; }
    else if (levels.Song >= CLIP) { clipAt = performance.now(); clipText = "Satura la canción: baja su volumen."; }
    else if (levels.Mix >= CLIP) { clipAt = performance.now(); clipText = "Juntos saturan: baja un poco los dos. El video no se rompe, pero se aplasta."; }
    CHANNELS.forEach(name => showMeter(name, levels[name]));
    const clipping = performance.now() - clipAt < CLIP_HOLD_MS;
    $("lnRecClip").textContent = clipping ? clipText : "";
    peak(mix.level);   // la onda es la de tu instrumento: mix.samples quedó con la mezcla
    drawWave(mix.samples, levels.Input >= CLIP || before >= CLIP);
  }

  /* La cámara llena el cuadro; el juego cabe entero encima, y la tablatura va abajo a todo lo ancho */
  function drawComposite() {
    const video = $("lnCam");
    if (!composite || !video.videoWidth) return;
    const g = composite.getContext("2d");
    const W = composite.width, H = composite.height;
    const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
    const w = video.videoWidth * scale, h = video.videoHeight * scale;
    g.globalAlpha = 1;
    g.drawImage(video, (W - w) / 2, (H - h) / 2, w, h);
    const alpha = Number($("lnRecAlpha").value) / 100;
    const strip = $("lnTabCanvas");
    let bottom = H;
    if (withTab() && strip.width && strip.offsetParent) {
      const stripH = W * strip.height / strip.width;
      g.globalAlpha = alpha * STRIP_SHADE;
      g.fillStyle = "#050709";
      g.fillRect(0, H - stripH, W, stripH);
      g.globalAlpha = alpha;
      g.drawImage(strip, 0, H - stripH, W, stripH);
      bottom = H - stripH;
    }
    const game = $("lnCanvas");
    if (withGame() && game.width) {
      const fitScale = Math.min(W / game.width, bottom / game.height);
      const gw = game.width * fitScale, gh = game.height * fitScale;
      // Con la cámara de fondo, el juego ya la trae: se pone entero
      g.globalAlpha = window.Learn.cameraBehind() ? 1 : alpha;
      g.drawImage(game, (W - gw) / 2, bottom - gh, gw, gh);
    }
    g.globalAlpha = 1;
  }

  function clock(seconds) {
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  }

  function frame() {
    frameId = requestAnimationFrame(frame);
    drawComposite();
    if (mix) showLevel();
    if (isRecording()) $("lnRecTime").textContent = `● ${clock((performance.now() - startedAt) / 1000)}`;
  }

  /* La tablatura solo se puede poner en el video si se está viendo */
  function syncOverlayUi() {
    if (withTab()) window.Learn.showTabStrip(true);
    $("lnRecAlphaRow").hidden = overlay() === "none";
  }

  function applyFormat() {
    syncOverlayUi();
    const isVertical = $("lnRecFormat").value === "vertical";
    $("lnCam").classList.toggle("vertical", isVertical);
    if (!isVertical && overlay() === "none") { composite = null; return; }
    const size = isVertical ? VERTICAL : HORIZONTAL;
    composite = document.createElement("canvas");
    composite.width = size.w;
    composite.height = size.h;
  }

  function render() {
    const on = isOn(), recording = isRecording();
    $("lnRecToggle").textContent = !on ? "Encender cámara" : recording ? "Detener y guardar" : "Grabar";
    $("lnRecOff").hidden = !on || recording;
    $("lnCamBox").hidden = !on;
    $("lnRecMeters").hidden = !on;
    $("lnRecWave").hidden = !on;
    $("lnRecTime").hidden = !recording;
    ["lnRecCamera", "lnRecAudio", "lnRecFormat", "lnRecOverlay"].forEach(id => { $(id).disabled = recording; });
  }

  function releaseStreams() {
    [camera, audio].forEach(stream => stream?.getTracks().forEach(t => t.stop()));
    camera = null;
    audio = null;
    // El contexto es el de la canción: se desconecta lo propio y no se cierra
    if (mix) {
      mix.song?.disconnect(mix.songGain);
      mix.nodes.forEach(node => node.disconnect());
      mix.out.stream.getTracks().forEach(t => t.stop());
    }
    mix = null;
    $("lnRecClip").textContent = "";
    $("lnCam").srcObject = null;
  }

  function turnOff() {
    window.Learn.cameraOff();
    cancelAnimationFrame(frameId);
    releaseStreams();
    composite = null;
    render();
  }

  function deviceError(e) {
    if (e.name === "NotAllowedError") return "El navegador no tiene permiso. Puedes dárselo en el candado de la barra de direcciones.";
    if (e.name === "NotFoundError") return "No encontré esa cámara o esa entrada de audio.";
    if (e.name === "NotReadableError") return "Otro programa está usando la cámara o la entrada de audio. Ciérralo e intenta de nuevo.";
    return e.message;
  }

  async function turnOn() {
    if (!mp4Type()) { say("Este navegador no graba en MP4. Actualiza Chrome e intenta de nuevo."); return; }
    say("");
    try {
      const device = $("lnRecCamera").value;
      camera = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: device ? { exact: device } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: FPS } },
      });
      audio = await openAudio();
      camera.getTracks().concat(audio.getTracks()).forEach(track => {
        track.addEventListener("ended", () => { stop(); turnOff(); say("Se desconectó la cámara o el audio."); });
      });
      $("lnCam").srcObject = camera;
      await $("lnCam").play();
      applyFormat();
      startMix();
      await fillDevices();
      frame();
    } catch (e) {
      turnOff();
      say(deviceError(e));
    }
    render();
  }

  function fileName() {
    const clean = (s) => s.replace(/[<>:"/\\|?*]/g, "").trim();
    const parts = [$("artist").value, $("title").value].map(clean).filter(Boolean);
    return `${parts.join(" - ") || "Video"}.mp4`;
  }

  function save(chunks, type) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(chunks, { type }));
    link.download = fileName();
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    say(`Video guardado en tu carpeta de descargas: ${link.download}`);
  }

  function start() {
    const type = mp4Type();
    const fromCanvas = Boolean(composite);
    const video = fromCanvas ? composite.captureStream(FPS).getVideoTracks() : camera.getVideoTracks();
    const stream = new MediaStream([...video, ...mix.out.stream.getAudioTracks()]);
    const chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: AUDIO_BITS });
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      if (fromCanvas) video.forEach(t => t.stop());
      save(chunks, type);
      render();
    };
    recorder.onerror = () => say("La grabación falló. Lo grabado hasta ahora se guarda.");
    recorder.start(CHUNK_MS);
    startedAt = performance.now();
    say("");
  }

  function stop() {
    if (isRecording()) recorder.stop();
  }

  /* Si se cierra la pantalla grabando, el video se guarda igual */
  function shutdown() {
    stop();
    turnOff();
  }

  async function restart() {
    if (!isOn()) return;
    turnOff();
    await turnOn();
  }

  function init() {
    $("lnRecBox").addEventListener("toggle", () => {
      if ($("lnRecBox").open) fillDevices().catch(() => {});
    });
    $("lnRecToggle").addEventListener("click", () => {
      if (!isOn()) { turnOn(); return; }
      isRecording() ? stop() : start();
      render();
    });
    $("lnRecOff").addEventListener("click", turnOff);
    $("lnRecHide").addEventListener("click", () => { $("lnRecBox").open = false; });
    $("lnCamTab").addEventListener("click", () => {
      const hidden = $("lnCamBox").classList.toggle("collapsed");
      $("lnCamTab").textContent = hidden ? "◂ Cámara" : "Ocultar ▸";
      $("lnCamTab").setAttribute("aria-expanded", String(!hidden));
    });
    $("lnRecCamera").addEventListener("change", restart);
    $("lnRecAudio").addEventListener("change", restart);
    ["lnRecFormat", "lnRecOverlay"].forEach(id => $(id).addEventListener("change", () => {
      if (isOn()) applyFormat(); else syncOverlayUi();
    }));
    ["lnRecInputVol", "lnRecSongVol"].forEach(id => $(id).addEventListener("input", applyVolumes));
    CHANNELS.forEach(name => $(`lnRec${name}Led`).addEventListener("click", () => resetClip(name)));
    syncOverlayUi();
    render();
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return { shutdown, turnOn, isOn };
})();
