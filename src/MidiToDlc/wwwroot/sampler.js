/* Instrumentos reales: toca las notas con las grabaciones de un SoundFont, usando SpessaSynth. */
window.Sampler = (() => {
  const BANK_URL = "vendor/soundfont/MuseScore_General.sf3";
  const PROCESSOR_URL = "vendor/spessasynth_processor.min.js";
  const CHANNELS = 16;
  const GROUPS = 2;
  const VOLUME_CC = 7;
  const VOLUME_ON = 100;
  const OUTPUT_GAIN = 2;   // parejo con el sintetizador sencillo y con el audio de la canción
  const ACOUSTIC_PIANO = 0, STEEL_GUITAR = 25, ELECTRIC_BASS = 33;
  const BANK_SELECT_CC = 0, TONE_CCS = [72, 74, 75], TONE_NORMAL = 64;
  const RENDER_RATE = 44100, RENDER_QUANTUM = 128;

  /* Con qué instrumento pueden sonar las notas: el más parecido al de la canción ayuda a comparar de oído.
     program/bank: sonido del banco MuseScore General; controls: controladores MIDI que le cambian el color
     (74 brillo, 75 caída, 72 relajación; 64 es lo normal). Lo usan el editor de notas y el Estudio de videos. */
  const SOUNDS = {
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
    // Las pistas que no son de cuerda (teclados, cuerdas, vientos…)
    other: [
      { id: "piano", label: "Piano", program: 0 },
      { id: "epiano", label: "Piano eléctrico", program: 4 },
      { id: "organ", label: "Órgano", program: 16 },
      { id: "strings", label: "Cuerdas (orquesta)", program: 48 },
      { id: "pad", label: "Colchón de sintetizador", program: 89 },
      { id: "synth-lead", label: "Sintetizador", program: 81 },
      { id: "choir", label: "Coro", program: 52 },
      { id: "flute", label: "Flauta", program: 73 },
      { id: "sax", label: "Saxo", program: 65 },
    ],
  };

  let synth = null;
  let loading = null;
  let output = null;
  let tracks = [];
  let channels = new Map();   // pista → canal dentro de su grupo
  let audible = new Map();
  let group = 0;

  /* Si el MIDI no dice qué instrumento es, se deduce: la mayoría de las pistas de aquí son de guitarra o de bajo */
  function programOf(track) {
    if (track.program != null) return track.program;
    if (track.bass) return ELECTRIC_BASS;
    return /guit/i.test(track.name) ? STEEL_GUITAR : ACOUSTIC_PIANO;
  }

  function configureChannel(target, channel, track, volume) {
    target.midiChannels[channel].setDrums(track.drum);
    if (volume != null) target.controllerChange(channel, VOLUME_CC, volume);
    if (track.drum) return;
    target.controllerChange(channel, BANK_SELECT_CC, track.bank || 0);
    target.programChange(channel, programOf(track));
    // Color del sonido (brillo, caída, relajación): lo normal salvo que la pista pida otro
    TONE_CCS.forEach(cc => target.controllerChange(channel, cc, track.controls?.[cc] ?? TONE_NORMAL));
  }

  function assignTracks() {
    channels = new Map();
    tracks.slice(0, CHANNELS).forEach((track, channel) => {
      channels.set(track, channel);
      for (let g = 0; g < GROUPS; g++) configureChannel(synth, channel + g * CHANNELS, track);
    });
  }

  function applyVolumes(g) {
    channels.forEach((channel, track) => {
      synth.controllerChange(channel + g * CHANNELS, VOLUME_CC, audible.get(track) === false ? 0 : VOLUME_ON);
    });
  }

  /* El banco se descarga una vez; el sintetizador se queda con lo que recibe, así que se le pasa una copia */
  let bankBytes = null;
  async function bankCopy() {
    if (!bankBytes) {
      const res = await fetch(BANK_URL);
      if (!res.ok) throw new Error("Falta el banco de sonidos.");
      bankBytes = await res.arrayBuffer();
    }
    return bankBytes.slice(0);
  }

  async function start(ctx) {
    const bank = await bankCopy();
    await ctx.audioWorklet.addModule(PROCESSOR_URL);
    const created = new SpessaSynthLib.WorkletSynthesizer(ctx);
    await created.isReady;
    for (let i = CHANNELS; i < CHANNELS * GROUPS; i++) created.addNewChannel();
    await created.soundBankManager.addSoundBank(bank, "main");
    await created.isReady;
    created.setSystemParameter("gain", OUTPUT_GAIN);
    synth = created;
    synth.connect(output);
    assignTracks();
    applyVolumes(group);
  }

  /* Carga una sola vez; si falla, se puede volver a intentar */
  function load(ctx, out) {
    output = out;
    if (!loading) loading = start(ctx).catch(e => { loading = null; throw e; });
    return loading;
  }

  function setOutput(out) {
    if (synth && output) synth.disconnect(output);
    output = out;
    if (synth) synth.connect(output);
  }

  function setTracks(list) {
    tracks = list;
    audible = new Map();
    if (synth) { assignTracks(); applyVolumes(group); }
  }

  const has = (track) => !!synth && channels.has(track);

  function note(track, at, durS, pitch, velocity) {
    const channel = channels.get(track) + group * CHANNELS;
    synth.noteOn(channel, pitch, Math.round(velocity), { time: at });
    synth.noteOff(channel, pitch, { time: at + durS });
  }

  function setAudible(track, on) {
    audible.set(track, on);
    if (synth && channels.has(track)) synth.controllerChange(channels.get(track) + group * CHANNELS, VOLUME_CC, on ? VOLUME_ON : 0);
  }

  /* stopAll no borra lo que ya está programado: eso queda en un grupo de canales mudo, y se sigue en el otro */
  function silence() {
    if (!synth) return;
    channels.forEach(channel => synth.controllerChange(channel + group * CHANNELS, VOLUME_CC, 0));
    synth.stopAll(true);
    group = (group + 1) % GROUPS;
    applyVolumes(group);
  }

  /* Las notas de las pistas en un audio, sin tiempo real (para los videos del Estudio).
     parts: [{ track, volume, notes: [[segundo, duración, tono, fuerza]] }], con el segundo contado desde el inicio del audio;
     track puede traer otro program/bank/controls para que suene con otro instrumento; volume va de 0 a 127 */
  async function renderOffline(parts, lengthS) {
    const ctx = new OfflineAudioContext(2, Math.ceil(lengthS * RENDER_RATE), RENDER_RATE);
    await ctx.audioWorklet.addModule(PROCESSOR_URL);
    const offline = new SpessaSynthLib.WorkletSynthesizer(ctx);
    await offline.isReady;
    await offline.soundBankManager.addSoundBank(await bankCopy(), "main");
    await offline.isReady;
    offline.setSystemParameter("gain", OUTPUT_GAIN);
    offline.connect(ctx.destination);
    // El sintetizador empieza a contar el tiempo cuando ya suena: las notas se programan con el audio andando
    const begin = RENDER_QUANTUM / RENDER_RATE;
    const scheduled = ctx.suspend(begin).then(async () => {
      parts.slice(0, CHANNELS).forEach(({ track, volume, notes }, channel) => {
        configureChannel(offline, channel, track, volume);
        notes.forEach(([t, dur, pitch, velocity]) => {
          const at = Math.max(t, begin);
          offline.noteOn(channel, pitch, Math.round(velocity), { time: at });
          offline.noteOff(channel, pitch, { time: at + dur });
        });
      });
      await offline.getSnapshot();   // ida y vuelta: todo lo programado ya llegó
      await ctx.resume();
    });
    const rendering = ctx.startRendering();
    await scheduled;
    const buffer = await rendering;
    offline.destroy();
    return buffer;
  }

  return { load, setOutput, setTracks, has, note, setAudible, silence, renderOffline, SOUNDS };
})();
