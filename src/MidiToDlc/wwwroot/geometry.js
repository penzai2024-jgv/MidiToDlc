/* Geometría de los acordes: las 12 notas en un círculo (de quintas o cromático) y cada acorde como el polígono
   que une sus notas. En el de quintas, un acorde mayor y su menor son el mismo triángulo reflejado.
   Idea tomada de "Geometría y blues" (Alfonso Araujo, Naukas, 2018). */
window.Geometry = (() => {
  const LATIN = ["Do", "Do#", "Re", "Mib", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "Sib", "Si"];
  // Intervalos desde la raíz, nombre y familia (de ella sale el color)
  const SHAPES = [
    { iv: [0, 4, 7], name: "", kind: "major" }, { iv: [0, 3, 7], name: " menor", kind: "minor" },
    { iv: [0, 4, 7, 10], name: "7", kind: "major" }, { iv: [0, 3, 7, 10], name: " menor 7", kind: "minor" },
    { iv: [0, 4, 7, 11], name: " maj7", kind: "major" }, { iv: [0, 5, 7], name: " sus4", kind: "other" },
    { iv: [0, 2, 7], name: " sus2", kind: "other" }, { iv: [0, 3, 6], name: " disminuido", kind: "other" },
    { iv: [0, 7], name: "5", kind: "power" },
  ];
  // Perfiles de Krumhansl-Kessler: cuánto pesa cada grado en una tonalidad mayor y en una menor
  const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const COLORS = { major: "#f2c230", minor: "#6aa8ff", other: "#c792ea", power: "#8c93a1" };
  const OUT_PENALTY = 0.6;       // cuánto resta una nota que suena y no es del acorde
  const EXTRA_NOTE_PENALTY = 0.06;   // a igual ajuste, gana el acorde más simple
  const BASS_BONUS = 0.12;       // la nota más grave suele ser la raíz
  const MIN_SHARE = 0.2;         // una nota con menos de esto del peso del tiempo es de paso
  const FALLBACK_STEP_MS = 500;  // sin pulsos en el MIDI, un acorde cada medio segundo
  const TRAIL = 6;               // acordes anteriores que quedan como estela
  const TOP_CHORDS = 5;
  const STORE_KEY = "midiToDlc.geometry";

  const $ = (id) => document.getElementById(id);
  let options = { circle: "fifths", mode: "live", learn: false };
  let cache = { tracks: null, data: null };
  let raf = null;
  let summaryFor = null;         // de qué análisis es el resumen que se ve

  try { options = { ...options, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") }; } catch {}
  const remember = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(options)); } catch {} };

  /* ---------- Acordes de la canción ---------- */
  function bestChord(weights, bass) {
    const total = weights.reduce((a, b) => a + b, 0);
    if (!total) return null;
    let best = null;
    for (let root = 0; root < 12; root++) {
      for (const shape of SHAPES) {
        const pcs = shape.iv.map(i => (root + i) % 12);
        const inside = pcs.reduce((s, pc) => s + weights[pc], 0);
        if (!weights[root] || inside < total * 0.5) continue;
        const score = inside - OUT_PENALTY * (total - inside)
          - EXTRA_NOTE_PENALTY * total * Math.max(0, pcs.length - 3)
          + (root === bass ? BASS_BONUS * total : 0)
          - (shape.kind === "power" ? EXTRA_NOTE_PENALTY * total : 0);
        if (!best || score > best.score) best = { score, root, shape, pcs };
      }
    }
    return best && { root: best.root, pcs: best.pcs, kind: best.shape.kind, name: LATIN[best.root] + best.shape.name };
  }

  /* Pulso a pulso: cuánto suena cada nota en ese pulso, en todos los instrumentos menos la batería */
  function analyse(tracks, beats) {
    const melodic = tracks.filter(t => !t.drum && t.notes.length);
    const end = melodic.reduce((m, t) => Math.max(m, ...t.notes.slice(-50).map(n => n[0] + n[1])), 0);
    const marks = beats.length > 1 ? beats.map(b => b[0]) : Array.from({ length: Math.ceil(end / FALLBACK_STEP_MS) }, (_, i) => i * FALLBACK_STEP_MS);
    if (!marks.length || marks[marks.length - 1] < end) marks.push(end);
    const notes = melodic.flatMap(t => t.notes).sort((a, b) => a[0] - b[0]);
    const usage = new Array(12).fill(0);
    notes.forEach(n => { usage[n[2] % 12] += n[1]; });

    const segments = [];
    let from = 0;
    for (let i = 0; i + 1 < marks.length; i++) {
      const a = marks[i], b = marks[i + 1];
      const weights = new Array(12).fill(0);
      let bass = null, low = Infinity;
      while (from < notes.length && notes[from][0] + 30000 < a) from++;
      for (let j = from; j < notes.length && notes[j][0] < b; j++) {
        const n = notes[j];
        const overlap = Math.min(b, n[0] + n[1]) - Math.max(a, n[0]);
        if (overlap <= 0) continue;
        weights[n[2] % 12] += overlap;
        if (n[2] < low) { low = n[2]; bass = n[2] % 12; }
      }
      const max = Math.max(...weights);
      const kept = weights.map(w => (w >= max * MIN_SHARE ? w : 0));
      const chord = bestChord(kept, bass);
      const last = segments[segments.length - 1];
      if (last && (last.chord?.name ?? null) === (chord?.name ?? null)) last.b = b;
      else segments.push({ a, b, chord });
    }
    return { segments, usage, key: guessKey(usage), stats: chordStats(segments) };
  }

  function correlation(x, y) {
    const mx = x.reduce((s, v) => s + v, 0) / x.length, my = y.reduce((s, v) => s + v, 0) / y.length;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < x.length; i++) { num += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; }
    return dx && dy ? num / Math.sqrt(dx * dy) : 0;
  }

  function guessKey(usage) {
    let best = null;
    for (let root = 0; root < 12; root++) {
      const rotated = usage.map((_, i) => usage[(i + root) % 12]);
      [[MAJOR_PROFILE, ""], [MINOR_PROFILE, " menor"]].forEach(([profile, suffix]) => {
        const r = correlation(rotated, profile);
        if (!best || r > best.r) best = { r, root, name: LATIN[root] + (suffix || " mayor") };
      });
    }
    return best;
  }

  function chordStats(segments) {
    const time = new Map(), moves = new Map();
    let total = 0, prev = null;
    segments.forEach(s => {
      if (!s.chord) return;
      const d = s.b - s.a;
      total += d;
      const entry = time.get(s.chord.name) || { chord: s.chord, ms: 0 };
      entry.ms += d;
      time.set(s.chord.name, entry);
      if (prev && prev !== s.chord.name) {
        const k = `${prev} → ${s.chord.name}`;
        moves.set(k, (moves.get(k) || 0) + 1);
      }
      prev = s.chord.name;
    });
    const top = [...time.values()].sort((a, b) => b.ms - a.ms).slice(0, TOP_CHORDS).map(e => ({ ...e, share: total ? e.ms / total : 0 }));
    const topMoves = [...moves.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    return { top, topMoves, distinct: time.size };
  }

  function data() {
    const L = window.Preview?.learn;
    const tracks = L?.allTracks?.() || [];
    if (cache.tracks !== tracks) cache = { tracks, data: tracks.length ? analyse(tracks, L.beats()) : null };
    return cache.data;
  }

  function segmentAt(segments, ms) {
    let lo = 0, hi = segments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (segments[mid].b <= ms) lo = mid + 1; else if (segments[mid].a > ms) hi = mid - 1; else return mid;
    }
    return -1;
  }

  /* ---------- Dibujo ---------- */
  const angleOf = (pc) => ((options.circle === "fifths" ? (pc * 7) % 12 : pc) / 12) * Math.PI * 2 - Math.PI / 2;
  const pointOf = (pc, cx, cy, r) => [cx + Math.cos(angleOf(pc)) * r, cy + Math.sin(angleOf(pc)) * r];

  function fit(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { g, w, h };
  }

  function alpha(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function polygon(g, pcs, cx, cy, r) {
    const pts = [...pcs].sort((x, y) => angleOf(x) - angleOf(y)).map(pc => pointOf(pc, cx, cy, r));
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
  }

  function drawCircle(g, cx, cy, r, usage, highlight) {
    g.strokeStyle = "#2a2e37"; g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    const max = usage ? Math.max(...usage) || 1 : 1;
    const font = Math.max(10, Math.round(r * 0.11));
    g.font = `600 ${font}px Inter, system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    for (let pc = 0; pc < 12; pc++) {
      const [x, y] = pointOf(pc, cx, cy, r);
      if (usage) {   // huella: cuánto suena cada nota, como una barra hacia afuera
        const [ox, oy] = pointOf(pc, cx, cy, r + 4 + (usage[pc] / max) * r * 0.22);
        g.strokeStyle = "rgba(242,194,48,.55)"; g.lineWidth = Math.max(3, r * 0.05);
        g.beginPath(); g.moveTo(x, y); g.lineTo(ox, oy); g.stroke();
      }
      g.fillStyle = highlight?.has(pc) ? "#eef0f4" : "#3d424d";
      g.beginPath(); g.arc(x, y, Math.max(2.5, r * 0.025), 0, Math.PI * 2); g.fill();
      const [lx, ly] = pointOf(pc, cx, cy, r + font * (usage ? 3.1 : 1.5));
      g.fillStyle = highlight?.has(pc) ? "#eef0f4" : "#8c93a1";
      g.fillText(LATIN[pc], lx, ly);
    }
  }

  function drawChord(g, chord, cx, cy, r, a, fill) {
    const color = COLORS[chord.kind];
    polygon(g, chord.pcs, cx, cy, r);
    if (fill) { g.fillStyle = alpha(color, 0.28 * a); g.fill(); }
    g.strokeStyle = alpha(color, a); g.lineWidth = fill ? 2.5 : 1.5; g.stroke();
    if (fill) {
      const [x, y] = pointOf(chord.root, cx, cy, r);
      g.fillStyle = color; g.beginPath(); g.arc(x, y, Math.max(4, r * 0.045), 0, Math.PI * 2); g.fill();
    }
  }

  const centroid = (pcs, cx, cy, r) => {
    const pts = pcs.map(pc => pointOf(pc, cx, cy, r));
    return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  };

  /* En vivo: el acorde que suena relleno, la estela de los anteriores y lo que toca la persona */
  function drawLive(canvas, compact) {
    const { g, w, h } = fit(canvas);
    g.clearRect(0, 0, w, h);
    const d = data();
    const L = window.Preview.learn;
    const size = Math.min(w, h);
    const r = size * (compact ? 0.36 : 0.34), cx = w / 2, cy = h / 2 + (compact ? 6 : 0);
    if (!d) { g.fillStyle = "#8c93a1"; g.font = "14px system-ui"; g.textAlign = "center"; g.fillText("Carga un MIDI para ver sus acordes", w / 2, h / 2); return; }
    const ms = (L.position() - L.offsetS()) * 1000;
    const i = segmentAt(d.segments, ms);
    const current = i >= 0 ? d.segments[i].chord : null;
    // Lo que toca la persona: las notas del arreglo que ve, en este momento
    const tab = L.currentTab();
    const playing = new Set((tab?.notes || []).filter(n => n[0] <= ms && n[0] + n[1] > ms).map(n => n[4] % 12));
    drawCircle(g, cx, cy, r, null, new Set([...(current?.pcs || []), ...playing]));

    // Estela: los acordes anteriores, cada vez más tenues, unidos por el camino de sus centros
    const trail = [];
    for (let k = i - 1; k >= 0 && trail.length < TRAIL; k--) {
      const c = d.segments[k].chord;
      if (c && c.name !== trail[trail.length - 1]?.name && c.name !== current?.name) trail.push(c);
    }
    const path = [current, ...trail].filter(Boolean).map(c => centroid(c.pcs, cx, cy, r));
    g.strokeStyle = "rgba(238,240,244,.18)"; g.lineWidth = 1.5; g.setLineDash([4, 4]);
    g.beginPath(); path.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); g.setLineDash([]);
    trail.slice().reverse().forEach((c, k) => drawChord(g, c, cx, cy, r, 0.12 + 0.35 * ((k + 1) / trail.length), false));
    if (current) drawChord(g, current, cx, cy, r, 1, true);

    playing.forEach(pc => {
      const [x, y] = pointOf(pc, cx, cy, r);
      const inChord = current?.pcs.includes(pc);
      g.strokeStyle = inChord ? "#52d47e" : "#ff6f61"; g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, Math.max(7, r * 0.08), 0, Math.PI * 2); g.stroke();
    });

    // Nombre del acorde en el centro y el que sigue debajo
    const next = d.segments.slice(i + 1).find(s => s.chord && s.chord.name !== current?.name)?.chord;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = current ? COLORS[current.kind] : "#8c93a1";
    g.font = `700 ${Math.round(r * (compact ? 0.2 : 0.17))}px Inter, system-ui, sans-serif`;
    g.fillText(current ? current.name : "–", cx, cy - (next ? r * 0.06 : 0));
    if (next) {
      g.fillStyle = "#8c93a1"; g.font = `${Math.round(r * 0.09)}px Inter, system-ui, sans-serif`;
      g.fillText(`sigue ${next.name}`, cx, cy + r * 0.14);
    }
  }

  /* Huella: toda la canción en un dibujo. Barras: cuánto suena cada nota; polígonos: los acordes más usados */
  function drawPrint(canvas) {
    const { g, w, h } = fit(canvas);
    g.clearRect(0, 0, w, h);
    const d = data();
    if (!d) return;
    const r = Math.min(w, h) * 0.3, cx = w / 2, cy = h / 2;
    drawCircle(g, cx, cy, r, d.usage, new Set(d.stats.top.flatMap(e => e.chord.pcs)));
    d.stats.top.slice().reverse().forEach(e => drawChord(g, e.chord, cx, cy, r, Math.max(0.25, Math.min(1, e.share * 2.5)), e === d.stats.top[0]));
    // Centro de gravedad de la canción: hacia dónde "tira" la armonía
    const total = d.usage.reduce((a, b) => a + b, 0) || 1;
    let gx = 0, gy = 0;
    d.usage.forEach((u, pc) => { const [x, y] = pointOf(pc, cx, cy, r); gx += (x * u) / total; gy += (y * u) / total; });
    g.fillStyle = "#eef0f4"; g.beginPath(); g.arc(gx, gy, 5, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(238,240,244,.4)"; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, cy); g.lineTo(gx, gy); g.stroke();
  }

  function printSummary() {
    const d = data();
    if (!d) return "";
    const pct = (x) => `${Math.round(x * 100)} %`;
    const top = d.stats.top.map(e => `<li><i style="background:${COLORS[e.chord.kind]}"></i>${e.chord.name} <span>${pct(e.share)}</span></li>`).join("");
    const moves = d.stats.topMoves.map(([k, n]) => `<li>${k} <span>${n} ${n === 1 ? "vez" : "veces"}</span></li>`).join("");
    return `<p><b>Tonalidad probable:</b> ${d.key.name}</p>
      <p><b>Acordes más usados</b> (de ${d.stats.distinct}):</p><ul>${top}</ul>
      ${moves ? `<p><b>Cambios más repetidos:</b></p><ul>${moves}</ul>` : ""}
      <p class="geo-note">Las barras de afuera muestran cuánto suena cada nota en toda la canción; el punto blanco es su centro de gravedad.</p>`;
  }

  /* ---------- Panel de la vista previa y de Aprende la canción ---------- */
  function visible(id) { const c = $(id); return c && c.offsetParent !== null; }

  function frame() {
    raf = null;
    let any = false;
    if (visible("pvGeoCanvas")) {
      any = true;
      if (options.mode === "print") {
        drawPrint($("pvGeoCanvas"));
        if (summaryFor !== cache.data) { summaryFor = cache.data; $("pvGeoSummary").innerHTML = printSummary(); }
      } else {
        drawLive($("pvGeoCanvas"), false);
      }
    }
    if (visible("lnGeoCanvas")) { any = true; drawLive($("lnGeoCanvas"), true); }
    if (any) raf = requestAnimationFrame(frame);
  }

  function wake() { if (!raf) raf = requestAnimationFrame(frame); }

  function syncControls() {
    document.querySelectorAll("[data-geo-circle]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.geoCircle === options.circle)));
    document.querySelectorAll("[data-geo-mode]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.geoMode === options.mode)));
    $("pvGeoSummary").hidden = options.mode !== "print";
    summaryFor = null;
    $("lnGeoOn").checked = options.learn;
    $("lnGeo").hidden = !options.learn;
    wake();
  }

  function init() {
    document.querySelectorAll("[data-geo-circle]").forEach(b => b.addEventListener("click", () => { options.circle = b.dataset.geoCircle; remember(); syncControls(); }));
    document.querySelectorAll("[data-geo-mode]").forEach(b => b.addEventListener("click", () => { options.mode = b.dataset.geoMode; remember(); syncControls(); }));
    $("lnGeoOn").addEventListener("change", () => { options.learn = $("lnGeoOn").checked; remember(); syncControls(); });
    // El panel se dibuja solo mientras se ve; esto lo despierta al cambiar de pestaña o abrir Aprende
    setInterval(() => { if (!raf && (visible("pvGeoCanvas") || visible("lnGeoCanvas"))) { syncControls(); } }, 400);
    syncControls();
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return { wake, analyse: () => data() };
})();
