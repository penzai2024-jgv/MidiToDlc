// Pruebas del analizador de teoría: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const Theory = require("../src/MidiToDlc/wwwroot/theory.js");

const BEAT_S = 0.5;          // 120 pulsos por minuto
const BEATS_PER_BAR = 4;
const E = 28, A = 33;        // cuerdas al aire Mi y La del bajo (MIDI)

/* Pulsos de 4/4 durante `bars` compases */
function grid(bars) {
  return Array.from({ length: bars * BEATS_PER_BAR + 1 }, (_, i) => ({ t: i * BEAT_S, bar: i % BEATS_PER_BAR === 0 }));
}

/* Notas a partir de [pulso, duración en pulsos, altura MIDI]; cuerda y traste sobre Mi o La */
function song(events, bars) {
  const notes = events.map(([beat, beats, pitch]) => {
    const string = pitch >= A ? 1 : 0;
    const fret = pitch - (string ? A : E);
    return { t: beat * BEAT_S, dur: beats * BEAT_S, string, fret, pitch, bar: Math.floor(beat / BEATS_PER_BAR) };
  });
  return { notes, barCount: bars, beats: grid(bars) };
}

/* Un riff en pentatónica de Mi menor, negras, durante 4 compases */
function eMinorRiff() {
  const riff = [40, 43, 45, 47, 50, 47, 45, 43];   // Mi Sol La Si Re Si La Sol
  const events = [];
  for (let beat = 0; beat < 16; beat++) events.push([beat, 1, riff[beat % riff.length]]);
  return song(events, 4);
}

test("encuentra Mi menor y su pentatónica", () => {
  const a = Theory.analyze(eMinorRiff());
  assert.equal(a.keyName, "Mi menor");
  assert.equal(a.scale.id, "pentaMinor");
  assert.deepEqual(a.scale.notes, ["Mi", "Sol", "La", "Si", "Re"]);
  assert.equal(a.scale.outside.length, 0);
  assert.deepEqual(a.signature, { sharps: 1, flats: 0 });
  assert.equal(a.relative, "Sol mayor");
});

test("con las mismas notas, la raíz de los compases decide entre la relativa mayor y menor", () => {
  const riff = [43, 47, 50, 45];   // Sol Si Re La: misma escala, pero cada compás arranca en Sol
  const events = [];
  for (let beat = 0; beat < 16; beat++) events.push([beat, 1, riff[beat % 4]]);
  assert.equal(Theory.analyze(song(events, 4)).keyName, "Sol mayor");
});

test("con Fa# la escala crece a la menor natural; con Fa se nombra como nota de fuera", () => {
  const withNote = (pitch) => {
    const s = eMinorRiff();
    s.notes[6] = { ...s.notes[6], pitch, fret: pitch - A };   // compás 2
    s.notes[10] = { ...s.notes[10], pitch, fret: pitch - A };
    return Theory.analyze(s);
  };
  const sharp = withNote(42);
  assert.equal(sharp.scale.id, "minor");
  assert.equal(sharp.scale.outside.length, 0);

  const natural = withNote(41);
  assert.equal(natural.keyName, "Mi menor");
  assert.equal(natural.scale.outside[0].name, "Fa");
  assert.equal(natural.scale.outside[0].bar, 1);
});

test("reconoce la I–V–vi–IV en Do mayor con un acorde por compás", () => {
  const roots = [36, 43, 45, 41];   // Do Sol La Fa
  const events = [];
  for (let bar = 0; bar < 8; bar++) {
    const r = roots[bar % 4];
    events.push([bar * 4, 2, r], [bar * 4 + 2, 1, r + 12], [bar * 4 + 3, 1, r + 7]);
  }
  const a = Theory.analyze(song(events, 8));
  assert.equal(a.keyName, "Do mayor");
  assert.deepEqual(a.progression.degrees, ["I", "V", "vi", "IV"]);
  assert.equal(a.progression.known, "la progresión pop por excelencia");
  assert.ok(a.intervals.octave.share > 0.08, "hay saltos de octava");
});

test("semicorcheas y síncopa en el ritmo", () => {
  const sixteenths = Array.from({ length: 32 }, (_, i) => [i / 4, 0.25, 40 + (i % 2) * 7]);
  assert.equal(Theory.analyze(song(sixteenths, 2)).rhythm.subdivision, "semicorcheas");

  const syncopated = [];
  for (let beat = 0; beat < 16; beat += 2) syncopated.push([beat, 0.5, 40], [beat + 0.5, 1.5, 47]);
  const r = Theory.analyze(song(syncopated, 4)).rhythm;
  assert.equal(r.beatsPerBar, 4);
  assert.equal(r.bpm, 120);
  assert.ok(r.syncopation >= 0.4, `síncopa ${r.syncopation}`);
});

test("las tarjetas siguen el orden de los niveles y traen texto", () => {
  const cards = Theory.concepts(Theory.analyze(eMinorRiff()));
  const levels = cards.map(c => c.level);
  assert.deepEqual(levels, [...levels].sort((x, y) => x - y));
  assert.ok(cards.some(c => c.level === 3 && c.title.includes("pentatónica menor")));
  assert.ok(cards.every(c => c.text.length > 20 && c.levelName));
});

test("el consejo apunta al cambio de posición si la mano viaja", () => {
  const a = Theory.analyze(eMinorRiff());
  const stretch = [
    { t: 0, dur: 0.5, string: 0, fret: 3, pitch: 31, bar: 4 },
    { t: 0.5, dur: 0.5, string: 0, fret: 10, pitch: 38, bar: 4 },
  ];
  assert.match(Theory.tip(a, stretch), /del traste 3 al 10/);
  assert.match(Theory.tip(a, [{ ...stretch[0] }]), /compás 5/);
});

test("sin notas no hay análisis", () => {
  assert.equal(Theory.analyze({ notes: [], barCount: 0, beats: [] }), null);
  assert.deepEqual(Theory.concepts(null), []);
  assert.equal(Theory.tip(null, []), "");
});
