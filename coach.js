/* Lo que dice la profe: los pasos y los consejos, según cómo va quien toca. Sin internet: son reglas sobre lo que
   oyó el micrófono, no un chat. Solo arma las frases; las dice voice.js. */
window.Coach = (() => {
  const C = () => window.Chords;
  const say = (c) => C().spokenName(c);
  const MIN_TRIES = 2, WEAK_SHARE = 0.7, SLOW_CHANGE_S = 0.45;
  const join = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} y ${list[list.length - 1]}`);

  const welcome = (title, chords, capo) =>
    `Hola. Vamos a tocar ${title}. ${chords.length === 1 ? "Lleva un solo acorde" : `Son ${chords.length} acordes`}: ${join(chords.map(say))}. `
    + (capo ? `Pon la cejilla en el traste ${capo}. ` : "") + "Primero afina, después practicamos cada acorde, y al final la canción.";

  const tune = () => "Toca una cuerda al aire, sin pisar nada. Si la aguja está a la izquierda, aprieta la clavija. Si está a la derecha, afloja.";
  const tuned = () => "Muy bien, tu guitarra está afinada. Vamos con los acordes.";

  function chord(c) {
    const d = C().describe(c);
    return `${say(c)}. ${d.steps.join(". ")}. ${d.strum}.`;
  }

  /* Por qué puede no estar sonando: las notas del acorde que no se oyen, llevadas a su cuerda */
  function fix(c, chroma, capo) {
    const missing = C().fit(chroma, C().transposed(c, capo)).missing;
    const { frets } = C().shapeOf(c);
    const strings = frets.flatMap((f, i) => (f >= 0 && missing.includes((C().OPEN_STRINGS[i] + f + capo) % 12) ? [6 - i] : []));
    if (!strings.length) return `Casi. Revisa que no suenen cuerdas de más. ${C().describe(c).strum}.`;
    return `No oigo bien la cuerda ${strings[0]}. Pisa más cerca del traste, con la punta del dedo, y que ningún otro dedo la toque.`;
  }

  const good = (left) => (left > 0 ? `Bien. ${left === 1 ? "Una vez más" : `${left} veces más`}.` : "Muy bien, ese ya te sale.");
  const ready = (count) => `Ya tienes ${count === 1 ? "el acorde" : "los acordes"}. Ahora la canción: empieza despacio y rasguea una vez por cada punto.`;
  const start = (first, rate, waits) => `Pon ${say(first)}. ${waits ? "Yo te espero en cada acorde." : `Vamos al ${rate} por ciento.`}`;

  /* tokens tocados: { chord, hit, delay } en orden. Devuelve { score, weak, slow } */
  function analyse(tokens) {
    const played = tokens.filter(t => t.hit != null);
    const byChord = new Map(), byChange = new Map();
    let previous = null;
    tokens.forEach(t => {
      if (t.hit == null) { previous = t; return; }
      const name = C().nameOf(t.chord);
      const c = byChord.get(name) || { chord: t.chord, tries: 0, hits: 0 };
      c.tries++; if (t.hit) c.hits++;
      byChord.set(name, c);
      if (previous && !C().same(previous.chord, t.chord) && t.hit) {
        const key = `${C().nameOf(previous.chord)}>${name}`;
        const m = byChange.get(key) || { from: previous.chord, to: t.chord, n: 0, sum: 0 };
        m.n++; m.sum += t.delay;
        byChange.set(key, m);
      }
      previous = t;
    });
    const weak = [...byChord.values()].filter(c => c.tries >= MIN_TRIES && c.hits / c.tries < WEAK_SHARE).sort((a, b) => a.hits / a.tries - b.hits / b.tries)[0] || null;
    const slow = [...byChange.values()].filter(m => m.n >= MIN_TRIES && m.sum / m.n > SLOW_CHANGE_S).sort((a, b) => b.sum / b.n - a.sum / a.n)[0] || null;
    return { count: played.length, score: played.length ? Math.round(100 * played.filter(t => t.hit).length / played.length) : null, weak, slow };
  }

  function tips({ weak, slow }) {
    const list = [];
    if (weak) list.push(`El ${say(weak.chord)} se te escapa: sonó ${weak.hits} de ${weak.tries} veces. Practícalo solo un minuto.`);
    if (slow) list.push(`De ${say(slow.from)} a ${say(slow.to)} llegas tarde. Haz ese cambio despacio, sin rasguear, hasta que los dedos caigan juntos.`);
    return list;
  }

  /* Al terminar: cómo fue, en qué fijarse y a qué velocidad seguir */
  function result(a, rate) {
    if (a.score == null) return { text: "Llegaste al final. Prende el micrófono y la próxima vez te digo qué acordes te salen y cuáles no.", rate };
    const found = tips(a);
    if (a.score >= 90) {
      const next = Math.min(100, rate + 10);
      return { text: `¡Excelente! Te salió el ${a.score} por ciento. ${rate < 100 ? `Súbele al ${next} por ciento.` : "Ya la tocas a su velocidad."}`, rate: next };
    }
    const slower = a.score < 60 ? Math.max(40, rate - 15) : rate;
    const tail = slower < rate ? `Bájale al ${slower} por ciento: despacio se aprende más rápido.` : "Repítela a esta misma velocidad.";
    return { text: [`Te salió el ${a.score} por ciento.`, ...(found.length ? found : ["Vas por buen camino."]), tail].join(" "), rate: slower };
  }

  return { welcome, tune, tuned, chord, fix, good, ready, start, analyse, tips, result };
})();
