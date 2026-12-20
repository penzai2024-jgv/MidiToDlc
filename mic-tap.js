/* Corre en el hilo de audio: pasa el micrófono en bloques, cada uno con la hora exacta de su primera muestra.
   Una interfaz de dos líneas entrega la 1 por el canal izquierdo y la 2 por el derecho: se escucha la que
   suena, sin sumarlas para no añadir el ruido de la otra. */
const BLOCK_SIZE = 256;
const POWER_DECAY = 0.95;     // memoria de unas decenas de ms
const SWITCH_RATIO = 4;       // 6 dB de ventaja para cambiar de canal
const SWITCH_FLOOR = 1e-6;    // -60 dB: por debajo es ruido y no se cambia

class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK_SIZE);
    this.filled = 0;
    this.startTime = 0;
    this.channel = 0;
    this.powers = [];
  }

  pickChannel(channels) {
    this.powers = channels.map((data, c) => {
      const power = data.reduce((sum, v) => sum + v * v, 0) / data.length;
      return Math.max(power, (this.powers[c] || 0) * POWER_DECAY);
    });
    if (this.channel >= channels.length) this.channel = 0;
    const loudest = this.powers.indexOf(Math.max(...this.powers));
    const power = this.powers[loudest];
    if (power > SWITCH_FLOOR && power > this.powers[this.channel] * SWITCH_RATIO) this.channel = loudest;
    return channels[this.channel];
  }

  process(inputs) {
    if (!inputs[0].length) return true;
    const input = this.pickChannel(inputs[0]);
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
