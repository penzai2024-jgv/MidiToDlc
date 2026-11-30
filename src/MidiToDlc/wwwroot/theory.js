/* Teoría en esta canción: qué conceptos de teoría del bajo usa la línea que estás aprendiendo.
   Sigue el orden de una ruta de 8 niveles (notas, diapasón, escalas, intervalos, progresiones, lectura,
   ritmo y círculo de quintas). Las explicaciones son propias. Funciones puras: se prueban con node. */
(function (root) {
  const SHARP = ["Do", "Do#", "Re", "Re#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"];
  const FLAT = ["Do", "Re♭", "Re", "Mi♭", "Mi", "Fa", "Sol♭", "Sol", "La♭", "La", "Si♭", "Si"];
  // Perfiles de Krumhansl: qué tanto pesa cada grado en una tonalidad mayor y en una menor
  const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  // De la más chica a la más grande: gana la primera que cubre casi todas las notas
  const SCALES = {
    minor: [
      { id: "pentaMinor", name: "pentatónica menor", steps: [0, 3, 5, 7, 10] },
      { id: "blues", name: "de blues", steps: [0, 3, 5, 6, 7, 10] },
      { id: "minor", name: "menor natural", steps: [0, 2, 3, 5, 7, 8, 10] },
    ],
    major: [
      { id: "pentaMajor", name: "pentatónica mayor", steps: [0, 2, 4, 7, 9] },
      { id: "major", name: "mayor", steps: [0, 2, 4, 5, 7, 9, 11] },
    ],
  };
  const KEY_TIE = 0.12;              // si la relativa queda así de cerca, se desempata por las raíces
  const SCALE_COVER = 0.92;         // la escala explica la línea si cubre este tanto de las notas
  const OUTSIDE_MIN_SHARE = 0.02;    // una nota fuera de la escala se menciona si pesa al menos esto
  const POSITION_SPAN = 4;           // una posición: un dedo por traste
  const SIMULTANEOUS_S = 0.03;       // notas más juntas que esto suenan a la vez
  const SALIENT_SHARE = 0.08;        // un intervalo es rasgo de la línea si es al menos esto de los saltos
  const CHROMATIC_RUN = 3;           // semitonos seguidos en la misma dirección
  const PROGRESSION_REPEATS = 2;
  const ON_BEAT = 0.12, EIGHTH = 0.12, SIXTEENTH = 0.08, TRIPLET = 0.06;   // tolerancias en fracción de pulso
  const RHYTHM_SHARE = 0.15;
  const DOTTED_TOLERANCE = 0.12;
  const NUMERALS = {
    major: { 0: "I", 2: "ii", 4: "iii", 5: "IV", 7: "V", 9: "vi", 11: "vii°" },
    minor: { 0: "i", 2: "ii°", 3: "III", 5: "iv", 7: "v", 8: "VI", 10: "VII" },
  };
  const KNOWN_PROGRESSIONS = [
    { seq: ["I", "V", "vi", "IV"], name: "la progresión pop por excelencia" },
    { seq: ["I", "IV", "V"], name: "la base del blues y el rock" },
    { seq: ["IV", "I", "V", "vi"], name: "una vuelta de la I–V–vi–IV" },
    { seq: ["I", "vi", "IV", "V"], name: "la progresión de los años 50" },
    { seq: ["i", "VI", "III", "VII"], name: "la versión en menor de la I–V–vi–IV" },
    { seq: ["i", "iv", "v"], name: "la I–IV–V en menor" },
    { seq: ["i", "VII", "VI", "VII"], name: "una bajada típica del rock en menor" },
    { seq: ["i", "VI", "VII"], name: "un giro muy usado en rock en menor" },
  ];
  const LEVELS = ["", "Notas", "Diapasón", "Escalas", "Intervalos", "Progresiones", "Lectura", "Ritmo", "Círculo de quintas"];

  const pc = (p) => ((p % 12) + 12) % 12;
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

  /* ---------- Tonalidad ---------- */
  function keyScores(notes) {
    const weight = new Array(12).fill(0);
    notes.forEach(n => { weight[pc(n.pitch)] += Math.min(n.dur, 2) + 0.05; });
    const corr = (profile, tonic) => {
      const ys = weight.map((_, i) => profile[(i - tonic + 12) % 12]);
      const mx = weight.reduce((s, v) => s + v, 0) / 12, my = ys.reduce((s, v) => s + v, 0) / 12;
      let num = 0, dx = 0, dy = 0;
      for (let i = 0; i < 12; i++) { num += (weight[i] - mx) * (ys[i] - my); dx += (weight[i] - mx) ** 2; dy += (ys[i] - my) ** 2; }
      return num / Math.sqrt(dx * dy || 1);
    };
    const out = [];
    for (let tonic = 0; tonic < 12; tonic++) {
      out.push({ tonic, minor: false, r: corr(MAJOR_PROFILE, tonic) }, { tonic, minor: true, r: corr(MINOR_PROFILE, tonic) });
    }
    return out.sort((a, b) => b.r - a.r);
  }

  const estimateKey = (notes) => keyScores(notes)[0];

  /* Una tonalidad y su relativa usan las mismas notas y el perfil casi no las distingue.
     Desempata la nota que hace de raíz en más compases (en el bajo suele ser la tónica), y la primera y la última. */
  function keyOf(notes, roots) {
    const scores = keyScores(notes);
    const best = scores[0];
    const rel = scores.find(k => k.minor !== best.minor && k.tonic === (best.tonic + (best.minor ? 3 : 9)) % 12);
    if (!rel || best.r - rel.r > KEY_TIE) return best;
    const weight = (tonic) => roots.filter(r => r === tonic).length
      + (pc(notes[0].pitch) === tonic ? 1 : 0) + (pc(notes[notes.length - 1].pitch) === tonic ? 1 : 0);
    return weight(rel.tonic) > weight(best.tonic) ? rel : best;
  }

  /* Sostenidos o bemoles de la armadura, contando por el círculo de quintas */
  function signature(key) {
    const majorTonic = key.minor ? (key.tonic + 3) % 12 : key.tonic;
    const steps = (majorTonic * 7) % 12;       // quintas desde Do
    return steps <= 6 ? { sharps: steps, flats: 0 } : { sharps: 0, flats: 12 - steps };
  }

  const namesFor = (key) => signature(key).flats ? FLAT : SHARP;
  const keyName = (key) => `${namesFor(key)[key.tonic]} ${key.minor ? "menor" : "mayor"}`;

  /* ---------- Escala ---------- */
  function scaleOf(notes, key) {
    const counts = new Array(12).fill(0);
    notes.forEach(n => { counts[pc(n.pitch - key.tonic)]++; });
    const total = notes.length || 1;
    const cover = (steps) => steps.reduce((s, i) => s + counts[i], 0) / total;
    const list = SCALES[key.minor ? "minor" : "major"];
    const scale = list.find(s => cover(s.steps) >= SCALE_COVER) || list[list.length - 1];
    const names = namesFor(key);
    const outside = counts
      .map((count, step) => ({ step, count }))
      .filter(o => o.count / total >= OUTSIDE_MIN_SHARE && !scale.steps.includes(o.step))
      .sort((a, b) => b.count - a.count)
      .map(o => {
        const first = notes.find(n => pc(n.pitch - key.tonic) === o.step);
        return { name: names[(o.step + key.tonic) % 12], share: o.count / total, bar: first ? first.bar : 0 };
      });
    return { ...scale, coverage: cover(scale.steps), notes: scale.steps.map(s => names[(s + key.tonic) % 12]), outside };
  }

  /* ---------- Diapasón ---------- */
  function fretboard(notes) {
    const fretted = notes.filter(n => n.fret > 0);
    let best = { start: 1, count: -1 };
    const top = Math.max(1, ...fretted.map(n => n.fret));
    for (let start = 1; start <= top; start++) {
      const count = fretted.filter(n => n.fret >= start && n.fret < start + POSITION_SPAN).length;
      if (count > best.count) best = { start, count };
    }
    const frets = notes.map(n => n.fret);
    return {
      minFret: frets.length ? Math.min(...frets) : 0,
      maxFret: frets.length ? Math.max(...frets) : 0,
      openShare: notes.length ? (notes.length - fretted.length) / notes.length : 0,
      position: best.start,
      positionShare: fretted.length ? best.count / fretted.length : 0,
      strings: new Set(notes.map(n => n.string)).size,
    };
  }

  /* ---------- Intervalos de la línea (nota a nota, la más grave si suenan varias) ---------- */
  function melody(notes) {
    const out = [];
    notes.forEach(n => {
      const last = out[out.length - 1];
      if (last && n.t - last.t < SIMULTANEOUS_S) { if (n.pitch < last.pitch) out[out.length - 1] = n; }
      else out.push(n);
    });
    return out;
  }

  function intervals(notes) {
    const line = melody(notes);
    const moves = [];
    for (let i = 1; i < line.length; i++) moves.push({ semis: line[i].pitch - line[i - 1].pitch, bar: line[i].bar });
    const jumps = moves.filter(m => m.semis !== 0);
    const total = jumps.length || 1;
    const kind = (want) => {
      const hits = jumps.filter(m => Math.abs(m.semis) === want);
      return { share: hits.length / total, bar: hits.length ? hits[0].bar : null };
    };
    let chromatic = null, run = 0, dir = 0;
    for (const m of moves) {
      const step = Math.abs(m.semis) === 1 ? Math.sign(m.semis) : 0;
      run = step && step === dir ? run + 1 : step ? 1 : 0;
      dir = step;
      if (run >= CHROMATIC_RUN && !chromatic) chromatic = { bar: m.bar, down: step < 0 };
    }
    return {
      steps: jumps.filter(m => Math.abs(m.semis) <= 2).length / total,
      octave: kind(12),
      fifth: kind(7),
      fourth: kind(5),
      chromatic,
    };
  }

  /* ---------- Raíz de cada compás y grados ---------- */
  function barRoots(notes, barCount) {
    const roots = new Array(barCount).fill(null);
    const byBar = new Map();
    notes.forEach(n => { if (!byBar.has(n.bar)) byBar.set(n.bar, []); byBar.get(n.bar).push(n); });
    byBar.forEach((list, bar) => {
      const weight = new Array(12).fill(0);
      list.forEach((n, i) => { weight[pc(n.pitch)] += Math.min(n.dur, 2) + (i === 0 ? 0.5 : 0); });
      roots[bar] = weight.indexOf(Math.max(...weight));
    });
    return roots;
  }

  function numeral(root, key) {
    if (root == null) return null;
    return NUMERALS[key.minor ? "minor" : "major"][pc(root - key.tonic)] || null;
  }

  const sameCycle = (a, b) => a.length === b.length && a.some((_, shift) => a.every((x, i) => x === b[(i + shift) % b.length]));

  function progression(roots, key) {
    const seq = [];
    roots.forEach((r, bar) => {
      if (r == null) return;
      const n = numeral(r, key) || "?";
      if (!seq.length || seq[seq.length - 1].n !== n) seq.push({ n, bar });
    });
    for (const len of [4, 3]) {
      const found = new Map();
      for (let i = 0; i + len <= seq.length; i++) {
        const part = seq.slice(i, i + len).map(s => s.n);
        if (part.includes("?") || new Set(part).size < 3) continue;
        const k = part.join("-");
        const prev = found.get(k);
        found.set(k, { part, count: (prev ? prev.count : 0) + 1, bar: prev ? prev.bar : seq[i].bar });
      }
      const best = [...found.values()].sort((a, b) => b.count - a.count)[0];
      if (best && best.count >= PROGRESSION_REPEATS) {
        const known = KNOWN_PROGRESSIONS.find(p => sameCycle(p.seq, best.part));
        return { degrees: best.part, repeats: best.count, bar: best.bar, known: known ? known.name : null };
      }
    }
    return null;
  }

  /* ---------- Ritmo ---------- */
  function rhythm(notes, beats) {
    if (beats.length < 3) return null;
    const starts = beats.map((b, i) => (b.bar ? i : -1)).filter(i => i >= 0);
    const perBar = starts.length > 1 ? median(starts.slice(1).map((s, i) => s - starts[i])) : 4;
    const beatAt = (t) => {
      let lo = 0, hi = beats.length - 2;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (beats[mid].t <= t + 0.02) lo = mid; else hi = mid - 1; }
      return lo;
    };
    let eighth = 0, sixteenth = 0, triplet = 0, syncopated = 0, firstSync = null;
    const near = (x, target, tol) => Math.abs(x - target) <= tol;
    notes.forEach(n => {
      const i = beatAt(n.t), len = beats[i + 1].t - beats[i].t;
      if (len <= 0) return;
      const phase = Math.max(0, Math.min(1, (n.t - beats[i].t) / len));
      if (phase < ON_BEAT || phase > 1 - ON_BEAT) return;
      if (near(phase, 0.5, EIGHTH)) eighth++;
      else if (near(phase, 0.25, SIXTEENTH) || near(phase, 0.75, SIXTEENTH)) sixteenth++;
      else if (near(phase, 1 / 3, TRIPLET) || near(phase, 2 / 3, TRIPLET)) triplet++;
      // Empieza fuera del pulso y sigue sonando cuando llega el siguiente: síncopa
      if (n.t + n.dur > beats[i + 1].t + len * ON_BEAT) { syncopated++; if (firstSync == null) firstSync = n.bar; }
    });
    const total = notes.length || 1;
    const subdivision = sixteenth / total >= RHYTHM_SHARE ? "semicorcheas"
      : triplet / total >= RHYTHM_SHARE ? "tresillos"
      : (eighth + sixteenth) / total >= RHYTHM_SHARE ? "corcheas" : "negras";
    const beatS = median(beats.slice(1).map((b, i) => b.t - beats[i].t));
    return {
      beatsPerBar: perBar,
      bpm: beatS > 0 ? Math.round(60 / beatS) : 0,
      subdivision,
      syncopation: syncopated / total,
      syncopationBar: firstSync,
    };
  }

  /* ---------- Todo junto ---------- */
  /** song: { notes: [{ t, dur, string, fret, pitch, bar }], barCount, beats: [{ t, bar }] } */
  function analyze(song) {
    const notes = song.notes;
    if (!notes.length) return null;
    const roots = barRoots(notes, song.barCount);
    const key = keyOf(notes, roots);
    const names = namesFor(key);
    return {
      key,
      keyName: keyName(key),
      signature: signature(key),
      noteNames: [...new Set(notes.map(n => pc(n.pitch)))].sort((a, b) => a - b).map(p => names[p]),
      scale: scaleOf(notes, key),
      fretboard: fretboard(notes),
      intervals: intervals(notes),
      progression: progression(roots, key),
      rhythm: rhythm(notes, song.beats || []),
      relative: keyName({ tonic: (key.tonic + (key.minor ? 3 : 9)) % 12, minor: !key.minor }),
      neighbors: [keyName({ tonic: (key.tonic + 7) % 12, minor: key.minor }), keyName({ tonic: (key.tonic + 5) % 12, minor: key.minor })],
    };
  }

  /* ---------- Lo que se le cuenta a quien toca ---------- */
  const pct = (x) => `${Math.round(x * 100)} %`;
  const at = (bar) => (bar == null ? "" : ` (compás ${bar + 1})`);

  function concepts(a) {
    if (!a) return [];
    const out = [];
    const add = (level, title, text, bar = null) => out.push({ level, levelName: LEVELS[level], title, text, bar });
    const fb = a.fretboard, iv = a.intervals;

    add(1, `${a.noteNames.length} notas distintas`,
      `La línea usa ${a.noteNames.join(", ")}. Entre dos notas vecinas hay un tono (dos trastes) o un semitono (un traste): Mi–Fa y Si–Do son los únicos semitonos sin sostenido.`);

    const open = fb.openShare >= 0.1 ? ` El ${pct(fb.openShare)} de las notas son cuerdas al aire.` : "";
    add(2, `Posición del traste ${fb.position}`,
      `El ${pct(fb.positionShare)} de las notas pisadas caben entre los trastes ${fb.position} y ${fb.position + POSITION_SPAN - 1}: deja un dedo por traste y la mano casi no se mueve. En total va del traste ${fb.minFret} al ${fb.maxFret} en ${fb.strings} ${fb.strings === 1 ? "cuerda" : "cuerdas"}.${open}`);

    const sc = a.scale;
    const outside = sc.outside.length
      ? ` Se sale de la escala con ${sc.outside.map(o => o.name).join(" y ")}${at(sc.outside[0].bar)}: son notas de paso o de color, escúchalas aparte.`
      : "";
    add(3, `Escala ${sc.name} de ${a.keyName.split(" ")[0]}`,
      `Tonalidad: ${a.keyName}. Con las notas de la escala ${sc.name} (${sc.notes.join(" ")}) sale el ${pct(sc.coverage)} de la línea: si la tocas de memoria, la canción se vuelve un camino conocido.${outside}`);

    if (iv.octave.share >= SALIENT_SHARE)
      add(4, "Saltos de octava", `El ${pct(iv.octave.share)} de los saltos son de octava: la misma nota 12 trastes arriba, o dos cuerdas más arriba y dos trastes adelante. Mira la forma en el diapasón y no los trastes sueltos.`, iv.octave.bar);
    if (iv.fifth.share >= SALIENT_SHARE)
      add(4, "Raíz y quinta", `La línea salta mucho a la quinta (${pct(iv.fifth.share)} de los saltos): está una cuerda más arriba y dos trastes adelante. Raíz–quinta es la base de casi cualquier línea de bajo.`, iv.fifth.bar);
    if (iv.chromatic)
      add(4, `${iv.chromatic.down ? "Bajada" : "Subida"} cromática`, "Tres o más semitonos seguidos, traste por traste: es un cromatismo que lleva de un acorde al siguiente. Usa un dedo por traste.", iv.chromatic.bar);
    if (!out.some(c => c.level === 4) && iv.steps >= 0.6)
      add(4, "Movimiento por grados", `El ${pct(iv.steps)} de los movimientos son de uno o dos trastes: la línea camina por la escala, casi sin saltos.`);

    if (a.progression) {
      const p = a.progression;
      add(5, `Progresión ${p.degrees.join("–")}`,
        `Tomando la nota principal de cada compás como raíz del acorde, se repite ${p.degrees.join("–")} (${p.repeats} veces)${p.known ? `: es ${p.known}` : ""}. Los números romanos dicen qué grado de la escala hace de raíz; en mayúscula, acorde mayor, en minúscula, menor.`, p.bar);
    }

    if (a.rhythm) {
      const r = a.rhythm;
      const sync = r.syncopation >= 0.1 ? ` El ${pct(r.syncopation)} de las notas empiezan a contratiempo y siguen sonando en el pulso: es síncopa, cuenta «1 y 2 y» en voz alta.` : "";
      add(7, `${r.beatsPerBar}/4 en ${r.subdivision}`,
        `Compás de ${r.beatsPerBar} tiempos a unos ${r.bpm} pulsos por minuto; la figura que más se repite es la de ${r.subdivision}.${sync}`, r.syncopation >= 0.1 ? r.syncopationBar : null);
    }

    const sig = a.signature;
    const marks = sig.sharps ? `${sig.sharps} ${sig.sharps === 1 ? "sostenido" : "sostenidos"}` : sig.flats ? `${sig.flats} ${sig.flats === 1 ? "bemol" : "bemoles"}` : "ni sostenidos ni bemoles";
    add(8, "En el círculo de quintas",
      `${a.keyName} lleva ${marks}. Su relativa es ${a.relative} (mismas notas, otro centro), y sus vecinas en el círculo son ${a.neighbors[0]} y ${a.neighbors[1]}: las tonalidades a las que una canción suele ir de paseo.`);
    return out;
  }

  /* Un consejo para la parte donde más fallaste: lo que tiene de difícil esa parte */
  function tip(a, stretch) {
    if (!a || !stretch.length) return "";
    const frets = stretch.filter(n => n.fret > 0).map(n => n.fret);
    const low = frets.length ? Math.min(...frets) : 0, high = frets.length ? Math.max(...frets) : 0;
    const first = stretch[0].bar + 1, last = stretch[stretch.length - 1].bar + 1;
    const bars = first === last ? `el compás ${first}` : `los compases ${first} a ${last}`;
    const outsideNames = new Set(a.scale.outside.map(o => o.name));
    const names = namesFor(a.key);
    const strange = [...new Set(stretch.map(n => names[pc(n.pitch)]))].filter(n => outsideNames.has(n));
    if (high - low >= POSITION_SPAN + 1)
      return `En ${bars} la mano viaja del traste ${low} al ${high}: mira el cambio de posición antes de que llegue y muévete con el dedo que queda libre.`;
    if (strange.length)
      return `En ${bars} aparece ${strange.join(" y ")}, que no es de la escala ${a.scale.name}: el oído espera otra nota. Escucha esa parte sola y tararéala.`;
    if (intervals(stretch).octave.share >= 0.2)
      return `En ${bars} hay saltos de octava: piensa en la forma (dos cuerdas arriba, dos trastes adelante) y no en el número de traste.`;
    if (a.rhythm && (a.rhythm.subdivision === "semicorcheas" || a.rhythm.syncopation >= 0.15))
      return `${bars[0].toUpperCase()}${bars.slice(1)} tiene ritmo apretado. Tócalo al 70 % y cuenta en voz alta; sube de a 10 % cuando salga limpio.`;
    return `Repite ${bars} al 70 % de velocidad y súbele de a 10 % cada vez que salga limpio: así la mano aprende el camino antes que la prisa.`;
  }

  /** La tonalidad de una línea cuyas notas ya traen su compás (la misma que usan las tarjetas) */
  function songKey(notes) {
    if (!notes.length) return estimateKey(notes);
    const barCount = Math.max(...notes.map(n => n.bar)) + 1;
    return keyOf(notes, barRoots(notes, barCount));
  }

  const Theory = { analyze, concepts, tip, estimateKey, songKey, keyName, signature, LEVELS };
  if (typeof module !== "undefined" && module.exports) module.exports = Theory;
  else root.Theory = Theory;
})(typeof window !== "undefined" ? window : globalThis);
