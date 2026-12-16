// Pruebas de la calificación con teclado MIDI: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/MidiToDlc/wwwroot/pitch.js"), "utf8"), { window, performance });

const E1 = 28, A1 = 33, A_MAJOR = [45, 52, 57, 61];
const start = (...list) => {
  const gems = list.map(([t, ...pitches]) => ({ t, pitches }));
  return { gems, judge: new window.KeyJudge(gems, () => {}) };
};

test("la tecla correcta a tiempo acierta y mide el error", () => {
  const { gems, judge } = start([1, E1]);
  judge.press(E1, 1.02, 1);
  assert.equal(gems[0].state, "hit");
  assert.equal(Math.round(gems[0].errorMs), 20);
  assert.equal(judge.stats.perfect, 1);
});

test("vale cualquier octava", () => {
  const { gems, judge } = start([1, E1]);
  judge.press(E1 + 36, 1, 1);
  assert.equal(gems[0].state, "hit");
});

test("otra nota no acierta, y se puede corregir dentro del margen", () => {
  const { gems, judge } = start([1, E1]);
  judge.press(A1, 0.95, 1);
  assert.equal(gems[0].state, "pending");
  assert.equal(gems[0].wrong, A1);
  judge.press(E1, 1.1, 1);
  assert.equal(gems[0].state, "hit");
});

test("lo que pasa sin tocarse falla con su razón", () => {
  const { gems, judge } = start([1, E1], [2, A1], [3, E1]);
  judge.press(E1, 2, 1);
  judge.press(E1, 3.3, 1);
  judge.tick(5, 1);
  assert.deepEqual(gems.map(g => g.reason), ["silent", "wrong", "timing"]);
  assert.equal(judge.stats.misses, 3);
});

test("cada tecla vale para una sola nota repetida", () => {
  const { gems, judge } = start([1, E1], [1.12, E1]);
  judge.press(E1, 1, 1);
  assert.deepEqual(gems.map(g => g.state), ["hit", "pending"]);
  judge.press(E1, 1.12, 1);
  assert.deepEqual(gems.map(g => g.state), ["hit", "hit"]);
});

test("el acorde necesita la mayoría de sus notas, y las que sobran no dañan la siguiente", () => {
  const { gems, judge } = start([1, ...A_MAJOR, 64], [1.1, 38]);
  judge.press(57, 1, 1);
  judge.press(61, 1.01, 1);
  assert.equal(gems[0].state, "pending");
  judge.press(64, 1.02, 1);
  assert.equal(gems[0].state, "hit");
  assert.equal(Math.round(gems[0].errorMs), 0);
  judge.press(69, 1.03, 1);
  assert.equal(gems[1].wrong, null);
});

test("un acorde a medias falla como incompleto", () => {
  const { gems, judge } = start([1, ...A_MAJOR]);
  judge.press(57, 1, 1);
  judge.tick(3, 1);
  assert.equal(gems[0].state, "miss");
  assert.equal(gems[0].partial, true);
});

test("a media velocidad el margen se mide en tiempo real", () => {
  const { gems, judge } = start([1, E1]);
  judge.press(E1, 1.1, 0.5);
  assert.equal(gems[0].state, "pending");
  assert.equal(Math.round(gems[0].offMs), 200);
});

test("espérame: la equivocada avisa, y el acorde pide las teclas abajo a la vez", () => {
  const { gems, judge } = start([1, E1], [2, ...A_MAJOR]);
  let wrong = 0;
  judge.onWrong = () => wrong++;
  judge.beginWait(gems[0]);
  judge.pressWaiting(gems[0], A1, [A1]);
  assert.equal(wrong, 1);
  judge.pressWaiting(gems[0], E1, [E1]);
  assert.equal(gems[0].state, "hit");
  judge.beginWait(gems[1]);
  judge.pressWaiting(gems[1], 57, [57]);
  judge.pressWaiting(gems[1], 61, [61]);
  assert.equal(gems[1].state, "pending");
  judge.pressWaiting(gems[1], 57, [61, 57]);
  judge.pressWaiting(gems[1], 64, [61, 57, 64]);
  assert.equal(gems[1].state, "hit");
  assert.equal(wrong, 1);
});

test("volver a empezar limpia lo tocado", () => {
  const { gems, judge } = start([1, ...A_MAJOR]);
  judge.press(57, 1, 1);
  judge.reset(0);
  assert.equal(gems[0].got, null);
});
