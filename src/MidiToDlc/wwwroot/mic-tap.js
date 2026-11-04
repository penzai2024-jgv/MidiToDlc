/* Corre en el hilo de audio: pasa el micrófono en bloques, cada uno con la hora exacta de su primera muestra. */
const BLOCK_SIZE = 256;

class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK_SIZE);
    this.filled = 0;
    this.startTime = 0;
  }

  process(inputs) {
    const input = inputs[0][0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      if (this.filled === 0) this.startTime = currentTime + i / sampleRate;
      this.block[this.filled++] = input[i];
      if (this.filled === BLOCK_SIZE) {
        this.port.postMessage({ samples: this.block.slice(), time: this.startTime });
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("mic-tap", MicTap);
