/* Convierte notas de un MIDI en notación ABC, que abcjs dibuja como partitura.
   El MIDI solo dice cuándo suena cada nota: aquí se decide la figura, el compás, la armadura y las ligaduras.
   Una pista va en un solo pentagrama y una sola voz: si dos notas se solapan, la primera se corta donde empieza la otra. */
(function (root) {
  const UNITS_PER_QUARTER = 96;     // divisible por fusas (12) y tresillos de corchea (32)
  const QUARTER = UNITS_PER_QUARTER;
  const THIRTY_SECOND = QUARTER / 8, SIXTEENTH = QUARTER / 4, TRIPLET = QUARTER / 3;
  const ABC_UNIT = THIRTY_SECOND;   // L:1/32
  const FIGURES = [576, 384, 288, 192, 144, 96, 72, 48, 36, 24, 18, 12];  // con y sin puntillo
  const PRECISE_SHARE = 0.9;
  const LETTERS = "CDEFGAB";
  const NATURAL = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const MAJOR_KEYS = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];
  const MINOR_KEYS = ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"];
  // Perfiles de Krumhansl-Kessler, para estimar la tonalidad si el MIDI no la trae
  const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  function estimateKey(notes) {
    const histogram = new Array(12).fill(0);
    notes.forEach(n => { histogram[n.pitch % 12] += Math.min(n.dur, 2000); });
    let best = { fifths: 0, minor: false, score: -Infinity };
    for (let tonic = 0; tonic < 12; tonic++) {
      [[MAJOR_PROFILE, false], [MINOR_PROFILE, true]].forEach(([profile, minor]) => {
        const score = histogram.reduce((sum, h, pc) => sum + h * profile[(pc - tonic + 12) % 12], 0);
        if (score > best.score) {
          const major = minor ? (tonic + 3) % 12 : tonic;
          const fifths = ((major * 7 + 5) % 12) - 5;
          best = { fifths, minor, score };
        }
      });
    }
    return { fifths: best.fifths, minor: best.minor };
  }

  /* Cómo se escribe cada tono en esta tonalidad: letra y alteración */
  function spelling(key) {
    const keyAccidental = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
    const order = key.fifths >= 0 ? "FCGDAEB" : "BEADGCF";
    for (let i = 0; i < Math.abs(key.fifths); i++) keyAccidental[order[i]] = key.fifths > 0 ? 1 : -1;

    const byPitchClass = new Array(12).fill(null);
    for (const l of LETTERS) byPitchClass[(NATURAL[l] + keyAccidental[l] + 12) % 12] = [l, keyAccidental[l]];
    if (key.minor) {
      // La sensible de la tonalidad menor se escribe subiendo la séptima: C# en re menor, no Db
      const tonicName = MINOR_KEYS[key.fifths + 7][0];
      const seventh = LETTERS[(LETTERS.indexOf(tonicName) + 6) % 7];
      const acc = keyAccidental[seventh] + 1;
      byPitchClass[(NATURAL[seventh] + acc + 12) % 12] = [seventh, acc];
    }
    const direction = key.fifths >= 0 ? 1 : -1;
    for (const l of LETTERS) {
      const acc = keyAccidental[l] + direction;
      const pc = (NATURAL[l] + acc + 12) % 12;
      if (!byPitchClass[pc]) byPitchClass[pc] = [l, acc];
    }
    return { byPitchClass, keyAccidental };
  }

  function abcPitch(letter, octave) {
    if (octave >= 5) return letter.toLowerCase() + "'".repeat(octave - 5);
    return letter + ",".repeat(Math.max(0, 4 - octave));
  }

  /* Partes del compás con figuras que existen, de mayor a menor */
  function figures(length) {
    const out = [];
    let left = length;
    while (left > 0) {
      const f = FIGURES.find(x => x <= left);
      if (!f) break;
      out.push(f);
      left -= f;
    }
    return out;
  }

  function build({ notes, beats, ticksPerQuarter, key, instrument }) {
    if (!notes.length || beats.length < 2) return null;
    const toUnits = (tick) => (tick / ticksPerQuarter) * UNITS_PER_QUARTER;

    /* Tiempo a posición musical, usando la rejilla de pulsos */
    const beatMs = beats.map(b => b[0]);
    const beatPos = beats.map(b => toUnits(b[2]));
    function msToUnits(ms) {
      let lo = 0, hi = beatMs.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (beatMs[mid] <= ms) lo = mid; else hi = mid;
      }
      const span = beatMs[hi] - beatMs[lo] || 1;
      return beatPos[lo] + ((ms - beatMs[lo]) / span) * (beatPos[hi] - beatPos[lo]);
    }

    function unitsToMs(u) {
      let lo = 0, hi = beatPos.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (beatPos[mid] <= u) lo = mid; else hi = mid;
      }
      const span = beatPos[hi] - beatPos[lo] || 1;
      return beatMs[lo] + ((u - beatPos[lo]) / span) * (beatMs[hi] - beatMs[lo]);
    }

    const raw = notes.map(n => ({ start: msToUnits(n.ms), end: msToUnits(n.ms + n.dur), pitch: n.pitch }));

    /* Un MIDI de editor cae casi siempre en la rejilla; uno transcrito del audio no, y con fusas sería ilegible */
    const onGrid = raw.filter(n => {
      const toGrid = (g) => Math.abs(n.start - Math.round(n.start / g) * g);
      return Math.min(toGrid(THIRTY_SECOND), toGrid(TRIPLET)) <= 2;
    }).length;
    const precise = onGrid / raw.length >= PRECISE_SHARE;
    const baseGrid = precise ? THIRTY_SECOND : SIXTEENTH;

    /* Compases y pulsos */
    const bars = [];
    beats.forEach((b, i) => {
      if (b[1] === 1 || !bars.length) bars.push({ ms: b[0], start: beatPos[i], beats: [] });
      bars[bars.length - 1].beats.push(beatPos[i]);
    });
    bars.forEach((bar, i) => {
      const beatLen = bar.beats.length > 1 ? bar.beats[1] - bar.beats[0]
        : (bars[i + 1] ? bars[i + 1].start - bar.start : QUARTER);
      bar.beatLen = beatLen;
      bar.end = bars[i + 1] ? bars[i + 1].start : bar.beats[bar.beats.length - 1] + beatLen;
      bar.numerator = bar.beats.length;
      bar.denominator = Math.round((4 * QUARTER) / beatLen);
    });
    const allBeats = bars.flatMap(bar => bar.beats.map(start => ({ start, len: bar.beatLen, triplet: false, onsets: [] })));
    const beatOf = (u) => {
      let lo = 0, hi = allBeats.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (allBeats[mid].start <= u + 0.001) lo = mid; else hi = mid - 1;
      }
      return allBeats[lo];
    };

    /* Tresillos: el pulso se escribe así si sus ataques caen claramente mejor en esa rejilla */
    raw.forEach(n => beatOf(n.start + 1).onsets.push(n.start));
    allBeats.forEach(beat => {
      if (beat.len !== QUARTER || beat.onsets.length < 2) return;
      const error = (g) => beat.onsets.reduce((sum, u) => {
        const d = u - beat.start;
        return sum + Math.abs(d - Math.round(d / g) * g);
      }, 0);
      const tolerance = 2 * beat.onsets.length;
      beat.triplet = error(TRIPLET) <= tolerance && error(TRIPLET) * 2 < error(baseGrid);
    });
    const snap = (u) => {
      const beat = beatOf(u + 1);
      const grid = beat.triplet ? TRIPLET : Math.min(baseGrid, beat.len);
      return beat.start + Math.round((u - beat.start) / grid) * grid;
    };

    /* Ataques simultáneos en acordes; cada uno dura hasta el siguiente como mucho */
    const groups = new Map();
    raw.forEach(n => {
      const start = snap(n.start);
      const end = Math.max(snap(n.end), start + (beatOf(start).triplet ? TRIPLET : baseGrid));
      const g = groups.get(start) || { start, end: 0, pitches: new Set() };
      g.end = Math.max(g.end, end);
      g.pitches.add(n.pitch);
      groups.set(start, g);
    });
    const events = [...groups.values()].sort((a, b) => a.start - b.start);
    let shortened = 0;
    events.forEach((e, i) => {
      const next = events[i + 1] ? events[i + 1].start : Infinity;
      if (e.end > next + baseGrid) shortened++;
      e.end = Math.min(e.end, next);
      if (!precise && next - e.end <= baseGrid) e.end = next;   // sin silencios mínimos en una transcripción
    });
    const lastEnd = events[events.length - 1].end;
    while (bars.length > 1 && bars[bars.length - 1].start >= lastEnd) bars.pop();

    /* Pentagrama: bajo y guitarra se escriben una octava arriba de como suenan */
    const songKey = key || estimateKey(notes);
    const { byPitchClass, keyAccidental } = spelling(songKey);
    const avg = notes.reduce((s, n) => s + n.pitch, 0) / notes.length;
    const octaveClef = instrument === "bass" || instrument === "lead" || instrument === "rhythm";
    const clef = instrument === "bass" ? "bass-8" : octaveClef ? "treble-8" : avg >= 58 ? "treble" : "bass";
    const written = octaveClef ? 12 : 0;

    const keyName = songKey.minor ? MINOR_KEYS[songKey.fifths + 7] + "m" : MAJOR_KEYS[songKey.fifths + 7];

    /* Compás a texto */
    let eventIndex = 0;
    let previousMeter = "";
    const barTexts = bars.map((bar) => {
      const state = {};
      const noteText = (pitch) => {
        const w = pitch + written;
        const [letter, acc] = byPitchClass[w % 12];
        const natural = w - acc;
        const octave = Math.floor(natural / 12) - 1;
        const place = letter + octave;
        const current = place in state ? state[place] : keyAccidental[letter];
        let mark = "";
        if (acc !== current) {
          mark = acc === 0 ? "=" : acc > 0 ? "^".repeat(acc) : "_".repeat(-acc);
          state[place] = acc;
        }
        return mark + abcPitch(letter, octave);
      };
      const token = (event, length, tie) => {
        const size = Math.round(length / ABC_UNIT);
        if (!event) return "z" + size;
        const chord = [...event.pitches].sort((a, b) => a - b).map(noteText);
        const body = chord.length > 1 ? `[${chord.join("")}]` : chord[0];
        return body + size + (tie ? "-" : "");
      };
      const eventAt = (u) => {
        while (eventIndex < events.length && events[eventIndex].end <= u) eventIndex++;
        const e = events[eventIndex];
        return e && e.start <= u ? e : null;
      };

      /* Pedazos de cada pulso */
      const chunks = [];
      bar.beats.forEach((beatStart, b) => {
        const beat = beatOf(beatStart + 0.5);
        const beatEnd = b + 1 < bar.beats.length ? bar.beats[b + 1] : bar.end;
        if (beat.triplet) {
          chunks.push({ triplet: true, beat: b, start: beatStart, slots: [0, 1, 2].map(i => {
            const u = beatStart + i * TRIPLET;
            const e = eventAt(u);
            return { event: e, tie: !!e && e.end > u + TRIPLET };
          }) });
          return;
        }
        let u = beatStart;
        while (u < beatEnd) {
          const e = eventAt(u);
          const next = events[eventIndex];
          let stop = beatEnd;
          if (e) stop = Math.min(stop, e.end);
          else if (next && next.start < stop) stop = next.start;
          chunks.push({ event: e, start: u, end: stop, beat: b, tie: !!e && e.end > stop, onBeat: u === beatStart, whole: u === beatStart && stop === beatEnd });
          u = stop;
        }
      });

      /* Un mismo evento en pulsos enteros seguidos se une: blanca en vez de dos negras ligadas */
      const merged = [];
      chunks.forEach(c => {
        const last = merged[merged.length - 1];
        if (last && !last.triplet && !c.triplet && last.event === c.event && last.onBeat && c.onBeat && c.whole &&
            last.end === c.start && FIGURES.includes(c.end - last.start)) {
          last.end = c.end; last.tie = c.tie;
        } else merged.push({ ...c });
      });

      /* Agrupar por pulso: lo que va sin espacio se une con barra */
      const compound = bar.denominator === 8 && bar.numerator % 3 === 0;
      const groupOf = (beatIndex) => compound ? Math.floor(beatIndex / 3) : beatIndex;
      let text = "", group = null;
      bar.starts = [];   // cuándo empieza cada figura escrita, para saltar a ella al hacer clic
      merged.forEach(c => {
        const g = groupOf(c.beat);
        if (group !== null && g !== group) text += " ";
        group = g;
        if (c.triplet) {
          c.slots.forEach((_, i) => bar.starts.push(unitsToMs(c.start + i * TRIPLET)));
          text += "(3" + c.slots.map(s => token(s.event, TRIPLET * 1.5, s.tie)).join("");
          return;
        }
        const parts = figures(c.end - c.start);
        let at = c.start;
        parts.forEach((len, i) => {
          bar.starts.push(unitsToMs(at));
          at += len;
          text += token(c.event, len, c.event && (i < parts.length - 1 || c.tie));
        });
      });

      const meter = `${bar.numerator}/${bar.denominator}`;
      const change = meter !== previousMeter && previousMeter !== "" ? `[M:${meter}] ` : "";
      previousMeter = meter;
      return change + text;
    });

    const firstMeter = `${bars[0].numerator}/${bars[0].denominator}`;
    const lines = [];
    for (let i = 0; i < barTexts.length; i += 4) lines.push(barTexts.slice(i, i + 4).join(" | ") + " |");
    const abc = [
      "X:1", `M:${firstMeter}`, "L:1/32", "%%barnumbers 1",
      `K:${keyName} clef=${clef}`, ...lines,
    ].join("\n");

    return { abc, bars: bars.map(b => ({ ms: b.ms, units: b.end - b.start, starts: b.starts })), keyName, keyFromMidi: !!key, meter: firstMeter, precise, shortened };
  }

  root.ScoreBuilder = { build };
})(typeof window !== "undefined" ? window : globalThis);
