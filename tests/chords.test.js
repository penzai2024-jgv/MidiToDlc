// Pruebas de los acordes de guitarra acústica: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const window = {};
const read = (f) => fs.readFileSync(path.join(__dirname, "../src/MidiToDlc/wwwroot", f), "utf8");
vm.runInNewContext(read("chords.js") + read("pitch.js"), { window, performance });
const C = window.Chords;
const G = C.make(7, ""), D = C.make(2, ""), Am = C.make(9, "m"), Cmaj = C.make(0, "");
const plain = (x) => JSON.parse(JSON.stringify(x));
// Lo que sale del módulo viene de otro contexto: se compara el contenido
const same = (a, b) => assert.deepEqual(plain(a), b);

test("cada dibujo suena solo con notas de su acorde, y con todas las de los mayores y menores", () => {
  for (let root = 0; root < 12; root++) for (const kind of ["", "m", "7", "m7"]) {
    const chord = C.make(root, kind), pcs = new Set(C.pitchClasses(chord));
    const heard = new Set(C.pitchesOf(chord).map(p => p % 12));
    heard.forEach(p => assert.ok(pcs.has(p), `${C.nameOf(chord)} suena con la nota ${p}`));
    const missing = [...pcs].filter(p => !heard.has(p) && p !== (root + 7) % 12);
    assert.equal(missing.length, 0, C.nameOf(chord));
    const { frets, fingers } = C.shapeOf(chord);
    frets.forEach((f, i) => assert.equal(f > 0, fingers[i] > 0, C.nameOf(chord)));
    assert.ok(Math.max(...frets) - Math.min(...frets.filter(f => f > 0)) <= 3, C.nameOf(chord));
  }
});

const song = (names, beatMs = 500, perChord = 4) => {
  const notes = names.flatMap((c, i) => C.pitchesOf(c).map(p => [i * beatMs * perChord, beatMs * perChord - 20, p, 90]));
  const beats = Array.from({ length: names.length * perChord + 1 }, (_, i) => [i * beatMs, i % 4 === 0]);
  return { tracks: [{ notes }], beats };
};

test("saca la progresión de las notas", () => {
  const { tracks, beats } = song([G, D, Am, G, D, Cmaj], 500, 2);
  const tokens = C.toTokens(C.estimate(tracks, beats));
  same(tokens.map(t => C.nameOf(t.chord)), ["G", "D", "Am", "G", "D", "C"]);
  same((tokens.map(t => t.beats)), [2, 2, 2, 2, 2, 2]);
});

test("una nota de paso no cambia el acorde", () => {
  const { tracks, beats } = song([G, G, D]);
  tracks[0].notes.push([1500, 250, 69, 90]);
  tracks[0].notes.sort((a, b) => a[0] - b[0]);
  same(C.toTokens(C.estimate(tracks, beats)).map(t => C.nameOf(t.chord)), ["G", "G", "D"]);
});

test("en simplificado se va el acorde que suena una sola vez, y en intermedio se queda", () => {
  const names = [...Array(30)].map((_, i) => (i === 15 ? C.make(5, "") : [G, D][i % 2]));
  const { tracks, beats } = song(names);
  const list = (simple) => C.uniqueChords(C.toTokens(C.estimate(tracks, beats, { simple }))).map(c => C.nameOf(c.chord)).sort();
  same(list(true), ["D", "G"]);
  same(list(false), ["D", "F", "G"]);
});

test("la cejilla deja formas abiertas", () => {
  const up = [G, D, Am, Cmaj].map(c => C.transposed(c, 1));
  const { tracks, beats } = song(up);
  const tokens = C.toTokens(C.estimate(tracks, beats));
  const capo = C.bestCapo(tokens);
  C.withCapo(tokens, capo).forEach(t => {
    assert.equal(C.shapeOf(t.chord).barre, 0);
    assert.equal((t.chord.root + capo) % 12, t.real.root);
  });
  assert.equal(C.bestCapo(C.toTokens(C.estimate(song([G, D, Am, Cmaj]).tracks, beats))), 0);
});

test("la hoja no pierde acordes ni sílabas y los pone en su lugar", () => {
  const { tracks, beats } = song([G, G, D, Am, G, D, Cmaj, G, D, G, D, G]);
  const tokens = C.toTokens(C.estimate(tracks, beats));
  const syl = [[4.1, "uno"], [5, "dos"], [6, "tres", 1], [8, "cua", 0, 1], [9, "tro"], [10.1, "cinco", 1]].map(([t, w, e, j]) => ({ t, d: 0.4, w, e: !!e, j: !!j }));
  const { rows, sections } = C.buildSheet(tokens, syl);
  same((rows.flatMap(r => r.pieces).filter(p => p.token).map(p => p.token.a)), plain(tokens.map(t => t.a)));
  same(rows.filter(r => r.kind === "line").map(r => r.pieces.map(p => p.text).join("")), ["uno dos tres", "cuatro cinco"]);
  const first = rows.find(r => r.kind === "line").pieces;
  assert.equal(C.nameOf(first[0].token.chord), "D");
  assert.equal(first.find(p => p.text === "tres").token.a, 6);
  same(sections.map(s => s.name), ["Intro", "Parte 1", "Final"]);
});

/* Una guitarra de mentira: cuerdas con armónicos que se apagan, entrando una tras otra */
function strum(chord, { seconds = 1, rate = 48000, harmonics = 6, dull = 1, cents = () => 0 } = {}) {
  const out = new Float32Array(seconds * rate);
  C.pitchesOf(chord).forEach((p, s) => {
    const f = 440 * 2 ** ((p - 69 + cents(s) / 100) / 12), at = Math.round(s * 0.012 * rate);
    for (let i = at; i < out.length; i++) {
      const t = (i - at) / rate;
      for (let h = 1; h <= harmonics; h++) out[i] += 0.05 / h ** dull * Math.exp(-t * (1.5 + h)) * Math.sin(2 * Math.PI * f * h * t);
    }
  });
  return out;
}
function listen(samples) {
  const tracker = new window.PitchTracker(48000, { strums: true });
  let last = null;
  for (let i = 0; i + 256 <= samples.length * 0.5; i += 256) last = tracker.push(samples.subarray(i, i + 256), i / 48000, true)?.chroma || last;
  return last;
}

test("el oído reconoce cada acorde abierto y no lo confunde con los demás", () => {
  const all = [G, D, Am, Cmaj, C.make(4, "m"), C.make(4, ""), C.make(9, ""), C.make(2, "m")];
  for (const played of all) {
    const chroma = listen(strum(played));
    for (const asked of all) assert.equal(C.matches(chroma, asked, all), C.same(played, asked), `suena ${C.nameOf(played)}, se pide ${C.nameOf(asked)}`);
    assert.equal(C.nameOf(C.heardAs(chroma, all)), C.nameOf(played));
  }
});

test("también con cuerdas brillantes y una guitarra desafinada", () => {
  const all = [G, D, Am, Cmaj, C.make(4, "m")];
  const guitars = [{ harmonics: 20, dull: 0.5 }, { cents: () => 35 }, { cents: () => -35 }, { harmonics: 20, dull: 0.7, cents: (s) => [12, -10, 8, -12, 10, -8][s] }];
  for (const guitar of guitars) for (const played of all) {
    const chroma = listen(strum(played, guitar));
    for (const asked of all) assert.equal(C.matches(chroma, asked, all), C.same(played, asked), `suena ${C.nameOf(played)}, se pide ${C.nameOf(asked)}, ${JSON.stringify(guitar)}`);
  }
});

test("ni el ruido ni una cuerda sola pasan por un acorde", () => {
  let seed = 7;
  const noise = Float32Array.from({ length: 48000 }, () => ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5) * 0.2);
  const string = Float32Array.from({ length: 48000 }, (_, i) => [1, 2, 3, 4, 5].reduce((s, h) => s + 0.1 / h * Math.sin(2 * Math.PI * 196 * h * i / 48000), 0));
  for (const asked of [G, D, Am, Cmaj]) for (const sound of [noise, string]) assert.equal(C.matches(listen(sound), asked, [G, D, Am, Cmaj]), false, C.nameOf(asked));
});

test("explica cómo se pone", () => {
  const d = C.describe(D);
  assert.equal(d.firstString, 4);
  same((d.steps), ["Índice en la cuerda 3, traste 2", "Medio en la cuerda 1, traste 2", "Anular en la cuerda 2, traste 3"]);
});
