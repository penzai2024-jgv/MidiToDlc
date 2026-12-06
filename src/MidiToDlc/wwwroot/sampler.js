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

  function assignTracks() {
    channels = new Map();
    tracks.slice(0, CHANNELS).forEach((track, channel) => {
      channels.set(track, channel);
      for (let g = 0; g < GROUPS; g++) {
        const real = channel + g * CHANNELS;
        synth.midiChannels[real].setDrums(track.drum);
        if (!track.drum) {
          synth.controllerChange(real, BANK_SELECT_CC, track.bank || 0);
          synth.programChange(real, programOf(track));
          // Color del sonido (brillo, caída, relajación): lo normal salvo que la pista pida otro
          TONE_CCS.forEach(cc => synth.controllerChange(real, cc, track.controls?.[cc] ?? TONE_NORMAL));
        }
      }
    });
  }

  function applyVolumes(g) {
    channels.forEach((channel, track) => {
      synth.controllerChange(channel + g * CHANNELS, VOLUME_CC, audible.get(track) === false ? 0 : VOLUME_ON);
    });
  }

  async function start(ctx) {
    const res = await fetch(BANK_URL);
    if (!res.ok) throw new Error("Falta el banco de sonidos.");
    const bank = await res.arrayBuffer();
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

  return { load, setOutput, setTracks, has, note, setAudible, silence };
})();
