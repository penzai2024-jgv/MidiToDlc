/* Acordes de guitarra acústica: qué acorde va en cada momento, cómo se pone en el mástil, la hoja con la letra
   y si lo que entra por el micrófono es ese acorde. Solo cálculo: la pantalla está en acoustic.js. */
window.Chords = (() => {
  const LETTERS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  const SPOKEN = ["Do", "Do sostenido", "Re", "Mi bemol", "Mi", "Fa", "Fa sostenido", "Sol", "La bemol", "La", "Si bemol", "Si"];
  const KINDS = {
    "": { iv: [0, 4, 7], spoken: " mayor" }, m: { iv: [0, 3, 7], spoken: " menor" },
    7: { iv: [0, 4, 7, 10], spoken: " siete" }, m7: { iv: [0, 3, 7, 10], spoken: " menor siete" },
  };
  const OPEN_STRINGS = [40, 45, 50, 55, 59, 64];   // de la sexta (grave) a la primera
  const FINGERS = ["", "índice", "medio", "anular", "meñique"];
  const X = -1;

  // Trastes y dedos, de la sexta cuerda a la primera; cost: qué tan difícil es para quien empieza
  const OPEN_SHAPES = {
    Em: [[0, 2, 2, 0, 0, 0], [0, 2, 3, 0, 0, 0], 0.5], E: [[0, 2, 2, 1, 0, 0], [0, 2, 3, 1, 0, 0], 0.8],
    Am: [[X, 0, 2, 2, 1, 0], [0, 0, 2, 3, 1, 0], 0.8], A: [[X, 0, 2, 2, 2, 0], [0, 0, 1, 2, 3, 0], 0.9],
    D: [[X, X, 0, 2, 3, 2], [0, 0, 0, 1, 3, 2], 1], G: [[3, 2, 0, 0, 0, 3], [2, 1, 0, 0, 0, 3], 1],
    C: [[X, 3, 2, 0, 1, 0], [0, 3, 2, 0, 1, 0], 1], Dm: [[X, X, 0, 2, 3, 1], [0, 0, 0, 2, 3, 1], 1.1],
    F: [[X, X, 3, 2, 1, 1], [0, 0, 3, 2, 1, 1], 2.5], Bm: [[X, X, 4, 4, 3, 2], [0, 0, 3, 4, 2, 1], 2.5],
    E7: [[0, 2, 0, 1, 0, 0], [0, 2, 0, 1, 0, 0], 0.8], A7: [[X, 0, 2, 0, 2, 0], [0, 0, 2, 0, 3, 0], 0.8],
    D7: [[X, X, 0, 2, 1, 2], [0, 0, 0, 2, 1, 3], 1.1], G7: [[3, 2, 0, 0, 0, 1], [3, 2, 0, 0, 0, 1], 1.2],
    C7: [[X, 3, 2, 3, 1, 0], [0, 3, 2, 4, 1, 0], 1.5], B7: [[X, 2, 1, 2, 0, 2], [0, 2, 1, 3, 0, 4], 1.6],
    Em7: [[0, 2, 0, 0, 0, 0], [0, 2, 0, 0, 0, 0], 0.5], Am7: [[X, 0, 2, 0, 1, 0], [0, 0, 2, 0, 1, 0], 0.7],
    Dm7: [[X, X, 0, 2, 1, 1], [0, 0, 0, 2, 1, 1], 1.4],
  };
  // Cejillas, con la raíz en la sexta o en la quinta: trastes contados desde la raíz
  const BARRE = {
    6: { "": [[0, 2, 2, 1, 0, 0], [1, 3, 4, 2, 1, 1]], m: [[0, 2, 2, 0, 0, 0], [1, 3, 4, 1, 1, 1]], 7: [[0, 2, 0, 1, 0, 0], [1, 3, 1, 2, 1, 1]], m7: [[0, 2, 0, 0, 0, 0], [1, 3, 1, 1, 1, 1]] },
    5: { "": [[X, 0, 2, 2, 2, 0], [0, 1, 2, 3, 4, 1]], m: [[X, 0, 2, 2, 1, 0], [0, 1, 3, 4, 2, 1]], 7: [[X, 0, 2, 0, 2, 0], [0, 1, 3, 1, 4, 1]], m7: [[X, 0, 2, 0, 1, 0], [0, 1, 3, 1, 2, 1]] },
  };
  const BARRE_COST = 4;

  const mod = (n) => ((n % 12) + 12) % 12;
  const make = (root, kind) => ({ root: mod(root), kind });
  const nameOf = (c) => LETTERS[c.root] + c.kind;
  const same = (a, b) => !!a && !!b && a.root === b.root && a.kind === b.kind;
  const pitchClasses = (c) => KINDS[c.kind].iv.map(i => mod(c.root + i));
  const transposed = (c, semitones) => make(c.root + semitones, c.kind);
  // "Re", "La menor": al hablar, el mayor no se dice porque es lo normal en español
  const spokenName = (c) => SPOKEN[c.root] + (c.kind === "" ? "" : KINDS[c.kind].spoken);

  function shapeOf(chord) {
    const open = OPEN_SHAPES[nameOf(chord)];
    if (open) return { frets: open[0], fingers: open[1], cost: open[2], barre: 0 };
    const on6 = mod(chord.root - 4) || 12, on5 = mod(chord.root - 9) || 12;
    const string = on6 <= on5 ? 6 : 5, fret = Math.min(on6, on5);
    const [frets, fingers] = BARRE[string][chord.kind];
    return { frets: frets.map(f => (f === X ? X : f + fret)), fingers, cost: BARRE_COST, barre: fret };
  }

  /* Cómo se pone, dicho en palabras: lo lee la profe */
  function describe(chord) {
    const { frets, fingers, barre } = shapeOf(chord);
    const steps = [];
    if (barre) steps.push(`Acuesta el índice sobre todas las cuerdas en el traste ${barre}`);
    for (let finger = barre ? 2 : 1; finger <= 4; finger++) {
      const strings = fingers.flatMap((f, i) => (f === finger ? [6 - i] : []));
      if (!strings.length) continue;
      const fret = frets[6 - strings[0]];
      steps.push(strings.length > 1
        ? `${FINGERS[finger]} acostado en las cuerdas ${strings.slice().reverse().join(" y ")}, traste ${fret}`
        : `${FINGERS[finger]} en la cuerda ${strings[0]}, traste ${fret}`);
    }
    const first = 6 - frets.findIndex(f => f !== X);
    const strum = first === 6 ? "Rasguea las seis cuerdas" : `Rasguea desde la cuerda ${first} hacia abajo`;
    return { steps: steps.map(s => s[0].toUpperCase() + s.slice(1)), strum, firstString: first };
  }

  const pitchesOf = (chord, capo = 0) => shapeOf(chord).frets.flatMap((f, i) => (f === X ? [] : [OPEN_STRINGS[i] + f + capo]));

  /* ---------- Qué acorde suena en cada pulso ---------- */
  const OUT_PENALTY = 0.6, BASS_BONUS = 0.15, KEY_BONUS = 0.06, EXTRA_PENALTY = 0.08;
  const CHANGE_COST = 0.3, CHANGE_ON_BAR = 0.08, CHANGE_ON_HALF = 0.16;
  const MIN_SHARE = 0.12, FALLBACK_BEAT_MS = 500, RARE_SHARE = 0.04, NEVER = 1e6, SILENT_BEATS = 8;
  const MAJOR_SCALE_CHORDS = [[0, ""], [2, "m"], [4, "m"], [5, ""], [7, ""], [9, "m"]];

  function beatGrid(beats, endMs) {
    const grid = beats.length > 1 ? beats.map(b => ({ ms: b[0], bar: !!b[1] }))
      : Array.from({ length: Math.ceil(endMs / FALLBACK_BEAT_MS) + 1 }, (_, i) => ({ ms: i * FALLBACK_BEAT_MS, bar: i % 4 === 0 }));
    let inBar = 0;
    return grid.map(b => { inBar = b.bar ? 0 : inBar + 1; return { ...b, inBar }; });
  }

  function weigh(tracks, grid) {
    const cells = grid.slice(0, -1).map(() => ({ w: new Float64Array(12), bass: -1, low: Infinity }));
    for (const track of tracks) {
      for (const [ms, dur, pitch] of track.notes) {
        let i = lastAtOrBefore(grid, ms);
        // Una nota tocada un pelo antes del pulso es de ese pulso
        if (i + 1 < grid.length && grid[i + 1].ms - ms < 60) i++;
        const end = ms + Math.max(dur, 120);
        for (i = Math.max(i, 0); i < cells.length && grid[i].ms < end; i++) {
          const span = grid[i + 1].ms - grid[i].ms;
          const overlap = Math.min(end, grid[i + 1].ms) - Math.max(ms, grid[i].ms);
          if (overlap <= 0 || span <= 0) continue;
          cells[i].w[pitch % 12] += overlap / span;
          if (pitch < cells[i].low) { cells[i].low = pitch; cells[i].bass = pitch % 12; }
        }
      }
    }
    return cells;
  }

  function lastAtOrBefore(grid, ms) {
    let lo = 0, hi = grid.length - 1, at = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (grid[mid].ms <= ms) { at = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return at;
  }

  /* La tonalidad (como mayor; su relativa menor usa los mismos acordes) en la que caben más notas */
  function guessKey(cells) {
    const usage = new Float64Array(12);
    cells.forEach(c => c.w.forEach((w, i) => { usage[i] += w; }));
    const scale = [0, 2, 4, 5, 7, 9, 11];
    let best = 0, top = -1;
    for (let root = 0; root < 12; root++) {
      const sum = scale.reduce((s, i) => s + usage[mod(root + i)], 0);
      if (sum > top) { top = sum; best = root; }
    }
    return best;
  }

  /* Un acorde por pulso. Se elige la secuencia entera de mejor puntaje, en la que cambiar cuesta (menos al empezar el
     compás): así una nota de paso no inventa un acorde. simple = solo mayores y menores */
  function estimate(tracks, beats, { simple = true } = {}) {
    const used = tracks.filter(t => !t.drum && t.notes.length);
    const end = used.reduce((m, t) => t.notes.reduce((n, x) => Math.max(n, x[0] + x[1]), m), 0);
    if (!end) return { grid: [], chords: [], key: 0 };
    const grid = beatGrid(beats, end);
    const cells = weigh(used, grid);
    const key = guessKey(cells);
    const inKey = new Set(MAJOR_SCALE_CHORDS.map(([i, k]) => mod(key + i) + k));
    const kinds = simple ? ["", "m"] : ["", "m", "7", "m7"];
    const candidates = LETTERS.flatMap((_, root) => kinds.map(kind => make(root, kind)));
    const sets = candidates.map(c => pitchClasses(c));

    const scores = cells.map(({ w, bass }) => {
      const max = Math.max(...w);
      if (!max) return null;
      const kept = [...w].map(v => (v >= max * MIN_SHARE ? v : 0));
      const total = kept.reduce((a, b) => a + b, 0);
      return candidates.map((c, i) => {
        const inside = sets[i].reduce((s, pc) => s + kept[pc], 0) / total;
        return inside - OUT_PENALTY * (1 - inside) + (bass === c.root ? BASS_BONUS : 0)
          + (inKey.has(c.root + c.kind.replace("7", "")) ? KEY_BONUS : 0) - (sets[i].length > 3 ? EXTRA_PENALTY : 0);
      });
    });

    let chords = bestPath(scores, grid, candidates, simple);
    if (simple) {
      // Para empezar, sin los acordes que casi no suenan: en esos pulsos queda el más parecido de los demás
      const count = new Map();
      chords.forEach(c => count.set(c, (count.get(c) || 0) + 1));
      const kept = candidates.map(c => (count.get(c) || 0) >= chords.length * RARE_SHARE);
      if (kept.some(Boolean)) chords = bestPath(scores.map(row => row && row.map((v, i) => (kept[i] ? v : -NEVER))), grid, candidates, simple);
    }
    blankSilences(chords, scores);
    return { grid, chords, key };
  }

  function bestPath(scores, grid, candidates, simple) {
    let running = new Float64Array(candidates.length);
    const from = [];
    scores.forEach((row, i) => {
      const { inBar } = grid[i];
      const cost = inBar === 0 ? CHANGE_ON_BAR : inBar === 2 ? CHANGE_ON_HALF : CHANGE_COST * (simple ? 1.5 : 1);
      let top = 0;
      running.forEach((v, c) => { if (v > running[top]) top = c; });
      const next = new Float64Array(candidates.length), back = new Int16Array(candidates.length);
      for (let c = 0; c < candidates.length; c++) {
        const change = running[top] - cost > running[c];
        back[c] = change ? top : c;
        next[c] = (change ? running[top] - cost : running[c]) + (row ? row[c] : 0);
      }
      from.push(back);
      running = next;
    });
    let at = running.indexOf(Math.max(...running));
    const chords = new Array(scores.length);
    for (let i = scores.length - 1; i >= 0; i--) { chords[i] = candidates[at]; at = from[i][at]; }
    return chords;
  }

  /* Antes de la primera nota, después de la última y en los silencios largos no hay acorde */
  function blankSilences(chords, scores) {
    for (let i = 0; i < scores.length;) {
      if (scores[i]) { i++; continue; }
      let j = i;
      while (j < scores.length && !scores[j]) j++;
      if (i === 0 || j === scores.length || j - i >= SILENT_BEATS) chords.fill(null, i, j);
      i = j;
    }
  }

  /* Un compás por ficha: { a, b, beats, chord }, en segundos de la canción */
  function toTokens({ grid, chords }) {
    const tokens = [];
    chords.forEach((chord, i) => {
      if (!chord) return;
      const last = tokens[tokens.length - 1];
      const next = { a: grid[i].ms / 1000, b: grid[i + 1].ms / 1000 };
      if (last && same(last.chord, chord) && !grid[i].bar && last.beat === i - 1) { last.b = next.b; last.beats++; last.beat = i; }
      else tokens.push({ ...next, beats: 1, beat: i, chord });
    });
    return tokens.map(({ beat, ...t }) => t);
  }

  /* ---------- Cejilla: en qué traste quedan los acordes más fáciles ---------- */
  const MAX_CAPO = 7, CAPO_COST = 0.12;

  function bestCapo(tokens) {
    const time = new Map();
    let total = 0;
    tokens.forEach(t => { const k = nameOf(t.chord); const e = time.get(k) || { chord: t.chord, s: 0 }; e.s += t.b - t.a; total += t.b - t.a; time.set(k, e); });
    let best = { capo: 0, cost: Infinity };
    for (let capo = 0; capo <= MAX_CAPO; capo++) {
      let cost = capo ? 0.15 + capo * CAPO_COST : 0;
      time.forEach(({ chord, s }) => { cost += shapeOf(transposed(chord, -capo)).cost * (s / total); });
      if (cost < best.cost - 1e-9) best = { capo, cost };
    }
    return best.capo;
  }

  const withCapo = (tokens, capo) => tokens.map(t => ({ ...t, real: t.chord, chord: transposed(t.chord, -capo) }));

  /* Los acordes de la canción, en el orden en que conviene aprenderlos: el más fácil primero */
  function uniqueChords(tokens) {
    const seen = new Map();
    tokens.forEach(t => {
      const k = nameOf(t.chord);
      if (!seen.has(k)) seen.set(k, { chord: t.chord, real: t.real || t.chord, seconds: 0 });
      seen.get(k).seconds += t.b - t.a;
    });
    return [...seen.values()].sort((a, b) => shapeOf(a.chord).cost - shapeOf(b.chord).cost || b.seconds - a.seconds);
  }

  /* ---------- Hoja: los acordes encima de la sílaba en la que caen ---------- */
  const ROW_BEATS = 8, STANZA_GAP_S = 5, EARLY_S = 0.15;

  function lyricLines(syllables) {
    const lines = [];
    let line = null;
    (syllables || []).forEach(s => {
      if (!line) { line = []; lines.push(line); }
      if (s.w) line.push(s);
      if (s.e) line = null;
    });
    return lines.filter(l => l.length).map(l => ({ syllables: l, start: l[0].t, end: Math.max(...l.map(s => s.t + s.d)) }));
  }

  /* Filas { kind: "line" | "chords", a, b, pieces: [{ token, text, t }] } y secciones { name, row } */
  function buildSheet(tokens, syllables) {
    const lines = lyricLines(syllables);
    const rows = [];
    const free = (list, kind) => {
      // Dos compases por fila: así se ve la frase que se repite
      let row = null, beats = 0;
      list.forEach(token => {
        if (!row || beats + token.beats > ROW_BEATS) { row = { kind: "chords", part: kind, pieces: [] }; rows.push(row); beats = 0; }
        row.pieces.push({ token, text: "", t: token.a });
        beats += token.beats;
      });
    };
    let at = 0;
    const takeUntil = (test) => { const from = at; while (at < tokens.length && test(tokens[at])) at++; return tokens.slice(from, at); };
    // Lo que suena entero antes de que entre la voz es la introducción
    free(takeUntil(t => lines.length ? t.b <= lines[0].start + EARLY_S : true), lines.length ? "intro" : "free");
    lines.forEach((line, n) => {
      const next = lines[n + 1];
      const own = takeUntil(t => !next || t.b <= next.start + EARLY_S);
      const inside = own.filter(t => t.a < line.end + EARLY_S);
      const rest = own.slice(inside.length);
      // Uno o dos acordes sueltos tras la voz se quedan en su línea; más que eso es un puente sin letra
      const tail = rest.length <= 2 ? rest : [];
      rows.push({ kind: "line", stanza: !!next && next.start - line.end > STANZA_GAP_S, pieces: place(inside.concat(tail), line) });
      if (rest.length > 2) free(rest, next ? "bridge" : "outro");
    });
    rows.forEach(r => {
      const times = r.pieces.flatMap(p => (p.token ? [p.token.a] : p.t != null ? [p.t] : []));
      r.a = Math.min(...times);
      r.b = Math.max(...r.pieces.map(p => (p.token ? p.token.b : p.t)));
    });
    return { rows, sections: nameSections(rows) };
  }

  function place(list, line) {
    const pieces = [];
    let k = 0;
    line.syllables.forEach((s, i) => {
      const text = s.w + (s.j || i === line.syllables.length - 1 ? "" : " ");
      const nextT = line.syllables[i + 1]?.t ?? Infinity;
      // El acorde va en la sílaba que suena con él; si cae entre dos, en la más cercana
      let used = false;
      while (k < list.length && (list[k].a <= s.t + EARLY_S || list[k].a - s.t < nextT - list[k].a)) {
        if (list[k].a > line.end + EARLY_S) break;
        if (list[k].a < s.t - EARLY_S && (list[k + 1]?.a ?? Infinity) <= s.t + EARLY_S) { pieces.push({ token: list[k], text: "", t: list[k].a }); k++; continue; }
        if (used) { pieces.push({ token: list[k], text: "", t: list[k].a }); k++; continue; }
        pieces.push({ token: list[k], text, t: s.t }); used = true; k++;
      }
      if (!used) pieces.push({ token: null, text, t: s.t });
    });
    for (; k < list.length; k++) pieces.push({ token: list[k], text: "", t: list[k].a });
    return pieces;
  }

  const plain = (row) => row.pieces.map(p => p.text).join("").toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "").trim();

  const CHORUS_REPEATS = 4, CHORUS_LINES = 2;

  /* Qué líneas son del coro: las que más se repiten, de a dos o más seguidas */
  function chorusLines(rows) {
    const texts = rows.map(r => (r.kind === "line" ? plain(r) : ""));
    const count = new Map();
    texts.filter(l => l.length > 3).forEach(l => count.set(l, (count.get(l) || 0) + 1));
    const most = Math.max(0, ...count.values());
    const needed = Math.max(2, Math.min(CHORUS_REPEATS, Math.ceil(most / 2)));
    const marks = texts.map(l => (count.get(l) || 0) >= needed);
    return marks.map((on, i) => {
      if (!on) return false;
      let from = i, to = i;
      while (marks[from - 1]) from--;
      while (marks[to + 1]) to++;
      return to - from + 1 >= CHORUS_LINES;
    });
  }

  /* Intro, partes, coro, puentes sin letra y final */
  function nameSections(rows) {
    const chorus = chorusLines(rows);
    const names = { intro: "Intro", bridge: "Instrumental", outro: "Final", free: "Acordes" };
    const sections = [];
    let last = null, parts = 0, choruses = 0;
    rows.forEach((r, i) => {
      const type = r.kind === "line" ? (chorus[i] ? "chorus" : "part") : r.part;
      if (type === last && !(rows[i - 1].stanza && type === "part")) return;
      last = type;
      sections.push({ name: names[type] || (type === "chorus" ? `Coro ${++choruses}` : `Parte ${++parts}`), row: i });
    });
    return sections;
  }

  /* ---------- Micrófono: ¿suena este acorde? ---------- */
  const NOTE_PRESENT = 0.22;

  function fit(chroma, chord) {
    const total = chroma.reduce((a, b) => a + b, 0);
    if (!total) return { inside: 0, present: 0, missing: pitchClasses(chord) };
    const max = Math.max(...chroma);
    const pcs = pitchClasses(chord);
    const missing = pcs.filter(pc => chroma[pc] < max * NOTE_PRESENT);
    return { inside: pcs.reduce((s, pc) => s + chroma[pc], 0) / total, present: pcs.length - missing.length, missing };
  }

  /* Cómo se ve un acorde en el análisis: sus notas y los primeros armónicos de cada una, cada vez más débiles */
  const HARMONICS = 6, HARMONIC_DECAY = 0.5, ALIKE_OK = 0.8, OTHER_MARGIN = 0.02;
  const expected = new Map();
  function profile(chord) {
    const key = chord.root + chord.kind;
    if (!expected.has(key)) {
      const p = new Float64Array(12);
      pitchClasses(chord).forEach(pc => { for (let h = 1; h <= HARMONICS; h++) p[Math.round(pc + 12 * Math.log2(h)) % 12] += HARMONIC_DECAY ** (h - 1); });
      const size = Math.hypot(...p);
      expected.set(key, p.map(v => v / size));
    }
    return expected.get(key);
  }

  /* Parecido entre lo que suena y el acorde, de 0 a 1 */
  function alike(chroma, chord) {
    const size = Math.hypot(...chroma), p = profile(chord);
    return size ? chroma.reduce((s, v, i) => s + v * p[i], 0) / size : 0;
  }

  const TRIADS = Array.from({ length: 12 }, (_, root) => [make(root, ""), make(root, "m")]).flat();

  /* Acierta si lo que suena se parece al acorde más que a cualquier otro de la canción, y que a los demás mayores y
     menores. Los de la misma raíz no compiten: Sol y Sol séptima valen igual para quien empieza */
  function matches(chroma, chord, others = []) {
    const own = alike(chroma, chord);
    const rival = (o) => o.root !== chord.root || (o.kind.startsWith("m") !== chord.kind.startsWith("m"));
    return own >= ALIKE_OK && others.every(o => !rival(o) || alike(chroma, o) < own) && TRIADS.every(o => !rival(o) || alike(chroma, o) <= own + OTHER_MARGIN);
  }

  /* El acorde de la lista que más se parece a lo que suena: para decir «eso fue un Do» */
  function heardAs(chroma, list) {
    return list.filter(c => matches(chroma, c, list)).sort((a, b) => alike(chroma, b) - alike(chroma, a))[0] || null;
  }

  return {
    make, nameOf, spokenName, same, pitchClasses, transposed, shapeOf, describe, pitchesOf, OPEN_STRINGS,
    estimate, toTokens, bestCapo, withCapo, uniqueChords, buildSheet, matches, heardAs, fit,
  };
})();
