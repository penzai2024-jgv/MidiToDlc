/* La entrada de audio tal como la ve la persona: sin el número que Windows le antepone, y con un aviso
   cuando llega en un solo canal. Lo usan el modo Aprende (learn.js) y la grabación (recorder.js). */
window.AudioInput = (() => {
  // Windows numera los dispositivos USB: "Microphone (5- USB Audio CODEC )". Ese 5 no es la entrada de la tarjeta.
  const cleanLabel = (label) => (label || "").replace(/\(\s*\d+\s*-\s*/, "(").replace(/\s+\)/, ")");

  // En una tarjeta de dos entradas la 1 llega por el canal izquierdo y la 2 por el derecho.
  // Si Windows la tiene en mono, la 2 no llega por separado: el afinador y el juego no la oyen.
  const MONO_NOTICE = "Tu entrada llega en 1 canal (mono): de una tarjeta de dos entradas solo llega la 1. "
    + "Si conectaste el instrumento en la entrada 2, ponla en 2 canales en Windows: Win+R, escribe mmsys.cpl, "
    + "pestaña Grabación, tu tarjeta (por ejemplo USB Audio CODEC), Propiedades, Opciones avanzadas, "
    + "«2 canales, 16 bits, 48000 Hz», Aceptar. Después vuelve a elegir la entrada aquí.";

  function isMono(stream) {
    const track = stream?.getAudioTracks?.()[0];
    return track?.getSettings?.().channelCount === 1;
  }

  const monoNotice = (stream) => (isMono(stream) ? MONO_NOTICE : "");

  return { cleanLabel, isMono, monoNotice };
})();
