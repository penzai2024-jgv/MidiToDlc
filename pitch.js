/* Oído de "Aprende la canción": qué nota entra por el micrófono, cuándo se atacó, y si es la que tocaba. */
(() => {
  const BLOCK_SIZE = 256;
  const ANALYSIS_BLOCKS = 4;
  const PITCH_WINDOW = 4096;
  const SPECTRUM_SIZE = 8192;
  const MIN_FREQ = 35, MAX_FREQ = 1500;
  const YIN_THRESHOLD = 0.15, YIN_ACCEPT = 0.35;
  const MIN_GATE = 0.004, GATE_OVER_NOISE = 3;
  const NOISE_RISE = 1.002, NOISE_FALL = 0.9;
  const ONSET_RATIO = 1.5, ONSET_HISTORY = 8, ONSET_GAP_S = 0.06;
  const CHROMA_MIN_FREQ = 70, CHROMA_MAX_FREQ = 5000;
  const PEAK_FLOOR = 0.03, PEAK_TOLERANCE = 0.4;
  // Para acordes enteros de guitarra: los armónicos altos (cuerdas brillantes, micrófono de celular) pesan menos
  const STRUM_MAX_FREQ = 1600, STRUM_FLOOR = 0.05, STRUM_FULL_FREQ = 200;

  class FFT {
    constructor(size) {
      this.size = size;
      this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos(2 * Math.PI * i / size));
      this.sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin(2 * Math.PI * i / size));
      this.rev = new Uint32Array(size);
      const bits = Math.log2(size);
      for (let i = 0; i < size; i++) {
        let r = 0;
        for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
        this.rev[i] = r;
      }
    }

    /* En el mismo lugar; inverse no divide por el tamaño */
    run(re, im, inverse = false) {
      const { size, cos, sin, rev } = this;
      for (let i = 0; i < size; i++) {
        const j = rev[i];
        if (j > i) {
          let t = re[i]; re[i] = re[j]; re[j] = t;
          t = im[i]; im[i] = im[j]; im[j] = t;
        }
      }
      const sign = inverse ? 1 : -1;
      for (let len = 2; len <= size; len *= 2) {
        const half = len / 2, step = size / len;
        for (let start = 0; start < size; start += len) {
          for (let k = 0; k < half; k++) {
            const wr = cos[k * step], wi = sign * sin[k * step];
            const a = start + k, b = a + half;
            const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
            re[b] = re[a] - tr; im[b] = im[a] - ti;
            re[a] += tr; im[a] += ti;
          }
        }
      }
    }
  }

  const fft = new FFT(SPECTRUM_SIZE);
  const hann = Float64Array.from({ length: SPECTRUM_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SPECTRUM_SIZE - 1)));

  class PitchTracker {
    /* strums: se escuchan acordes rasgueados de una guitarra que puede estar algo desafinada */
    constructor(sampleRate, { strums = false } = {}) {
      this.sampleRate = sampleRate;
      this.strums = strums;
      this.ring = new Float32Array(SPECTRUM_SIZE);
      this.head = 0;
      this.blocks = 0;
      this.history = [];
      this.noise = MIN_GATE;
      this.lastOnset = -Infinity;
      this.pendingOnset = null;
      this.level = 0;
      this.re = new Float64Array(SPECTRUM_SIZE);
      this.im = new Float64Array(SPECTRUM_SIZE);
      this.magnitude = new Float64Array(SPECTRUM_SIZE / 2);
      this.energy = new Float64Array(PITCH_WINDOW + 1);
      this.diff = new Float64Array(PITCH_WINDOW);
    }

    /* Recibe un bloque. Cada cuatro devuelve un análisis; time es la hora de su primera muestra */
    push(samples, time, wantChord) {
      let sum = 0;
      for (let i = 0; i < samples.length; i++) {
        this.ring[this.head] = samples[i];
        this.head = (this.head + 1) % SPECTRUM_SIZE;
        sum += samples[i] * samples[i];
      }
      const rms = Math.sqrt(sum / samples.length);
      this.level = rms;
      this.detectOnset(rms, time);
      if (++this.blocks % ANALYSIS_BLOCKS) return null;
      const end = time + samples.length / this.sampleRate;
      const frame = { time: end, level: rms, onset: this.pendingOnset, ...this.detectPitch(rms) };
      this.pendingOnset = null;
      if (wantChord && rms > this.gate()) frame.chroma = this.chroma();
      return frame;
    }

    gate() { return Math.max(MIN_GATE, this.noise * GATE_OVER_NOISE); }

    /* Ataque: la energía sube de golpe sobre lo que venía sonando */
    detectOnset(rms, time) {
      const past = this.history.reduce((a, b) => a + b, 0) / (this.history.length || 1);
      if (rms > this.gate() && rms > past * ONSET_RATIO && time - this.lastOnset > ONSET_GAP_S) {
        this.lastOnset = time;
        this.pendingOnset = time;
      }
      this.history.push(rms);
      if (this.history.length > ONSET_HISTORY) this.history.shift();
      // El ruido de fondo baja rápido al silencio y sube muy despacio; lo que se toca no cuenta como ruido
      if (rms < this.noise) this.noise = Math.max(this.noise * NOISE_FALL, rms);
      else if (rms < this.gate()) this.noise *= NOISE_RISE;
    }

    /* YIN, con la autocorrelación por FFT para que no pese en cada cuadro */
    detectPitch(rms) {
      if (rms <= this.gate()) return { midi: null };
      const { re, im, energy, diff, ring, sampleRate } = this;
      re.fill(0); im.fill(0);
      energy[0] = 0;
      const start = (this.head - PITCH_WINDOW + SPECTRUM_SIZE) % SPECTRUM_SIZE;
      for (let i = 0; i < PITCH_WINDOW; i++) {
        const x = ring[(start + i) % SPECTRUM_SIZE];
        re[i] = x;
        energy[i + 1] = energy[i] + x * x;
      }
      fft.run(re, im);
      for (let i = 0; i < SPECTRUM_SIZE; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
      fft.run(re, im, true);
      const minLag = Math.floor(sampleRate / MAX_FREQ);
      const maxLag = Math.min(Math.ceil(sampleRate / MIN_FREQ), PITCH_WINDOW / 2);
      let running = 0;
      diff[0] = 1;
      for (let lag = 1; lag <= maxLag; lag++) {
        const d = energy[PITCH_WINDOW - lag] + energy[PITCH_WINDOW] - energy[lag] - 2 * re[lag] / SPECTRUM_SIZE;
        running += d;
        diff[lag] = running > 0 ? d * lag / running : 1;
      }
      let best = -1;
      for (let lag = minLag; lag < maxLag; lag++) {
        if (diff[lag] < YIN_THRESHOLD && diff[lag] <= diff[lag + 1] && diff[lag] <= diff[lag - 1]) { best = lag; break; }
      }
      if (best < 0) {
        let low = YIN_ACCEPT;
        for (let lag = minLag; lag < maxLag; lag++) if (diff[lag] < low) { low = diff[lag]; best = lag; }
        if (best < 0) return { midi: null };
      }
      const a = diff[best - 1], b = diff[best], c = diff[best + 1];
      const curve = a + c - 2 * b;
      const lag = best + (curve > 0 ? (a - c) / (2 * curve) : 0);
      const midi = 69 + 12 * Math.log2(sampleRate / lag / 440);
      return { midi, clarity: 1 - b };
    }

    /* Cuánto suena cada una de las 12 notas, sin importar la octava: por picos, para no confundir vecinas */
    chroma() {
      const { re, im, ring, magnitude, sampleRate, strums } = this;
      const floor = strums ? STRUM_FLOOR : PEAK_FLOOR;
      for (let i = 0; i < SPECTRUM_SIZE; i++) {
        re[i] = ring[(this.head + i) % SPECTRUM_SIZE] * hann[i];
        im[i] = 0;
      }
      fft.run(re, im);
      const low = Math.ceil(CHROMA_MIN_FREQ * SPECTRUM_SIZE / sampleRate);
      const high = Math.min(Math.floor((strums ? STRUM_MAX_FREQ : CHROMA_MAX_FREQ) * SPECTRUM_SIZE / sampleRate), SPECTRUM_SIZE / 2 - 2);
      let top = 0;
      for (let i = low - 1; i <= high + 1; i++) {
        magnitude[i] = Math.hypot(re[i], im[i]);
        top = Math.max(top, magnitude[i]);
      }
      const peaks = [];
      let sin = 0, cos = 0;
      for (let i = low; i <= high; i++) {
        const m = magnitude[i];
        if (m < top * floor || m <= magnitude[i - 1] || m < magnitude[i + 1]) continue;
        const a = Math.log(magnitude[i - 1] + 1e-12), b = Math.log(m + 1e-12), c = Math.log(magnitude[i + 1] + 1e-12);
        const curve = a + c - 2 * b;
        const bin = i + (curve < 0 ? (a - c) / (2 * curve) : 0);
        const freq = bin * sampleRate / SPECTRUM_SIZE;
        const midi = 69 + 12 * Math.log2(freq / 440);
        const weight = Math.sqrt(m) * (strums ? Math.min(1, STRUM_FULL_FREQ / freq) : 1);
        peaks.push({ midi, weight });
        sin += weight * Math.sin(2 * Math.PI * midi);
        cos += weight * Math.cos(2 * Math.PI * midi);
      }
      // Cuánto está corrida toda la guitarra respecto a La 440, para no repartir cada nota entre dos vecinas
      const shift = strums ? Math.atan2(sin, cos) / (2 * Math.PI) : 0;
      const notes = new Float64Array(12);
      for (const { midi, weight } of peaks) {
        const nearest = Math.round(midi - shift);
        if (Math.abs(midi - shift - nearest) <= PEAK_TOLERANCE) notes[nearest % 12] += weight;
      }
      return notes;
    }
  }

  /* ---------- Validar ---------- */
  const HIT_WINDOW_S = 0.15;
  const PERFECT_S = 0.05, GOOD_S = 0.1;
  const DECIDE_S = 0.25;          // cuánto después del ataque se sigue esperando a que la nota se defina
  const STABLE_FRAMES = 2;
  const WRONG_FRAMES = 3;
  const ATTACK_SETTLE_FRAMES = 7;  // al atacar, la ventana de análisis aún tiene la nota anterior
  const FRAME_LAG_S = 0.045;      // una nota nueva se ve en el análisis cuando ya llenó media ventana
  const PITCH_TOLERANCE = 0.6;
  const OCTAVE = 12;
  const STRUM_S = 0.1;
  const CHORD_SHARE = 0.75;        // de las notas distintas del acorde, cuántas tienen que sonar
  const CHORD_PRESENT = 0.3;       // frente a la nota más fuerte
  const CHORD_INSIDE = 0.55;       // parte del sonido que debe caer en notas del acorde

  const POINTS_PERFECT = 100, POINTS_GOOD = 75, POINTS_OFF = 50;
  const MILESTONES = [10, 25, 50, 100];

  /* ×1 sin racha; cada hito sube uno */
  const multiplier = (streak) => 1 + MILESTONES.filter(m => streak >= m).length;

  class NoteJudge {
    /* gems: [{ t, pitches }] en orden. rate: velocidad de reproducción; las ventanas se miden en tiempo real */
    constructor(gems, onResult) {
      this.gems = gems;
      this.onResult = onResult;
      this.hitWindow = HIT_WINDOW_S;
      this.reset(0);
    }

    /* Desde fromPos en adelante, o solo el tramo hasta toPos: lo ya calificado fuera del tramo se conserva para el mapa */
    reset(fromPos, toPos = Infinity) {
      this.stats = { hits: 0, misses: 0, perfect: 0, good: 0, early: 0, late: 0, totalError: 0, streak: 0, bestStreak: 0, retries: 0, waited: 0, points: 0 };
      this.next = 0;
      this.onset = null;
      this.pitchStart = null;
      this.lastHeard = null;
      this.sameFrames = 0;
      this.waitAttack = false;
      this.gems.forEach(g => {
        const inside = g.t >= fromPos && g.t < toPos;
        if (!inside && toPos !== Infinity) {
          if (g.state === "pending") g.state = "skipped";
          return;
        }
        g.state = inside ? "pending" : "skipped";
        g.match = 0;
        g.errorMs = null;
        g.wrong = null;      // la nota que sonó en su lugar
        g.votes = {};
        g.partial = false;   // sonó algo, pero no este acorde
        g.offMs = null;      // la nota correcta, fuera de tiempo
        g.reason = null;
        g.hitAt = null;
        g.waited = false;
        g.retried = false;
      });
      this.current();
    }

    /* La primera nota que falta por tocar */
    current() {
      while (this.next < this.gems.length && this.gems[this.next].state !== "pending") this.next++;
      return this.gems[this.next] || null;
    }

    /* Modo espérame: la canción se detuvo en esta nota; lo que ya venía sonando no cuenta como tocarla */
    beginWait(gem) {
      this.waitAttack = false;
      this.onset = null;
      this.pitchStart = null;
      this.sameFrames = 0;
      gem.match = 0;
      gem.waited = true;
    }

    startAttack() {
      if (!this.waitAttack) this.attackFrames = 0;
      this.waitAttack = true;
    }

    listen(gem, frame) {
      const rounded = frame.midi == null ? null : Math.round(frame.midi);
      if (rounded !== this.lastHeard) {
        this.lastHeard = rounded;
        this.sameFrames = 0;
        if (rounded != null) this.startAttack();
      }
      this.sameFrames++;
      this.attackFrames++;
      if (frame.onset) this.startAttack();
      const matched = this.matches(gem, frame);
      gem.match = matched ? gem.match + 1 : 0;
      if (matched) {
        if (!this.waitAttack || gem.match < STABLE_FRAMES) return;
        gem.state = "hit";
        gem.hitAt = performance.now();
        gem.wrong = null;
        gem.partial = false;
        this.record(gem);
        return;
      }
      const chord = gem.pitches.length > 1;
      if (!this.waitAttack || this.attackFrames < ATTACK_SETTLE_FRAMES || this.sameFrames < WRONG_FRAMES || (chord ? !frame.chroma : rounded == null)) return;
      // Cada ataque es un solo intento
      this.waitAttack = false;
      if (chord) gem.partial = true;
      else gem.wrong = rounded;
      if (!gem.retried) this.stats.retries++;
      gem.retried = true;
      this.stats.streak = 0;
      this.onWrong?.(gem);
    }

    /* Se la saltó sin tocarla */
    skipWait(gem) {
      gem.state = "miss";
      gem.reason = gem.wrong != null || gem.partial ? "wrong" : "silent";
      this.record(gem);
    }

    matches(gem, frame) {
      if (gem.pitches.length > 1) {
        if (!frame.chroma) return false;
        const classes = [...new Set(gem.pitches.map(p => p % 12))];
        const top = Math.max(...frame.chroma);
        const total = frame.chroma.reduce((a, b) => a + b, 0);
        const inside = classes.reduce((sum, c) => sum + frame.chroma[c], 0);
        const present = classes.filter(c => frame.chroma[c] >= top * CHORD_PRESENT).length;
        return present >= Math.ceil(classes.length * CHORD_SHARE) && inside >= total * CHORD_INSIDE;
      }
      if (frame.midi == null) return false;
      // El detector a veces lee la octava del armónico: la misma nota en otra octava también vale
      const distance = Math.abs(frame.midi - gem.pitches[0]);
      return distance <= PITCH_TOLERANCE || Math.abs(distance - OCTAVE) <= PITCH_TOLERANCE;
    }

    /* frame.pos y frame.onsetPos están en segundos de la canción */
    update(frame, rate) {
      const window = this.hitWindow * rate, decide = DECIDE_S * rate;
      // Al rasguear, cada cuerda es otro golpe: el ataque del acorde sigue siendo el primero
      const strumming = this.onset && !this.onset.used && frame.onsetPos - this.onset.pos < STRUM_S * rate;
      if (frame.onsetPos != null && !strumming) this.onset = { pos: frame.onsetPos, used: false };
      const rounded = frame.midi == null ? null : Math.round(frame.midi);
      if (rounded !== this.lastHeard) {
        this.pitchStart = rounded == null ? null : { pos: frame.pos - FRAME_LAG_S * rate, used: false };
        this.lastHeard = rounded;
        this.sameFrames = 0;
      }
      this.sameFrames++;
      const fresh = [this.onset, this.pitchStart].filter(a => a && !a.used).reduce((a, b) => !a || b.pos > a.pos ? b : a, null);

      const candidates = [];
      for (let i = this.next; i < this.gems.length; i++) {
        const g = this.gems[i];
        if (g.t - window > frame.pos) break;
        if (g.state !== "pending") continue;
        if (frame.pos > g.t + window + decide) {
          g.state = "miss";
          g.reason = g.offMs != null ? "timing" : g.wrong != null || g.partial ? "wrong" : "silent";
          this.record(g);
          continue;
        }
        const matched = this.matches(g, frame);
        g.match = matched ? g.match + 1 : 0;
        if (matched) {
          g.wrong = null;
          g.votes = {};
          g.partial = false;
        } else if (fresh && this.sameFrames >= STABLE_FRAMES && Math.abs(fresh.pos - g.t) <= window) {
          // Lo que suena puede ser la nota siguiente, tocada un poco antes
          const next = this.gems[i + 1];
          if (!next || next.t - g.t > window * 2 || !this.matches(next, frame)) {
            if (g.pitches.length > 1) g.partial = !!frame.chroma;
            else if (rounded != null) {
              // La más repetida: el detector puede saltar de octava en un cuadro suelto
              g.votes[rounded] = (g.votes[rounded] || 0) + 1;
              if (g.wrong == null || g.votes[rounded] > g.votes[g.wrong]) g.wrong = rounded;
            }
          }
        }
        if (g.match >= STABLE_FRAMES) candidates.push(g);
      }
      while (this.next < this.gems.length && this.gems[this.next].state !== "pending") this.next++;
      if (!candidates.length) return;

      // Un ataque vale para una sola nota: la que más cerca le quede
      const attack = (this.onset && !this.onset.used && frame.pos - this.onset.pos <= decide) ? this.onset
        : (this.pitchStart && !this.pitchStart.used && candidates[0].pitches.length === 1) ? this.pitchStart : null;
      if (!attack) return;
      const gem = candidates.reduce((a, b) => Math.abs(b.t - attack.pos) < Math.abs(a.t - attack.pos) ? b : a);
      if (Math.abs(gem.t - attack.pos) > window) {
        gem.offMs = (attack.pos - gem.t) / rate * 1000;
        return;
      }
      // El golpe y el cambio de nota de un mismo ataque ya no valen para otra nota
      [this.onset, this.pitchStart].forEach(a => { if (a && Math.abs(a.pos - attack.pos) < STRUM_S * rate) a.used = true; });
      gem.state = "hit";
      gem.hitAt = performance.now();
      gem.errorMs = (attack.pos - gem.t) / rate * 1000;
      this.record(gem);
    }

    record(gem) {
      const s = this.stats;
      if (gem.state === "hit" && gem.waited) {
        s.hits++;
        s.waited++;
        s.streak++;
        s.bestStreak = Math.max(s.bestStreak, s.streak);
      } else if (gem.state === "hit") {
        const off = Math.abs(gem.errorMs) / 1000;
        s.hits++;
        s.totalError += gem.errorMs;
        s.streak++;
        s.bestStreak = Math.max(s.bestStreak, s.streak);
        s.points += (off <= PERFECT_S ? POINTS_PERFECT : off <= GOOD_S ? POINTS_GOOD : POINTS_OFF) * multiplier(s.streak);
        if (off <= PERFECT_S) s.perfect++;
        else if (off <= GOOD_S) s.good++;
        else if (gem.errorMs < 0) s.early++;
        else s.late++;
      } else {
        s.misses++;
        s.streak = 0;
      }
      this.onResult?.(gem);
    }
  }

  /* Califica un teclado MIDI: cada tecla dice su nota exacta y cuándo se tocó, así que no hay nada que adivinar.
     Vale la misma nota en cualquier octava, porque un teclado corto no cubre el registro del instrumento. */
  const classOf = (pitch) => ((pitch % OCTAVE) + OCTAVE) % OCTAVE;
  const classesOf = (gem) => [...new Set(gem.pitches.map(classOf))];
  const enough = (gem, count) => count >= Math.ceil(classesOf(gem).length * CHORD_SHARE);

  class KeyJudge extends NoteJudge {
    reset(fromPos, toPos = Infinity) {
      super.reset(fromPos, toPos);
      this.gems.forEach(g => { if (g.state === "pending") g.got = null; });
    }

    /* Da por falladas las que ya pasaron */
    tick(pos, rate) {
      const late = (this.hitWindow + DECIDE_S) * rate;
      for (let gem = this.current(); gem && pos > gem.t + late; gem = this.current()) {
        if (gem.got) gem.partial = true;
        gem.state = "miss";
        gem.reason = gem.offMs != null ? "timing" : gem.wrong != null || gem.partial ? "wrong" : "silent";
        this.record(gem);
      }
    }

    /* pos: el segundo de la canción en que se tocó la tecla */
    press(pitch, pos, rate) {
      this.tick(pos, rate);
      const window = this.hitWindow * rate, reach = window + DECIDE_S * rate;
      const key = classOf(pitch);
      const away = (g) => Math.abs(g.t - pos);
      const nearest = (list) => list.reduce((a, b) => !a || away(b) < away(a) ? b : a, null);
      const near = this.gems.filter(g => g.state === "pending" && away(g) <= reach);
      const inTime = near.filter(g => away(g) <= window);
      const fits = (g) => classesOf(g).includes(key) && !g.got?.has(key);

      const gem = nearest(inTime.filter(fits));
      if (gem) {
        gem.got = gem.got || new Map();
        gem.got.set(key, pos);
        if (!enough(gem, gem.got.size)) return;
        gem.state = "hit";
        gem.hitAt = performance.now();
        gem.wrong = null;
        gem.partial = false;
        // Un acorde se mide desde su primera tecla, como el rasgueo
        gem.errorMs = (Math.min(...gem.got.values()) - gem.t) / rate * 1000;
        this.record(gem);
        return;
      }
      // Las teclas que sobran de un acorde que ya se dio por bueno
      if (this.gems.some(g => g.state === "hit" && g.pitches.length > 1 && away(g) <= window && classesOf(g).includes(key))) return;
      const untimely = nearest(near.filter(g => g.pitches.length === 1 && fits(g)));
      if (untimely) { untimely.offMs = (pos - untimely.t) / rate * 1000; return; }
      const missed = nearest(inTime);
      if (!missed) return;
      if (missed.pitches.length > 1) missed.partial = true;
      else missed.wrong = pitch;
    }

    beginWait(gem) {
      super.beginWait(gem);
      gem.got = null;
    }

    /* Modo espérame. held: las notas que están abajo en este momento */
    pressWaiting(gem, pitch, held) {
      const classes = classesOf(gem);
      const right = classes.includes(classOf(pitch));
      if (right && enough(gem, new Set(held.map(classOf).filter(c => classes.includes(c))).size)) {
        gem.state = "hit";
        gem.hitAt = performance.now();
        gem.wrong = null;
        gem.partial = false;
        this.record(gem);
        return;
      }
      if (right) return;   // va armando el acorde
      if (gem.pitches.length > 1) gem.partial = true;
      else gem.wrong = pitch;
      if (!gem.retried) this.stats.retries++;
      gem.retried = true;
      this.stats.streak = 0;
      this.onWrong?.(gem);
    }
  }

  Object.assign(window, { PitchTracker, NoteJudge, KeyJudge });
  NoteJudge.multiplier = multiplier;
  NoteJudge.MILESTONES = MILESTONES;
  NoteJudge.PERFECT_MS = PERFECT_S * 1000;
  NoteJudge.GOOD_MS = GOOD_S * 1000;
  PitchTracker.BLOCK_SIZE = BLOCK_SIZE;
})();
