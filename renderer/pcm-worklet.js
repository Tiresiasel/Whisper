class PCMCollector extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(2048);
    this.offset = 0;
    this.active = true;
    this.port.onmessage = (e) => {
      if (e.data === 'stop') {
        this.flush();
        this.active = false;
        this.port.postMessage({ done: true });
      }
    };
  }
  flush() {
    if (this.offset) {
      const chunk = this.buffer.slice(0, this.offset);
      this.port.postMessage({ chunk }, [chunk.buffer]);
      this.offset = 0;
    }
  }
  process(inputs) {
    if (!this.active) return false;
    const channel = inputs[0]?.[0];
    if (channel)
      for (const sample of channel) {
        this.buffer[this.offset++] = sample;
        if (this.offset === this.buffer.length) this.flush();
      }
    return true;
  }
}
registerProcessor('pcm-collector', PCMCollector);
