/* Grabar en "Aprende la canción": video MP4 con la cámara, el audio que se elija y, si se quiere, el juego encima. */
window.Recorder = (() => {
  const $ = (id) => document.getElementById(id);
  const SYSTEM_AUDIO = "system";
  const PHONE = "phone";       // la cámara es el celular: aquí solo se graba la capa del juego
  const LAYER_TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"];   // con transparencia
  const LAYER_AUDIO_BITS = 128000;   // solo la canción: sirve para alinear
  const SOUND_KEY = "midiToDlc.phoneSound";   // de dónde sale el sonido del video con el celular
  const POLL_MS = 1000;
  const MP4_TYPES = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.4D0028,mp4a.40.2", "video/mp4"];
  const MP4_FALLBACK = "video/mp4;codecs=avc1.4D0028,mp4a.40.2";
  const VIDEO_BITS = 14000000;  // 1080p con movimiento: por debajo de ~12 Mbps se ven bloques
  const AUDIO_BITS = 256000;
  const SYNC_KEY = "midiToDlc.recSync.";   // + id de la cámara: cuánto se retrasa el audio para ir con su imagen
  const DEFAULT_SYNC_MS = 100;  // lo típico que tarda una cámara USB en entregar el cuadro
  const FPS = 30;
  const HORIZONTAL = { w: 1920, h: 1080 };
  const VERTICAL = { w: 1080, h: 1920 };
  // El celular no da abasto con 1080p (cámara + juego + mezcla a la vez): graba en 720p, que en redes se ve bien
  const PHONE_HORIZONTAL = { w: 1280, h: 720 };
  const PHONE_VERTICAL = { w: 720, h: 1280 };
  const PHONE_VIDEO_BITS = 6000000;
  const onPhone = () => matchMedia("(pointer: coarse)").matches;
  const videoBits = () => onPhone() ? PHONE_VIDEO_BITS : VIDEO_BITS;
  const CHUNK_MS = 1000;
  const CLEAN_AUDIO = { channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  const CLIP = 0.98;
  const CLIP_HOLD_MS = 2000;
  const LED_HOLD_MS = 3000;     // la luz CLIP se apaga sola: si sigue prendida, sigue saturando
  const MAX_DELAY_S = 1;
  const STRIP_SHADE = 0.55;
  const SAFETY_START = 0.85;   // desde aquí el seguro redondea los picos en vez de cortarlos
  const SAFETY_CEILING = 0.94; // y nunca pasa de aquí (−0,5 dB), con margen para el sobremuestreo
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
  let videoTrack = null;       // la pista del lienzo: se le pide un cuadro cada vez que la cámara entrega uno
  let camFrameId = 0;
  let phone = null;            // { song, out }: la canción que se graba con la capa para alinearla
  let layerId = "";            // la última capa grabada, ya guardada en el programa
  let layerDrawn = false;      // si en la capa salió algo (juego, tablatura o letra)
  let layerLive = false;       // si la capa trae tu instrumento tocado en vivo, además de la canción
  let usb = null;              // el celular por USB, con la cámara lista: { model }
  let usbStopping = null;      // la respuesta del celular al detener: trae con qué consultar su video
  let lastFrameAt = 0;         // cuándo se le pasó el último cuadro al video

  const say = (text) => { $("lnRecMsg").textContent = text; };
  const mp4Type = () => MP4_TYPES.find(t => window.MediaRecorder?.isTypeSupported(t));
  const isOn = () => Boolean(camera || phone);
  const phoneMode = () => $("lnRecCamera").value === PHONE;
  const layerType = () => LAYER_TYPES.find(t => window.MediaRecorder?.isTypeSupported(t));
  const isRecording = () => recorder?.state === "recording";
  const overlay = () => $("lnRecOverlay").value;
  const withGame = () => overlay() === "game" || overlay() === "both";
  const withTab = () => overlay() === "tab" || overlay() === "both";
  const withLyrics = () => $("lnRecLyrics").checked;
  const withCountIn = () => $("lnRecCount").checked;
  const LYRIC_SIZE = 0.034, LYRIC_TOP = 0.03;   // en proporción al ancho del video

  async function fillDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const fill = (box, kind, fallback, extra = []) => {
      const selected = box.value;
      const found = devices.filter(d => d.kind === kind).map((d, i) => new Option(window.AudioInput.cleanLabel(d.label) || `${fallback} ${i + 1}`, d.deviceId));
      box.replaceChildren(...found, ...extra);
      if ([...box.options].some(o => o.value === selected)) box.value = selected;
    };
    // En el celular se graba con su propia cámara: frontal o trasera. «Celular por USB» y «Lo que suena en el PC» son del PC
    if (TOUCH.matches) {
      const box = $("lnRecCamera"), selected = box.value || FRONT;
      box.replaceChildren(new Option("Cámara frontal", FRONT), new Option("Cámara trasera", BACK));
      box.value = selected === BACK ? BACK : FRONT;
      fill($("lnRecAudio"), "audioinput", "Micrófono");
      return;
    }
    fill($("lnRecCamera"), "videoinput", "Cámara", [new Option("Celular: grabas con su cámara y luego lo importas", PHONE)]);
    fill($("lnRecAudio"), "audioinput", "Entrada", [new Option("Lo que suena en el PC", SYSTEM_AUDIO)]);
  }

  /* La cámara pedida: en el celular por su lado (frontal/trasera), en el PC por el aparato elegido */
  const FRONT = "front", BACK = "back";
  function cameraWanted(device) {
    if (device === FRONT) return { facingMode: "user" };
    if (device === BACK) return { facingMode: { ideal: "environment" } };
    return { deviceId: device ? { exact: device } : undefined };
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
    // Sin compresor: una canción masterizada ya llega cerca de 0 dB, y sumarle el instrumento la pasaba.
    // Se baja la mezcla completa (Mezcla final) y un seguro suave redondea solo lo que aún se pase.
    const trim = ctx.createGain();
    const safety = ctx.createWaveShaper();
    safety.curve = softClipCurve();
    safety.oversample = "4x";
    const out = ctx.createMediaStreamDestination();
    // La suma pasa por un nodo propio para medirla antes del limitador: ahí se ve si la mezcla satura
    const bus = ctx.createGain();
    // La cámara entrega cada cuadro con retraso; el audio se retrasa lo mismo para que el golpe y el sonido coincidan
    const sync = ctx.createDelay(MAX_DELAY_S);
    // Lo que llega de la interfaz, por canal: la línea 2 viene sola por un lado y mezclada se vería a la mitad
    const split = ctx.createChannelSplitter(2);
    const raw = [ctx.createAnalyser(), ctx.createAnalyser()];
    const level = ctx.createAnalyser(), songLevel = ctx.createAnalyser(), mixLevel = ctx.createAnalyser();
    input.connect(split); raw.forEach((a, i) => split.connect(a, i)); input.connect(inputGain);
    inputGain.connect(level); inputGain.connect(bus);
    const song = $("lnRecAudio").value === SYSTEM_AUDIO ? null : preview.songOutput();
    if (song) {
      song.connect(songGain); songGain.connect(songLevel); songGain.connect(delay); delay.connect(bus);
    }
    bus.connect(sync); sync.connect(trim);
    trim.connect(mixLevel); trim.connect(safety);
    safety.connect(out);
    mix = {
      song, songGain, inputGain, trim, sync, raw, level, out,
      meters: { Input: level, Song: songLevel, Mix: mixLevel },
      nodes: [input, inputGain, songGain, delay, bus, sync, trim, safety, split, ...raw, level, songLevel, mixLevel],
      samples: new Float32Array(level.fftSize),
    };
    $("lnRecChanSong").classList.toggle("off", !song);
    CHANNELS.forEach(resetClip);
    applyVolumes();
    // Las latencias del contexto solo son reales cuando ya suena; y se suma el ajuste manual del micrófono
    ctx.resume().catch(() => {}).then(() => {
      if (!mix || !song) return;
      const inputLatency = audio?.getAudioTracks()[0]?.getSettings().latency || 0;
      const manual = (Number($("lnLatency")?.value) || 0) / 1000;
      delay.delayTime.value = Math.max(0, Math.min(MAX_DELAY_S, (ctx.outputLatency || 0) + ctx.baseLatency + inputLatency + manual));
    });
  }

  const syncKey = () => SYNC_KEY + ($("lnRecCamera").value || "default");
  function loadSync() {
    let ms = DEFAULT_SYNC_MS;
    try { const saved = localStorage.getItem(syncKey()); if (saved !== null) ms = Number(saved); } catch {}
    $("lnRecSync").value = String(ms);
    applySync();
  }
  function applySync() {
    const ms = Number($("lnRecSync").value);
    $("lnRecSyncText").textContent = `${ms} ms`;
    if (mix) mix.sync.delayTime.value = ms / 1000;
  }
  function saveSync() {
    applySync();
    try { localStorage.setItem(syncKey(), $("lnRecSync").value); } catch {}
  }

  /* Lineal hasta SAFETY_START; de ahí al techo se curva suave, como una cinta, en vez de cortar en seco */
  function softClipCurve() {
    const n = 4096, curve = new Float32Array(n), room = SAFETY_CEILING - SAFETY_START;
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1) * 2 - 1, a = Math.abs(x);
      const y = a <= SAFETY_START ? a : SAFETY_START + room * Math.tanh((a - SAFETY_START) / room);
      curve[i] = Math.sign(x) * y;
    }
    return curve;
  }

  const dbToGain = (db) => Math.pow(10, db / 20);

  function applyVolumes() {
    $("lnRecMixVolText").textContent = `${$("lnRecMixVol").value} dB`;
    if (!mix) return;
    mix.inputGain.gain.value = Number($("lnRecInputVol").value) / 100;
    mix.songGain.gain.value = Number($("lnRecSongVol").value) / 100;
    mix.trim.gain.value = dbToGain(Number($("lnRecMixVol").value));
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

  const rawPeak = () => Math.max(...mix.raw.map(peak));
  const ledAt = {};

  function resetClip(name) {
    peaks[name] = { db: -Infinity, at: 0 };
    ledAt[name] = 0;
    $(`lnRec${name}Led`).classList.remove("on");
  }

  /* clipped: si de verdad se dañó el sonido. Dentro del programa no se corta nada al pasar de 0 dB:
     solo cuenta lo que ya llega al máximo desde la interfaz y lo que sale en la mezcla final */
  function showMeter(name, value, clipped) {
    const db = toDb(value), now = performance.now();
    const held = peaks[name] || (peaks[name] = { db: -Infinity, at: 0 });
    if (db >= held.db || now - held.at > PEAK_HOLD_MS) { held.db = db; held.at = now; }
    const meter = $(`lnRec${name}Vu`);
    meter.style.setProperty("--level", String(meterSpot(db)));
    meter.style.setProperty("--peak", String(meterSpot(held.db)));
    $(`lnRec${name}Db`).textContent = held.db === -Infinity ? "−∞ dB" : `${held.db.toFixed(1)} dB`;
    if (clipped) ledAt[name] = now;
    $(`lnRec${name}Led`).classList.toggle("on", now - (ledAt[name] || 0) < LED_HOLD_MS);
  }

  /* Si satura antes del volumen, es la perilla de la interfaz; si después, el volumen de aquí */
  function showLevel() {
    const before = rawPeak();
    const levels = Object.fromEntries(CHANNELS.map(name => [name, peak(mix.meters[name])]));
    if (before >= CLIP) { clipAt = performance.now(); clipText = "La entrada ya llega al máximo antes de la app: baja la perilla de ganancia de la interfaz o el nivel de esa entrada en Windows (Configuración › Sonido › Entrada › Volumen)."; }
    else if (levels.Mix >= CLIP) { clipAt = performance.now(); clipText = "La mezcla se pasa de 0 dB: baja Mezcla final."; }
    const clipped = { Input: before >= CLIP, Song: false, Mix: levels.Mix >= CLIP };
    CHANNELS.forEach(name => showMeter(name, levels[name], clipped[name]));
    const clipping = performance.now() - clipAt < CLIP_HOLD_MS;
    $("lnRecClip").textContent = clipping ? clipText : "";
    peak(mix.level);   // la onda es la de tu instrumento: mix.samples quedó con la mezcla
    drawWave(mix.samples, before >= CLIP);
  }

  /* La cámara llena el cuadro; el juego cabe entero encima, y la tablatura va abajo a todo lo ancho */
  function drawComposite() {
    const video = $("lnCam");
    if (!composite || (!phone && !video.videoWidth)) return;
    const g = composite.getContext("2d");
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    const W = composite.width, H = composite.height;
    g.globalAlpha = 1;
    if (phone) g.clearRect(0, 0, W, H);
    else {
      const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
      const w = video.videoWidth * scale, h = video.videoHeight * scale;
      g.drawImage(video, (W - w) / 2, (H - h) / 2, w, h);
    }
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
      layerDrawn = true;
    }
    const game = $("lnCanvas");
    if (withGame() && game.width) {
      const fitScale = Math.min(W / game.width, bottom / game.height);
      const gw = game.width * fitScale, gh = game.height * fitScale;
      // Con la cámara de fondo, el juego ya la trae: se pone entero
      g.globalAlpha = window.Learn.cameraBehind() && !phone ? 1 : alpha;
      g.drawImage(game, (W - gw) / 2, bottom - gh, gw, gh);
      layerDrawn = true;
    }
    g.globalAlpha = 1;
    if (withLyrics()) drawLyrics(g, W);
  }

  /* La letra arriba, como se ve en pantalla: lo ya cantado en morado y la línea siguiente más tenue */
  function drawLyrics(g, W) {
    if ($("lnLyrics").hidden) return;
    const size = Math.round(W * LYRIC_SIZE);
    const line = (spans, y, px, weight, colorOf) => {
      if (spans.some(s => s.textContent.trim())) layerDrawn = true;
      g.font = `${weight} ${px}px ${getComputedStyle(document.documentElement).getPropertyValue("--display").trim() || "sans-serif"}`;
      const widths = spans.map(s => g.measureText(s.textContent).width);
      let x = (W - widths.reduce((a, b) => a + b, 0)) / 2;
      g.textBaseline = "top"; g.lineJoin = "round";
      g.lineWidth = Math.max(3, px * 0.16);
      g.strokeStyle = "rgba(5,7,9,.9)";
      spans.forEach((s, i) => {
        g.strokeText(s.textContent, x, y);
        g.fillStyle = colorOf(s);
        g.fillText(s.textContent, x, y);
        x += widths[i];
      });
    };
    const top = Math.round(W * LYRIC_TOP);
    line([...$("lnLyricNow").children], top, size, 700, s => s.classList.contains("sung") ? "#cfb6ff" : "#ffffff");
    line([...$("lnLyricNext").children], top + size * 1.3, Math.round(size * 0.62), 600, () => "rgba(255,255,255,.6)");
  }

  function clock(seconds) {
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  }

  function pushFrame() {
    // En el celular el video armado solo hace falta al grabar o probar; antes basta con la vista previa
    if (onPhone() && !isRecording()) return;
    drawComposite();
    videoTrack?.requestFrame?.();
    lastFrameAt = performance.now();
  }

  /* Cada cuadro del video sale cuando la cámara entrega uno, no cuando refresca la pantalla: sin saltos */
  function onCameraFrame() {
    camFrameId = $("lnCam").requestVideoFrameCallback(onCameraFrame);
    pushFrame();
  }

  const followsCamera = () => Boolean($("lnCam").requestVideoFrameCallback);

  function frame() {
    frameId = requestAnimationFrame(frame);
    // Si la cámara no avisa (su recuadro está oculto, por ejemplo), se toma un cuadro al ritmo del video
    if (performance.now() - lastFrameAt >= 1000 / FPS - 2) pushFrame();
    if (mix) showLevel();
    if (isRecording()) $("lnRecTime").textContent = `● ${clock((performance.now() - startedAt) / 1000)}`;
  }

  /* La tablatura solo se puede poner en el video si se está viendo */
  function syncOverlayUi() {
    const cameraOnly = $("lnRecOverlay").querySelector('option[value="none"]');
    cameraOnly.hidden = cameraOnly.disabled = phoneMode();
    if (phoneMode() && overlay() === "none") $("lnRecOverlay").value = "tab";
    if (withTab()) window.Learn.showTabStrip(true);
    $("lnRecAlphaRow").hidden = overlay() === "none";
  }

  function applyFormat() {
    syncOverlayUi();
    const isVertical = $("lnRecFormat").value === "vertical";
    const cam = $("lnCam");
    if (!onPhone() && isVertical && cam.videoWidth && cam.videoHeight < 1440) say("La cámara da " + cam.videoHeight + "p: en vertical el video se agranda y pierde nitidez.");
    $("lnCam").classList.toggle("vertical", isVertical);
    if (!phone && !isVertical && overlay() === "none" && !withLyrics()) { composite = null; return; }
    const size = onPhone() ? (isVertical ? PHONE_VERTICAL : PHONE_HORIZONTAL) : (isVertical ? VERTICAL : HORIZONTAL);
    composite = document.createElement("canvas");
    composite.width = size.w;
    composite.height = size.h;
  }

  function render() {
    const on = isOn(), recording = isRecording();
    $("lnRecToggle").textContent = !on ? (phoneMode() ? "Preparar" : "Encender cámara") : recording ? (phone ? "Detener" : "Detener y guardar") : "Grabar";
    $("lnRecOff").hidden = !on || recording;
    $("lnRecOff").textContent = phone ? "Salir del modo celular" : "Apagar cámara";
    $("lnRecTest").hidden = !on || recording;
    $("lnRecTest").disabled = testing;
    if (!on) $("lnRecTestBox").hidden = true;
    $("lnCamBox").hidden = !on || Boolean(phone);
    $("lnRecPreview").hidden = !on || Boolean(phone);
    if (!on) $("lnRecPreview").srcObject = null;
    $("lnRecMeters").hidden = !on || !mix;
    $("lnRecWave").hidden = !on || !mix;
    $("lnRecSoundRow").hidden = !phoneMode();
    $("lnRecSound").disabled = recording;
    $("lnRecSyncRow").hidden = phoneMode();
    $("lnRecImportLabel").hidden = !phoneMode() || !layerId || recording;
    $("lnPhoneReuse").hidden = !phoneMode() || recording;
    if (recording) $("lnPhoneVideos").hidden = true;
    $("lnPhoneBox").hidden = !phone;
    $("lnPhoneLink").textContent = usb ? "Volver a abrir la cámara del celular" : "Conectar celular por USB";
    $("lnPhoneLink").disabled = recording;
    $("lnRecTime").hidden = !recording;
    ["lnRecCamera", "lnRecFormat", "lnRecOverlay", "lnRecLyrics"].forEach(id => { $(id).disabled = recording; });
    $("lnRecAudio").disabled = recording;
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
    if (phone) {
      phone.song.disconnect(phone.out);
      phone.out.stream.getTracks().forEach(t => t.stop());
    }
    phone = null;
    $("lnRecClip").textContent = "";
    $("lnCam").srcObject = null;
  }

  function turnOff() {
    usb = null;
    $("lnPhoneStatus").textContent = "";
    window.Learn.cameraOff();
    window.Learn.setTransparent(false);
    cancelAnimationFrame(frameId);
    if (camFrameId) $("lnCam").cancelVideoFrameCallback?.(camFrameId);
    camFrameId = 0;
    releaseStreams();
    composite = null;
    render();
  }

  function deviceError(e) {
    if (e.name === "NotAllowedError") {
      if (document.documentElement.classList.contains("offline-app")) return "Sin permiso para la cámara o el micrófono. Dáselo en Ajustes del celular › Apps › MidiToDlc Práctica › Permisos.";
      if (TOUCH.matches) return "Sin permiso para la cámara o el micrófono. Toca el candado junto a la dirección › Permisos.";
      return "El navegador no tiene permiso. Puedes dárselo en el candado de la barra de direcciones.";
    }
    if (e.name === "NotFoundError") return "No encontré esa cámara o esa entrada de audio.";
    if (e.name === "NotReadableError") return "Otro programa está usando la cámara o la entrada de audio. Ciérralo e intenta de nuevo.";
    return e.message;
  }

  /* Con el celular: aquí se graba solo el juego, sin fondo, y la canción para saber después dónde va */
  async function turnOnPhone(link = true) {
    if (!layerType()) { say("Este navegador no graba con transparencia. Actualiza Chrome e intenta de nuevo."); return; }
    const preview = window.Preview.learn;
    const ctx = preview.audioContext();
    const song = preview.songOutput();
    const out = ctx.createMediaStreamDestination();
    song.connect(out);
    phone = { song, out };
    layerDrawn = false;
    window.Learn.setTransparent(true);
    applyFormat();
    frame();
    say("El celular graba la imagen y su sonido sirve para alinear el video; conéctalo por USB para manejar su cámara desde aquí, o graba con su app de cámara e importa el video al final.");
    if (link) await openPhoneInput();
    if (link) autoLink().catch(() => {});
  }

  /* Con el celular también se graba aquí tu instrumento con la canción: es el sonido que puede llevar el video */
  async function openPhoneInput() {
    try {
      audio = await openAudio();
      if (!phone) { audio.getTracks().forEach(t => t.stop()); audio = null; return; }
      startMix();
    } catch (e) {
      audio = null;
      say(`No pude abrir la entrada de audio (${deviceError(e)}). El video llevará el sonido del celular.`);
    }
  }

  const pcSound = () => $("lnRecSound").value === "pc";

  /* ---------- El celular por USB: adb, el mismo que usa scrcpy ---------- */
  const usbCall = async (path) => (await fetch(`/api/phone/usb${path}`, { method: "POST" })).json();
  const TURN_KEY = "midiToDlc.scrcpyTurn";

  /* Abre la cámara del celular en modo video y deja ubicado su botón de grabar */
  async function linkPhone() {
    say("Abriendo la cámara del celular en modo video…");
    $("lnPhoneLink").disabled = true;
    try {
      const reply = await usbCall("/prepare");
      if (!reply.ok) throw new Error(reply.error);
      usb = { model: reply.value };
      $("lnPhoneStatus").textContent = `${usb.model}: cámara lista en modo video.`;
      say("Celular listo. Encuádrate (con scrcpy lo ves en el PC), pulsa «Probar sonido e imagen» tocando algo, y luego Grabar: el celular empieza a la vez.");
    } catch (e) {
      usb = null;
      $("lnPhoneStatus").textContent = "";
      say(e.message || "No pude conectar el celular.");
    }
    $("lnPhoneLink").disabled = false;
    render();
  }

  async function mirrorPhone() {
    try { localStorage.setItem(TURN_KEY, $("lnPhoneTurn").value); } catch {}
    const reply = await usbCall(`/mirror?orientation=${$("lnPhoneTurn").value}`).catch(() => null);
    if (reply && !reply.ok) say(reply.error);
  }

  /* Al detener, el celular guarda su video; en cuanto termina se trae y se mezcla */
  async function awaitPhoneVideo(stopping) {
    const stopped = await stopping;
    if (!stopped?.ok) { say(stopped?.error || "No pude detener el celular."); render(); return; }
    say("Esperando que el celular guarde el video…");
    for (;;) {
      await pause(POLL_MS);
      const job = await (await fetch(`/api/phone/usb/fetch/${stopped.value}`)).json();
      if (job.state === "error") { say(`${job.error} Si quedó guardado en el celular, impórtalo a mano.`); render(); return; }
      if (job.state === "pulling") say("Pasando el video del celular al PC…");
      if (job.state === "done") { await mergeWith(job.video); return; }
    }
  }

  async function turnOn() {
    if (phoneMode()) { await turnOnPhone(); render(); return; }
    if (!mp4Type()) { say("Este navegador no graba en MP4. Actualiza Chrome e intenta de nuevo."); return; }
    say("");
    try {
      const device = $("lnRecCamera").value;
      // En vertical se recorta el centro: se pide más resolución para no agrandar
      const big = $("lnRecFormat").value === "vertical";
      // Celular: 720p (con el celular parado, Android ya la entrega vertical); en el PC, 1080p o 4K para recortar
      const size = onPhone() ? { w: 1280, h: 720 } : big ? { w: 3840, h: 2160 } : { w: 1920, h: 1080 };
      camera = await navigator.mediaDevices.getUserMedia({
        video: { ...cameraWanted(device), width: { ideal: size.w }, height: { ideal: size.h }, frameRate: { ideal: FPS } },
      });
      audio = await openAudio();
      camera.getTracks().concat(audio.getTracks()).forEach(track => {
        track.addEventListener("ended", () => { stop(); turnOff(); say("Se desconectó la cámara o el audio."); });
      });
      $("lnCam").srcObject = camera;
      await $("lnCam").play();
      // Celular: la vista previa dentro del asistente de grabar, para encuadrarse
      $("lnRecPreview").srcObject = camera;
      $("lnRecPreview").play().catch(() => {});
      applyFormat();
      startMix();
      if ($("lnRecAudio").value !== SYSTEM_AUDIO && window.AudioInput.isMono(audio)) say(window.AudioInput.monoNotice(audio));
      await fillDevices();
      loadSync();
      frame();
      if (followsCamera()) camFrameId = $("lnCam").requestVideoFrameCallback(onCameraFrame);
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
    const blob = new Blob(chunks, { type });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileName();
    link.click();
    say(`Video guardado en tu carpeta de descargas: ${link.download}`);
    // En el celular se muestra el video recién grabado; su enlace vive mientras esa pantalla esté abierta
    if (TOUCH.matches) showDone(link.href, blob, link.download, (performance.now() - startedAt) / 1000);
    else setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  /* ---------- Video listo (celular): verlo, compartirlo o grabar otra toma ---------- */
  const TOUCH = matchMedia("(pointer: coarse)");
  let doneUrl = null, doneFile = null;

  function showDone(url, blob, name, seconds) {
    doneUrl = url;
    doneFile = new File([blob], name, { type: blob.type });
    $("lnRecDoneVideo").src = url;
    $("lnRecDoneTime").textContent = clock(seconds);
    $("lnRecDoneFormat").textContent = ($("lnRecFormat").selectedOptions[0]?.textContent || "").split(" · ")[0];
    $("lnRecDoneSaved").textContent = `Guardado en Descargas: ${name}`;
    $("lnRecDoneShare").hidden = !navigator.canShare?.({ files: [doneFile] });
    $("lnRecDone").hidden = false;
    $("lnRecDoneAgain").focus();
  }

  function hideDone() {
    $("lnRecDone").hidden = true;
    $("lnRecDoneVideo").pause();
    $("lnRecDoneVideo").removeAttribute("src");
    $("lnRecDoneVideo").load();
    if (doneUrl) URL.revokeObjectURL(doneUrl);
    doneUrl = null; doneFile = null;
  }

  async function shareDone() {
    try {
      await navigator.share({ files: [doneFile], title: doneFile.name });
    } catch (e) {
      if (e?.name !== "AbortError") $("lnRecDoneSaved").textContent = "No se pudo compartir. El video sigue en Descargas.";
    }
  }

  function bindDone() {
    $("lnRecDoneClose").addEventListener("click", hideDone);
    $("lnRecDoneShare").addEventListener("click", shareDone);
    $("lnRecDoneAgain").addEventListener("click", () => { hideDone(); window.Learn.openRecorder(3); });
  }

  /* La capa se guarda en el programa; el video final sale al importar el del celular */
  async function keepLayer(chunks, type) {
    if (!layerDrawn) {
      reuseVideo = null;
      say("La capa quedó vacía: no se veía el juego, la tablatura ni la letra. Revisa Encima del video y que la tablatura esté abierta, y graba de nuevo.");
      render();
      return;
    }
    say("Guardando la capa del juego…");
    try {
      const reply = await fetch("/api/video/upload?ext=.webm", { method: "POST", body: new Blob(chunks, { type }) });
      layerId = (await reply.json()).id;
      if (reuseVideo) { const video = reuseVideo; reuseVideo = null; render(); await mergeWith(video); return; }
      if (remoteTake) { remoteTake = false; render(); awaitPhoneVideo(usbStopping); return; }
      say("Listo. Detén la grabación del celular y pulsa Importar video del celular: con el cable USB lo trae solo.");
    } catch {
      say("No pude guardar la capa del juego. Graba de nuevo.");
    }
    render();
  }

  const pause = (ms) => new Promise(done => setTimeout(done, ms));

  /* ---------- Un video ya grabado: se le vuelve a grabar la tab encima ---------- */
  let reuseVideo = null;       // el video del celular que espera su capa
  let reusePicking = false;    // el explorador de archivos se abrió para esto, no para Importar

  /* Los últimos videos del celular por USB; sin cable, se elige el archivo del PC */
  async function listPhoneVideos() {
    const box = $("lnPhoneVideos");
    if (!box.hidden) { box.hidden = true; return; }
    say("Buscando los videos del celular…");
    const reply = await (await fetch("/api/phone/usb/videos")).json().catch(() => ({ ok: false, error: "El programa no respondió." }));
    if (!reply.ok || !reply.value.length) {
      say(`${reply.ok ? "El celular no tiene videos." : reply.error} Elige el video en el PC.`);
      reusePicking = true;
      $("lnRecImport").click();
      return;
    }
    const rows = reply.value.map(v => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn mini";
      b.textContent = `${v.date} · ${Math.round(v.size / 1048576)} MB · ${v.folder}/${v.name}`;
      b.addEventListener("click", () => reuseFromPhone(v.path, v.name));
      return b;
    });
    const other = document.createElement("button");
    other.type = "button"; other.className = "btn mini";
    other.textContent = "Elegir un archivo del PC…";
    other.addEventListener("click", () => { reusePicking = true; $("lnRecImport").click(); });
    box.replaceChildren(...rows, other);
    box.hidden = false;
    say("Elige el video. Luego la canción suena desde el inicio y se graba solo la tab, para ponerla encima.");
  }

  async function reuseFromPhone(path, name) {
    $("lnPhoneVideos").hidden = true;
    say(`Pasando ${name} del celular al PC…`);
    const reply = await (await fetch(`/api/phone/usb/pull?path=${encodeURIComponent(path)}`, { method: "POST" })).json().catch(() => ({ ok: false, error: "El programa no respondió." }));
    if (!reply.ok) { say(reply.error); return; }
    for (;;) {
      await pause(POLL_MS);
      const job = await (await fetch(`/api/phone/usb/fetch/${reply.value}`)).json();
      if (job.state === "error") { say(job.error); return; }
      if (job.state === "done") { layOver(job.video); return; }
    }
  }

  async function reuseFile(file) {
    const ext = (file.name.match(/\.[A-Za-z0-9]{2,5}$/) || [".mp4"])[0];
    say("Copiando el video…");
    try {
      const uploaded = await (await fetch(`/api/video/upload?ext=${encodeURIComponent(ext)}`, { method: "POST", body: file })).json();
      layOver(uploaded.id);
    } catch {
      say("No se pudo copiar el video.");
    }
  }

  /* Graba la tab de la canción entera, desde el principio; al terminar (o al pulsar Detener) se mezcla con el video */
  async function layOver(videoId) {
    if (!phone) await turnOnPhone(false);
    if (!phone) return;
    const learn = window.Preview.learn;
    if (learn.rate && learn.rate() !== 1) say("Ojo: la velocidad no está al 100 %; el sonido no va a coincidir con tu video.");
    // Dónde cae cada parte del video en la canción (si repetiste o saltaste partes, hay varios tramos)
    say("Buscando dónde cae tu video dentro de la canción…");
    const songId = window.Library?.currentId?.();
    const found = songId
      ? await (await fetch("/api/video/segments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: videoId, song: songId }) })).json().catch(() => ({ ok: false }))
      : { ok: false };
    const parts = found.ok ? found.segments : [];
    reuseVideo = videoId;
    remoteTake = false;
    startLayer(false);
    if (parts.length > 1) { followParts(parts); render(); return; }
    window.Learn.playFromStart();
    say("Grabando la tab desde el inicio de la canción. Si tu video era de una parte, pulsa Detener cuando pase esa parte.");
    let started = false;
    const watch = setInterval(() => {
      if (!isRecording()) { clearInterval(watch); return; }
      if (learn.isPlaying()) started = true;
      else if (started) { clearInterval(watch); stop(); }
    }, POLL_MS);
    render();
  }

  /* Graba la tab siguiendo el video: en cada tramo salta al punto de la canción que se oye en el video */
  function followParts(parts) {
    const learn = window.Preview.learn;
    const t0 = performance.now();
    const last = parts[parts.length - 1];
    const total = last.phone + last.length;
    let current = -1;
    say(`Tu video tiene ${parts.length} tramos (repetiste o saltaste partes); la tab los sigue. Se detiene sola al final.`);
    const step = () => {
      if (!isRecording()) return;
      const now = (performance.now() - t0) / 1000;
      if (now >= total) { stop(); return; }
      let i = Math.max(current, 0);
      while (i + 1 < parts.length && now >= parts[i + 1].phone) i++;
      const songPos = parts[i].song + (now - parts[i].phone);
      if (songPos < 0) {
        if (learn.isPlaying()) learn.pause();      // en el video la canción aún no empieza
      } else if (i !== current || !learn.isPlaying()) {
        current = i;
        window.Learn.playAt(songPos);
      }
      setTimeout(step, 50);
    };
    step();
  }

  /* Importar: con el celular por cable trae solo su último video; sin cable, se elige el archivo a mano */
  let pickingFile = false;
  async function importFromPhone(ev) {
    if (pickingFile) { pickingFile = false; return; }
    ev.preventDefault();
    if (!layerId) return;
    say("Buscando el último video del celular por USB…");
    const reply = await usbCall("/newest").catch(() => ({ ok: false, error: "El programa no respondió." }));
    if (!reply.ok) {
      say(`${reply.error} Elige el video a mano.`);
      pickingFile = true;
      $("lnRecImport").click();
      return;
    }
    $("lnRecImportLabel").hidden = true;
    say(`Pasando ${reply.value.name} del celular al PC…`);
    awaitPhoneVideo(Promise.resolve({ ok: true, value: reply.value.id }));
  }

  async function importPhone(file) {
    $("lnRecImport").value = "";
    if (!file || !layerId) return;
    const ext = (file.name.match(/\.[A-Za-z0-9]{2,5}$/) || [".mp4"])[0];
    $("lnRecImportLabel").hidden = true;
    say("Copiando el video del celular…");
    try {
      const uploaded = await (await fetch(`/api/video/upload?ext=${encodeURIComponent(ext)}`, { method: "POST", body: file })).json();
      await mergeWith(uploaded.id);
    } catch (e) {
      say(e.message || "No se pudo copiar el video.");
      render();
    }
  }

  async function mergeWith(phoneId) {
    try {
      const name = fileName().replace(/\.mp4$/, "") + " (celular)";
      const started = await (await fetch("/api/video/merge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ layer: layerId, phone: phoneId, name, audio: layerLive && pcSound() ? "pc" : "phone" }),
      })).json();
      if (started.error) throw new Error(started.error);
      for (;;) {
        await pause(POLL_MS);
        const job = await (await fetch(`/api/video/merge/${started.job}`)).json();
        if (job.state === "error") throw new Error(job.error);
        if (job.state === "done") {
          const clipped = job.audio === "phone" && job.clipped >= 0.001
            ? ` Ojo: el sonido llegó saturado al celular (${(job.clipped * 100).toFixed(1)} % del tiempo al máximo). Baja el volumen de la salida que va al celular o usa un cable atenuador.`
            : "";
          const sound = job.audio === "pc" ? " Sonido: el del PC (canción + tu instrumento)." : " Sonido: el del celular.";
          say(`Video listo en Descargas: ${job.file}.${sound} (El celular empezó a grabar ${Math.abs(job.offset).toFixed(2)} s ${job.offset >= 0 ? "antes" : "después"} que el juego).${clipped}`);
          fetch(`/api/video/merge/${started.job}/reveal`, { method: "POST" }).catch(() => {});
          break;
        }
        say(job.state === "aligning" ? "Buscando dónde va la canción en el video del celular…" : `Mezclando el juego con el video… ${Math.round(job.progress * 100)} %`);
      }
    } catch (e) {
      say(e.message || "No se pudo mezclar el video.");
    }
    render();
  }

  let remoteTake = false;      // esta toma la graba también el celular conectado

  /* Si el celular está conectado por cable, se prepara solo: no hay que pulsar Conectar */
  let linking = null;   // la conexión en curso: si ya se está conectando, se espera esa misma
  function autoLink() {
    if (usb) return Promise.resolve();
    linking ||= (async () => {
      const found = await (await fetch("/api/phone/usb")).json().catch(() => null);
      if (found?.ok) await linkPhone();
    })().finally(() => { linking = null; });
    return linking;
  }

  /* ---------- Prueba antes de grabar: unos segundos para saber si llega el sonido y cómo se ve ---------- */
  const TEST_MS = 2000;            // con la cámara del PC
  const SILENT_DB = -50;           // por debajo de esto no llega nada (un micrófono en el cuarto da más)
  const QUIET_DB = -30;            // por debajo de esto llega, pero muy bajo
  const DARK = 0.06;               // brillo promedio (0 a 1) de una imagen casi negra
  let testing = false;

  function audioVerdict(peakDb, clipped, fromPhone = Boolean(phone)) {
    const level = `pico ${Number.isFinite(peakDb) ? peakDb.toFixed(0) : "−∞"} dB`;
    if (!(peakDb > SILENT_DB)) return ["bad", fromPhone
      ? `No llega sonido (${level}). Revisa que el cable de la interfaz vaya a la entrada de MICRÓFONO del adaptador del celular, no a la de audífonos, y que la salida de la interfaz tenga volumen.`
      : `No llega sonido (${level}). Revisa la entrada elegida en «Audio» y la perilla de ganancia de la interfaz.`];
    if (clipped) return ["warn", `El sonido llega saturado (${level}). ${fromPhone ? "Baja la salida de la interfaz o usa un cable atenuador" : "Baja la perilla de ganancia de la interfaz"}.`];
    if (peakDb < QUIET_DB) return ["warn", `Llega sonido, pero muy bajo (${level}). Sube la salida de la interfaz.`];
    return ["ok", `Sonido OK (${level}).`];
  }

  /* Brillo promedio de la imagen, para avisar si la cámara está tapada o a oscuras */
  function brightness(source) {
    const c = document.createElement("canvas");
    c.width = c.height = 32;
    const g = c.getContext("2d");
    g.drawImage(source, 0, 0, 32, 32);
    const px = g.getImageData(0, 0, 32, 32).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    return sum / (px.length / 4) / 255;
  }

  async function showTest(frameUrl, items, judgeImage = true) {
    const img = $("lnRecTestImg");
    if (!judgeImage) {
      // la prueba no llegó a grabar: solo se dice por qué
    } else if (frameUrl) {
      img.src = frameUrl;
      await img.decode().catch(() => {});
      items.push(brightness(img) < DARK
        ? ["warn", "La imagen sale casi negra: ¿la cámara está tapada o el lugar muy oscuro?"]
        : ["ok", "Imagen OK: así se ve el encuadre."]);
    } else {
      items.push(["bad", "No pude sacar una imagen de la cámara."]);
    }
    img.hidden = !frameUrl;
    $("lnRecTestList").replaceChildren(...items.map(([kind, text]) => Object.assign(document.createElement("li"), { className: kind, textContent: text })));
    $("lnRecTestBox").hidden = false;
    const failed = items.some(([kind]) => kind === "bad");
    say(failed ? "La prueba encontró un problema: corrígelo antes de grabar." : "Prueba lista. Si todo está bien, pulsa Grabar.");
  }

  /* El celular graba 3 s con su cámara, el video se trae, se mide y se borra de su galería */
  async function testPhone() {
    if (!usb) { say("Buscando el celular por USB…"); await autoLink().catch(() => {}); }
    if (!usb) { say("Conecta el celular por USB para probarlo."); return; }
    say("Probando: toca unos segundos mientras el celular graba…");
    let top = 0, measuring = true;
    const measure = (async () => { while (measuring && mix) { top = Math.max(top, rawPeak()); await pause(50); } })();
    const reply = await usbCall("/test").catch(() => ({ ok: false, error: "El programa no respondió." }));
    measuring = false;
    await measure;
    if (!reply.ok) { await showTest("", [["bad", reply.error]], false); return; }
    const r = reply.value;
    const fromPhone = r.hasAudio ? audioVerdict(r.peakDb, r.clipped >= 0.001) : ["bad", "El video del celular no trae sonido."];
    const items = [];
    if (mix) {
      const [kind, text] = audioVerdict(toDb(top), top >= CLIP, false);
      items.push([kind, `Entrada del PC: ${text}`]);
    }
    // Si el video lleva el sonido del PC, al celular solo le hace falta oír algo para alinear
    const phoneMatters = !mix || !pcSound();
    if (phoneMatters || fromPhone[0] === "bad") items.push([fromPhone[0], `Celular: ${fromPhone[1]}`]);
    else items.push(["ok", `Celular: oye el sonido, y con eso basta para alinear. Si ahí suena saturado no importa: el video lleva el sonido del PC, así que no bajes la interfaz por el celular.`]);
    await showTest(r.frame, items);
  }

  /* Con la cámara del PC se mide lo que entra durante 2 s y se toma un cuadro de la cámara */
  async function testCamera() {
    say("Probando: toca o habla dos segundos…");
    let top = 0;
    const until = performance.now() + TEST_MS;
    while (performance.now() < until && mix) {
      top = Math.max(top, rawPeak());
      await pause(50);
    }
    if (!mix) return;
    const video = $("lnCam");
    const live = camera?.getVideoTracks()[0]?.readyState === "live" && video.videoWidth > 0;
    let frameUrl = "";
    if (live) {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = Math.round(640 * video.videoHeight / video.videoWidth);
      c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
      frameUrl = c.toDataURL("image/jpeg", 0.8);
    }
    await showTest(frameUrl, [audioVerdict(toDb(top), top >= CLIP)]);
  }

  async function runTest() {
    if (testing || isRecording()) return;
    testing = true;
    $("lnRecTestBox").hidden = true;
    render();
    try { await (phone ? testPhone() : testCamera()); }
    finally { testing = false; render(); }
  }

  async function start() {
    if (phone) {
      if (!usb) { say("Buscando el celular por USB…"); await autoLink().catch(() => {}); }
      remoteTake = Boolean(usb);
      if (remoteTake) {
        // El celular tarda un poco en arrancar; no importa: la alineación por el sonido lo corrige
        const reply = await usbCall("/start").catch(() => ({ ok: false, error: "El programa no respondió." }));
        if (!reply.ok) { remoteTake = false; say(reply.error); render(); return; }
      }
      startLayer();
      if (withCountIn()) window.Learn.countIn();
      render();
      return;
    }
    const type = mp4Type();
    const fromCanvas = Boolean(composite);
    // Con 0, el lienzo solo entrega un cuadro cuando se le pide (al llegar uno de la cámara)
    const video = fromCanvas ? composite.captureStream(followsCamera() ? 0 : FPS).getVideoTracks() : camera.getVideoTracks();
    videoTrack = fromCanvas ? video[0] : null;
    const stream = new MediaStream([...video, ...mix.out.stream.getAudioTracks()]);
    const chunks = [];
    try {
      recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: videoBits(), audioBitsPerSecond: AUDIO_BITS });
    } catch {
      recorder = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported(MP4_FALLBACK) ? MP4_FALLBACK : "video/mp4", videoBitsPerSecond: videoBits(), audioBitsPerSecond: AUDIO_BITS });
    }
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      if (fromCanvas) video.forEach(t => t.stop());
      videoTrack = null;
      save(chunks, type);
      render();
    };
    recorder.onerror = () => { say("La grabación falló. Lo grabado hasta ahora se guarda."); if (isRecording()) recorder.stop(); };
    recorder.start(CHUNK_MS);
    startedAt = performance.now();
    say("");
    if (withCountIn()) window.Learn.countIn();
  }

  /* live: tu toma de ahora, con tu instrumento; si no, la tab encima de un video ya grabado (solo la canción) */
  function startLayer(live = true) {
    const type = layerType();
    layerDrawn = false;
    layerLive = live && Boolean(mix);
    const video = composite.captureStream(0).getVideoTracks();
    videoTrack = video[0];
    const sound = layerLive ? mix.out : phone.out;
    const stream = new MediaStream([...video, ...sound.stream.getAudioTracks()]);
    const chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: layerLive ? AUDIO_BITS : LAYER_AUDIO_BITS });
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      video.forEach(t => t.stop());
      videoTrack = null;
      keepLayer(chunks, type);
    };
    recorder.onerror = () => { if (isRecording()) recorder.stop(); };
    recorder.start(CHUNK_MS);
    startedAt = performance.now();
    say(remoteTake ? "Grabando en el celular y el juego aquí." : "Grabando el juego. Toca con el celular grabando.");
  }

  function stop() {
    window.Learn.cancelCount();
    // Con un video ya grabado la canción no sigue sonando después de Detener
    if (reuseVideo && window.Preview.learn.isPlaying()) window.Preview.learn.pause();
    if (isRecording()) recorder.stop();
    if (remoteTake && isOn()) usbStopping = usbCall("/stop").catch(() => ({ ok: false, error: "El programa no respondió." }));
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
    bindDone();
    $("lnRecBox").addEventListener("toggle", () => {
      if ($("lnRecBox").open) fillDevices().catch(() => {});
    });
    $("lnRecToggle").addEventListener("click", () => {
      if (!isOn()) { turnOn(); return; }
      isRecording() ? stop() : start();
      render();
    });
    $("lnRecOff").addEventListener("click", turnOff);
    $("lnRecTest").addEventListener("click", runTest);
    $("lnRecHide").addEventListener("click", () => { $("lnRecBox").open = false; });
    $("lnCamTab").addEventListener("click", () => {
      const hidden = $("lnCamBox").classList.toggle("collapsed");
      $("lnCamTab").textContent = hidden ? "◂ Cámara" : "Ocultar ▸";
      $("lnCamTab").setAttribute("aria-expanded", String(!hidden));
    });
    $("lnRecCamera").addEventListener("change", () => { loadSync(); syncOverlayUi(); restart(); render(); });
    $("lnRecImport").addEventListener("change", () => {
      const file = $("lnRecImport").files[0];
      if (reusePicking) { reusePicking = false; $("lnRecImport").value = ""; if (file) reuseFile(file); return; }
      importPhone(file);
    });
    $("lnPhoneReuse").addEventListener("click", listPhoneVideos);
    $("lnRecImportLabel").addEventListener("click", importFromPhone);
    $("lnPhoneLink").addEventListener("click", linkPhone);
    $("lnPhoneMirror").addEventListener("click", mirrorPhone);
    try { const turn = localStorage.getItem(TURN_KEY); if (turn) $("lnPhoneTurn").value = turn; } catch {}
    $("lnRecSync").addEventListener("input", saveSync);
    // Si se cambia de pestaña o se minimiza, el navegador deja de dibujar y el video se congela
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && isRecording() && composite) say("Grabando con la ventana oculta: el video se congela. Vuelve a esta pestaña.");
    });
    $("lnRecAudio").addEventListener("change", restart);
    try { const sound = localStorage.getItem(SOUND_KEY); if (sound) $("lnRecSound").value = sound; } catch {}
    $("lnRecSound").addEventListener("change", () => { try { localStorage.setItem(SOUND_KEY, $("lnRecSound").value); } catch {} });
    ["lnRecOverlay", "lnRecLyrics"].forEach(id => $(id).addEventListener("change", () => {
      if (isOn()) applyFormat(); else syncOverlayUi();
    }));
    // El formato cambia la resolución que se le pide a la cámara
    $("lnRecFormat").addEventListener("change", () => { if (isOn()) restart(); else syncOverlayUi(); });
    ["lnRecInputVol", "lnRecSongVol", "lnRecMixVol"].forEach(id => $(id).addEventListener("input", applyVolumes));
    applyVolumes();
    loadSync();
    CHANNELS.forEach(name => $(`lnRec${name}Led`).addEventListener("click", () => resetClip(name)));
    syncOverlayUi();
    render();
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return { shutdown, turnOn, isOn, hideDone };
})();
