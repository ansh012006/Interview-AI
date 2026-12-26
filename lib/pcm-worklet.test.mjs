import test from "node:test";
import assert from "node:assert/strict";

let Processor;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.messages = [];
    this.port = {
      postMessage: (data) => this.messages.push(data),
    };
  }
};
globalThis.registerProcessor = (_name, cls) => {
  Processor = cls;
};
await import("../public/pcm-worklet.js");

test("worklet emits 1600-sample int16 chunks from summed inputs", () => {
  const p = new Processor();
  for (let off = 0; off < 1600; off += 128) {
    const sys = new Float32Array(128).fill(0.25);
    const mic = new Float32Array(128).fill(0.25);
    p.process([[sys], [mic]]);
  }
  assert.equal(p.messages.length, 1);
  const i16 = new Int16Array(p.messages[0]);
  assert.equal(i16.length, 1600);
  assert.equal(i16[0], 16384);
});

test("worklet works with only the mic input connected and clamps overflow", () => {
  const p = new Processor();
  for (let off = 0; off < 1600; off += 128) {
    const mic = new Float32Array(128).fill(1.5);
    p.process([[], [mic]]);
  }
  assert.equal(p.messages.length, 1);
  const i16 = new Int16Array(p.messages[0]);
  assert.equal(i16[0], 32767);
});
