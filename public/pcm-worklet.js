class PcmWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(1600);
    this.n = 0;
  }

  process(inputs) {
    const ch0 = inputs[0]?.[0];
    const ch1 = inputs[1]?.[0];
    const len = ch0?.length || ch1?.length || 0;
    for (let i = 0; i < len; i++) {
      let s = (ch0 ? ch0[i] : 0) + (ch1 ? ch1[i] : 0);
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      this.buf[this.n++] = Math.round(s * (s < 0 ? 0x8000 : 0x7fff));
      if (this.n === this.buf.length) {
        const out = this.buf.buffer.slice(0);
        this.port.postMessage(out, [out]);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-worklet", PcmWorklet);
