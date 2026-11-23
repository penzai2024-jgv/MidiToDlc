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

  // Lo que se puede escribir en la hoja, con márgenes de media pulgada, en px CSS (96 por pulgada)
  const PAPERS = {
    letter: { name: "carta", size: "letter", w: 720, h: 960 },
    a4: { name: "A4", size: "A4", w: 698, h: 1026 },
  };
  const paper = () => PAPERS[opts.paper];
  const HEAD_H = 66;                   // título y afinación en la primera hoja
  const LINE_GAP = 8;                  // separación entre líneas (igual que .tp-line)
  const PAGE_SLACK = 6;                // margen de seguridad por redondeos del navegador
  const FRET_FONT = 11;                // tamaño de los trastes en unidades del dibujo
  const PX_PER_PT = 96 / 72;
  const MIN_FRET_PT = 4;               // más chico ya no se lee impreso
  const MAX_SCALE = 1.8;               // más grande ya no ayuda
  const SCALE_STEP = 0.02;
  const SHEETS = ["auto", 1, 2, 3, 4, 6];
  const SIZES = [1, 1.3, 1.6];         // tamaño del número del traste: normal, grande, muy grande
  const NAMES = ["off", "latin", "letter"]; // nota arriba: no, Do Re Mi, C D E
  const NAME_ROOM = 13;                // fila de los nombres de nota, sobre las cuerdas
  const NAME_MIN_GAP = 22;             // un nombre como "Sol#" necesita más lugar que un traste
  const NAME_MAX = 3;                  // en un acorde, cuántos nombres se escriben
  let opts = { sheets: "auto", size: 1, names: "off", paper: "letter" };

  /* La tablatura se imprime sola en un documento aparte: dentro de la página de la app, Chrome achica todo */
  const TAB_CSS = `
    body { margin: 0; color: #000; background: #fff; font-family: var(--ui); }
    .tp-head h1 { margin: 0 0 2px; font: 700 18pt var(--display); color: #000; }
    .tp-head p { margin: 0 0 10pt; font-size: 9.5pt; color: #333; }
    .tp-line { display: block; width: 100%; height: auto; margin-bottom: 8px; break-inside: avoid; page-break-inside: avoid; }
    .tp-string { stroke: #888; stroke-width: .8; }
    .tp-bar { stroke: #000; stroke-width: 1; }
    .tp-bar.end { stroke-width: 3; }
    .tp-name { font: 600 10px var(--ui); fill: #555; text-anchor: end; }
    .tp-num { font: 600 9px var(--ui); fill: #666; }
    .tp-section { font: 700 10px var(--ui); fill: #000; }
    .tp-gap { fill: #fff; }
    .tp-fret { font: 700 11px var(--mono); fill: #000; text-anchor: middle; }
    .tp-lyric { font: italic 9px var(--ui); fill: #777; }
    .tp-note { font: 600 8.5px var(--ui); fill: #1f4fa8; text-anchor: middle; }`;

  /* Medidas del dibujo según el tamaño del número y si va la nota arriba */
  function geo() {
    const k = opts.size;
    const fretFont = FRET_FONT * k;
    const top = TOP + (opts.names === "off" ? 0 : NAME_ROOM);
    return {
      k, fretFont, top,
      stringGap: Math.max(STRING_GAP, Math.round(fretFont + 3)),
      minNoteGap: Math.max(MIN_NOTE_GAP * k, opts.names === "off" ? 0 : NAME_MIN_GAP),
    };
  }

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
    return Math.max(BAR_MIN_W, gap === Infinity ? 0 : geo().minNoteGap / gap + BAR_PAD * 2);
  }

  function packLines(bars, viewW) {
    const room = viewW - LABEL_W;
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

  const lineHeight = (arr, lyrics) => {
    const g = geo();
    return g.top + (arr.openStrings.length - 1) * g.stringGap + (lyrics.length ? LYRIC_ROOM : 0) + BOTTOM;
  };

  /* Nombre de la nota (sin octava) en la notación elegida */
  const noteLabel = (pitch) => opts.names === "latin" ? api().latinName(pitch) : api().noteName(pitch).replace(/-?\d+$/, "");

  /* Lo que va arriba de cada ataque: la nota, o las notas del acorde de grave a aguda */
  function onsetNames(notes) {
    const groups = new Map();
    notes.forEach(n => {
      const key = Math.round(n[0] / CHORD_MS);
      if (!groups.has(key)) groups.set(key, { ms: n[0], pitches: [] });
      groups.get(key).pitches.push(n[4]);
    });
    return [...groups.values()].map(g => ({
      ms: g.ms,
      text: [...new Set(g.pitches.sort((a, b) => a - b).map(noteLabel))].slice(0, NAME_MAX).join("/"),
    }));
  }

  /* Las líneas no se parten entre hojas: se cuentan igual que las acomoda el navegador */
  function countPages(lineCount, lineH, viewW) {
    const h = lineH * paper().w / viewW + LINE_GAP;
    let pages = 1, used = HEAD_H;
    for (let i = 0; i < lineCount; i++) {
      if (used + h > paper().h - PAGE_SLACK) { pages++; used = 0; }
      used += h;
    }
    return pages;
  }

  /* scale 1 es el tamaño normal; más grande = menos compases por línea y números más grandes */
  function layout(arr, lyrics, scale) {
    const viewW = VIEW_W / scale;
    const lines = packLines(barsOf(arr.notes), viewW);
    return { scale, viewW, lines, pages: countPages(lines.length, lineHeight(arr, lyrics), viewW) };
  }

  const fretPt = (scale) => FRET_FONT * (paper().w / VIEW_W) * scale / PX_PER_PT;
  // Al pedir pocas hojas manda el número de hojas: el traste se achica hasta el mínimo legible,
  // aunque se haya elegido número grande (el tamaño elegido es el de partida)
  const minScale = () => MIN_FRET_PT / (fretPt(1) * opts.size);

  /* Auto: tamaño normal. N hojas: lo más grande que quepa en N; si ni al mínimo cabe, se avisa */
  function plan(arr, lyrics, choice) {
    if (choice === "auto") return { ...layout(arr, lyrics, 1), fits: true };
    for (let s = MAX_SCALE; s >= minScale(); s -= SCALE_STEP) {
      const l = layout(arr, lyrics, s);
      if (l.pages <= choice) return { ...l, fits: true };
    }
    // Los pasos no siempre caen justo en el mínimo: se prueba ahí también
    const smallest = layout(arr, lyrics, minScale());
    return { ...smallest, fits: smallest.pages <= choice };
  }

  function drawLine(line, arr, sections, lyrics, isLast, viewW) {
    const g = geo();
    const TOP = g.top;
    const strings = arr.openStrings.length;
    const staffH = (strings - 1) * g.stringGap;
    const hasLyrics = lyrics.length > 0;
    const height = lineHeight(arr, lyrics);
    const svg = svgEl("svg", { viewBox: `0 0 ${viewW} ${height}`, class: "tp-line", role: "img" });
    // La cuerda aguda arriba, como en las tablaturas impresas
    const Y = (s) => TOP + (strings - 1 - s) * g.stringGap;
    const numberY = TOP - 6 - (opts.names === "off" ? 0 : NAME_ROOM);
    const total = line.reduce((s, b) => s + b.want, 0);
    const scale = isLast && total < (viewW - LABEL_W) * 0.6 ? 1 : (viewW - LABEL_W) / total;
    const right = LABEL_W + total * scale;
    for (let s = 0; s < strings; s++) {
      svg.append(svgEl("line", { x1: LABEL_W - 4, x2: right, y1: Y(s), y2: Y(s), class: "tp-string" }));
      svg.append(svgEl("text", { x: LABEL_W - 10, y: Y(s) + 4, class: "tp-name" }, api().noteName(arr.openStrings[s]).replace(/-?\d+$/, "")));
    }
    let x = LABEL_W;
    line.forEach(bar => {
      const w = bar.want * scale;
      svg.append(svgEl("line", { x1: x, x2: x, y1: TOP, y2: TOP + staffH, class: "tp-bar" }));
      svg.append(svgEl("text", { x: x + 2, y: numberY, class: "tp-num" }, String(bar.index + 1)));
      const section = sections.get(bar.index);
      if (section) svg.append(svgEl("text", { x: x + 22, y: numberY, class: "tp-section" }, section));
      const X = (ms) => x + BAR_PAD + (ms - bar.from) / (bar.to - bar.from) * (w - BAR_PAD * 2);
      if (opts.names !== "off") {
        onsetNames(bar.notes).forEach(o => svg.append(svgEl("text", { x: X(o.ms), y: TOP - 5, class: "tp-note" }, o.text)));
      }
      bar.notes.forEach(n => {
        const cx = X(n[0]), cy = Y(n[2]);
        const label = String(n[3]);
        // Cada cifra mide unos 0,6 del tamaño de la letra; el blanco tapa la cuerda detrás del número
        const charW = g.fretFont * 0.6, gapH = g.fretFont + 1;
        svg.append(svgEl("rect", { x: cx - 4 * g.k - (label.length - 1) * charW / 2, y: cy - gapH / 2, width: 8 * g.k + (label.length - 1) * charW, height: gapH, class: "tp-gap" }));
        svg.append(svgEl("text", { x: cx, y: cy + g.fretFont * 0.36, class: "tp-fret", style: `font-size:${g.fretFont}px` }, label));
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

  const plural = (n) => n === 1 ? "1 hoja" : `${n} hojas`;

  /* Lo que se muestra antes de imprimir: cuántas hojas salen y si se lee bien */
  async function estimate() {
    const arr = api().currentTab();
    if (!arr?.notes.length) return "";
    const p = plan(arr, await loadLyrics(), opts.sheets);
    const size = `trastes de ${(fretPt(p.scale) * opts.size).toFixed(1)} pt`;
    if (p.fits) return `Saldrá en ${plural(p.pages)} ${paper().name} (${size}).`;
    return `No cabe en ${plural(opts.sheets)} legible; mínimo: ${plural(p.pages)} ${paper().name} (${size}).`;
  }

  /* Cuántas hojas salen con cada opción del menú, para que se vea antes de elegir */
  async function sheetsByChoice() {
    const arr = api().currentTab();
    if (!arr?.notes.length) return [];
    const lyrics = await loadLyrics();
    return SHEETS.map(choice => {
      const p = plan(arr, lyrics, choice);
      return { choice, pages: p.pages, fits: p.fits };
    });
  }

  /* Lo que se guarda por canción; lo que no se reconoce vuelve al valor normal */
  function setOptions(saved) {
    const sheets = saved?.sheets === "auto" ? "auto" : Number(saved?.sheets);
    const size = Number(saved?.size);
    opts = {
      sheets: SHEETS.includes(sheets) ? sheets : "auto",
      size: SIZES.includes(size) ? size : 1,
      names: NAMES.includes(saved?.names) ? saved.names : "off",
      paper: PAPERS[saved?.paper] ? saved.paper : "letter",
    };
  }

  /* El documento completo de la tablatura, listo para imprimir */
  async function render() {
    const arr = api().currentTab();
    if (!arr?.notes.length) return null;
    const lyrics = await loadLyrics();
    const { lines, viewW } = plan(arr, lyrics, opts.sheets);
    const sections = sectionStarts();
    const title = $("title").value || "Canción";
    const artist = $("artist").value;
    const tuning = [...arr.openStrings].reverse().map(p => `${api().noteName(p).replace(/-?\d+$/, "")} (${api().latinName(p)})`).join(" · ");
    const doc = document.implementation.createHTMLDocument(title);
    const fonts = getComputedStyle(document.documentElement);
    const style = doc.createElement("style");
    style.textContent = `@page { size: ${paper().size}; margin: 0.5in; }
      :root { ${["--ui", "--display", "--mono"].map(v => `${v}: ${fonts.getPropertyValue(v)};`).join(" ")} }${TAB_CSS}`;
    doc.head.append(style);
    const head = doc.createElement("header");
    head.className = "tp-head";
    const h = doc.createElement("h1");
    h.textContent = artist ? `${title} — ${artist}` : title;
    const sub = doc.createElement("p");
    sub.textContent = `Tablatura de ${arr.name} · ${arr.openStrings.length} cuerdas · afinación, de la aguda a la grave: ${tuning}`;
    head.append(h, sub);
    doc.body.append(head, ...lines.map((line, i) => drawLine(line, arr, sections, lyrics, i === lines.length - 1, viewW)));
    return "<!doctype html>" + doc.documentElement.outerHTML;
  }

  async function print() {
    const html = await render();
    if (!html) return;
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.append(frame);
    const w = frame.contentWindow;
    w.document.open();
    w.document.write(html);
    w.document.close();
    await w.document.fonts.ready;
    w.addEventListener("afterprint", () => frame.remove());
    w.focus();
    w.print();
  }

  return { print, render, estimate, sheetsByChoice, setOptions, getOptions: () => ({ ...opts }) };
})();
