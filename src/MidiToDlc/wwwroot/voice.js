/* La voz de la profe. En el navegador habla él mismo (speechSynthesis); en la app Android, que no trae voz en la
   página, habla el teléfono (AndroidApp.speak, MainActivity.java). Sin voz en español, la profe solo escribe. */
window.Voice = (() => {
  const ON_KEY = "midiToDlc.coachVoice";
  const LOCALES = ["es-co", "es-us", "es-mx", "es-419"];   // primero las de América
  const WOMEN = /sabina|salom|paloma|dalia|paulina|m[oó]nica|helena|laura|elvira|google/i;   // es «la profe»
  const MAX_MS = 25000;        // si el navegador no avisa que terminó, no se queda «hablando» para siempre
  const RATE = 1.02;

  const synth = window.speechSynthesis || null;
  const phone = window.AndroidApp && typeof window.AndroidApp.speak === "function" ? window.AndroidApp : null;
  let on = true;
  let turn = 0;                // cada frase nueva calla la anterior
  let finish = null;
  try { on = localStorage.getItem(ON_KEY) !== "0"; } catch {}

  function spanish() {
    const voices = (synth?.getVoices() || []).filter(v => /^es/i.test(v.lang) && (v.localService || navigator.onLine));
    const rank = (v) => {
      const lang = v.lang.toLowerCase().replace("_", "-");
      const near = LOCALES.indexOf(lang);
      return (near < 0 ? LOCALES.length : near) + (WOMEN.test(v.name) ? 0 : 0.5) - (/natural|neural|google/i.test(v.name) ? LOCALES.length + 1 : 0);
    };
    return voices.sort((a, b) => rank(a) - rank(b))[0] || null;
  }

  const available = () => (phone ? phone.canSpeak() : !!spanish());

  function end(id) {
    if (id !== turn || !finish) return;
    const done = finish;
    finish = null;
    done();
  }

  /* Dice la frase y resuelve al terminar (enseguida si está callada o no hay voz) */
  function say(text) {
    stop();
    if (!on || !text || !available()) return Promise.resolve(false);
    const id = ++turn;
    return new Promise(resolve => {
      const limit = setTimeout(() => end(id), MAX_MS);
      finish = () => { clearTimeout(limit); resolve(true); };
      if (phone) { phone.speak(text, String(id)); return; }
      const u = new SpeechSynthesisUtterance(text);
      u.voice = spanish();
      u.lang = u.voice.lang;
      u.rate = RATE;
      u.onend = u.onerror = () => end(id);
      synth.speak(u);
    });
  }

  function stop() {
    if (phone) phone.stopSpeaking(); else synth?.cancel();
    end(turn);
  }

  synth?.getVoices();          // la lista llega tarde: pedirla ya la deja lista para cuando se use

  return {
    say, stop, available,
    speaking: () => !!finish,
    isOn: () => on,
    setOn: (value) => { on = value; if (!on) stop(); try { localStorage.setItem(ON_KEY, on ? "1" : "0"); } catch {} },
    ended: (id) => end(Number(id)),   // lo llama la app Android
  };
})();
