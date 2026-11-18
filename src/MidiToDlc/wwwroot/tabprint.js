/* Imprimir la tablatura del arreglo que se ve: varias líneas por hoja, con compases, afinación y secciones */
window.TabPrint = (() => {
  const VIEW_W = 1000;                 // ancho del dibujo; la hoja lo escala
  const LABEL_W = 34;                  // nombres de las cuerdas a la izquierda
  const STRING_GAP = 13;
  const TOP = 30, LYRIC_ROOM = 16, BOTTOM = 10;
  const MIN_NOTE_GAP = 16;             // separación mínima entre dos ataques, para que los números no se pisen
  const BAR_MIN_W = 120, BAR_PAD = 12;
  const CHORD_MS = 30;
  const LYRIC_CHAR_W = 4.6;            // ancho aproximado de una letra de la letra impresa
  const FALLBACK_BAR_MS = 2000;
  const NS = "http://www.w3.org/2000/svg";

  const $ = (id) => document.getElementById(id);
  const api = () => window.Preview.learn;

  function svgEl(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, String(v)));
    if (text != null) e.textContent = text;
    return e;
  }

  /* Los compases en milisegundos del MIDI: del primero con notas al último */
  function barsOf(notes) {
    let starts = api().beats().filter(b => b[1]).map(b => b[0]);
    const end = Math.max(...notes.map(n => n[0] + n[1]));
    if (starts.length < 2) starts = Array.from({ length: Math.ceil(end / FALLBACK_BAR_MS) + 1 }, (_, i) => i * FALLBACK_BAR_MS);
    while (starts[starts.length - 1] <= end) starts.push(2 * starts[starts.length - 1] - starts[starts.length - 2]);
    const barOf = (ms) => {
      let i = 0;
      while (i + 1 < starts.length && starts[i + 1] <= ms + 5) i++;
      return i;
    };
    const first = barOf(notes[0][0]), last = barOf(notes[notes.length - 1][0]);
    const bars = [];
    for (let i = first; i <= last; i++) bars.push({ index: i, from: starts[i], to: starts[i + 1], notes: [] });
    notes.forEach(n => bars[barOf(n[0]) - first]?.notes.push(n));
    return bars;
  }

  /* Lo que necesita cada compás de ancho para que sus notas no se monten */
  function barWidth(bar) {
    const onsets = [...new Set(bar.notes.map(n => Math.round(n[0] / CHORD_MS)))].sort((a, b) => a - b).map(v => v * CHORD_MS);
    let gap = Infinity;
    for (let i = 1; i < onsets.length; i++) gap = Math.min(gap, (onsets[i] - onsets[i - 1]) / (bar.to - bar.from));
    return Math.max(BAR_MIN_W, gap === Infinity ? 0 : MIN_NOTE_GAP / gap + BAR_PAD * 2);
  }

  function packLines(bars) {
    const room = VIEW_W - LABEL_W;
    const lines = [];
    let line = [], used = 0;
    bars.forEach(bar => {
      const w = Math.min(barWidth(bar), room);
      if (line.length && used + w > room) { lines.push(line); line = []; used = 0; }
      line.push({ ...bar, want: w });
      used += w;
    });
    if (line.length) lines.push(line);
    return lines;
  }

  /* Secciones del mapa de "Estudiar tema", si ya lo armaste */
  function sectionStarts() {
    const map = window.Study?.getState()?.map || [];
    return new Map(map.map(b => [b.from, `${b.kind}${b.name ? " · " + b.name : ""}`]));
  }

  async function loadLyrics() {
    const id = window.Library.currentId?.();
    if (!id) return [];
    try {
      const res = await fetch(`/api/songs/${id}/lyrics`);
      return res.ok ? (await res.json()).filter(s => s.w) : [];
    } catch { return []; }
  }

  function drawLine(line, arr, sections, lyrics, isLast) {
    const strings = arr.openStrings.length;
    const staffH = (strings - 1) * STRING_GAP;
    const hasLyrics = lyrics.length > 0;
    const height = TOP + staffH + (hasLyrics ? LYRIC_ROOM : 0) + BOTTOM;
    const svg = svgEl("svg", { viewBox: `0 0 ${VIEW_W} ${height}`, class: "tp-line", role: "img" });
    // La cuerda aguda arriba, como en las tablaturas impresas
    const Y = (s) => TOP + (strings - 1 - s) * STRING_GAP;
    const total = line.reduce((s, b) => s + b.want, 0);
    const scale = isLast && total < (VIEW_W - LABEL_W) * 0.6 ? 1 : (VIEW_W - LABEL_W) / total;
    const right = LABEL_W + total * scale;
    for (let s = 0; s < strings; s++) {
      svg.append(svgEl("line", { x1: LABEL_W - 4, x2: right, y1: Y(s), y2: Y(s), class: "tp-string" }));
      svg.append(svgEl("text", { x: LABEL_W - 10, y: Y(s) + 4, class: "tp-name" }, api().noteName(arr.openStrings[s]).replace(/-?\d+$/, "")));
    }
    let x = LABEL_W;
    line.forEach(bar => {
      const w = bar.want * scale;
      svg.append(svgEl("line", { x1: x, x2: x, y1: TOP, y2: TOP + staffH, class: "tp-bar" }));
      svg.append(svgEl("text", { x: x + 2, y: TOP - 6, class: "tp-num" }, String(bar.index + 1)));
      const section = sections.get(bar.index);
      if (section) svg.append(svgEl("text", { x: x + 22, y: TOP - 6, class: "tp-section" }, section));
      const X = (ms) => x + BAR_PAD + (ms - bar.from) / (bar.to - bar.from) * (w - BAR_PAD * 2);
      bar.notes.forEach(n => {
        const cx = X(n[0]), cy = Y(n[2]);
        const label = String(n[3]);
        svg.append(svgEl("rect", { x: cx - 4 - (label.length - 1) * 3.2, y: cy - 6, width: 8 + (label.length - 1) * 6.4, height: 12, class: "tp-gap" }));
        svg.append(svgEl("text", { x: cx, y: cy + 4, class: "tp-fret" }, label));
      });
      if (hasLyrics) {
        // La letra viene en segundos del MIDI, igual que los compases
        // Cada sílaba bajo su tiempo; si no cabe, se pega a la anterior en vez de montarse
        const words = lyrics.filter(l => l.t * 1000 >= bar.from && l.t * 1000 < bar.to);
        const groups = [];
        words.forEach((s, i) => {
          const text = s.w + (s.j || i === words.length - 1 ? "" : " ");
          const at = X(s.t * 1000);
          const last = groups[groups.length - 1];
          if (last && at < last.x + last.text.length * LYRIC_CHAR_W) last.text += text;
          else groups.push({ x: at, text });
        });
        groups.forEach(gr => svg.append(svgEl("text", { x: gr.x - 2, y: TOP + staffH + LYRIC_ROOM - 3, class: "tp-lyric" }, gr.text.trimEnd())));
      }
      x += w;
    });
    svg.append(svgEl("line", { x1: right, x2: right, y1: TOP, y2: TOP + staffH, class: "tp-bar" + (isLast ? " end" : "") }));
    return svg;
  }

  async function print() {
    const arr = api().currentTab();
    if (!arr?.notes.length) return;
    const lyrics = await loadLyrics();
    const lines = packLines(barsOf(arr.notes));
    const sections = sectionStarts();
    const title = $("title").value || "Canción";
    const artist = $("artist").value;
    const tuning = [...arr.openStrings].reverse().map(p => `${api().noteName(p).replace(/-?\d+$/, "")} (${api().latinName(p)})`).join(" · ");
    const box = $("tabPrint");
    const head = document.createElement("header");
    head.className = "tp-head";
    const h = document.createElement("h1");
    h.textContent = artist ? `${title} — ${artist}` : title;
    const sub = document.createElement("p");
    sub.textContent = `Tablatura de ${arr.name} · ${arr.openStrings.length} cuerdas · afinación, de la aguda a la grave: ${tuning}`;
    head.append(h, sub);
    box.replaceChildren(head, ...lines.map((line, i) => drawLine(line, arr, sections, lyrics, i === lines.length - 1)));
    document.body.classList.add("print-tab");
    const done = () => { document.body.classList.remove("print-tab"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
  }

  return { print };
})();
