// Pruebas de la captura de dos líneas: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FRAMES = 128;
const code = fs.readFileSync(path.join(__dirname, "../src/MidiToDlc/wwwroot/mic-tap.js"), "utf8");

function createTap() {
  let Tap;
  const sent = [];
  class AudioWorkletProcessor { constructor() { this.port = { postMessage: m => sent.push(m) }; } }
  vm.runInNewContext(code, { AudioWorkletProcessor, registerProcessor: (_, c) => { Tap = c; }, currentTime: 0, sampleRate: 48000 });
  const tap = new Tap();
  const feed = (levels, times = 2) => {
    for (let i = 0; i < times; i++) tap.process([levels.map(v => new Float32Array(FRAMES).fill(v))]);
    return sent.at(-1)?.samples[0];
  };
  return { feed, sent };
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} no es ${expected}`);

test("oye el bajo en la línea 1", () => near(createTap().feed([0.2, 0]), 0.2));
test("oye el bajo en la línea 2", () => near(createTap().feed([0, 0.2]), 0.2));
test("oye una entrada mono", () => near(createTap().feed([0.2]), 0.2));
test("el ruido no cambia de canal", () => near(createTap().feed([0, 0.0005]), 0));
test("vuelve a la línea 1 cuando la 2 calla", () => {
  const tap = createTap();
  tap.feed([0, 0.2]);
  near(tap.feed([0.2, 0], 200), 0.2);
});
test("dos líneas parecidas no hacen saltar el canal", () => near(createTap().feed([0.2, 0.25]), 0.2));
test("sin señal conectada no envía nada ni falla", () => {
  const tap = createTap();
  tap.feed([]);
  assert.equal(tap.sent.length, 0);
});
