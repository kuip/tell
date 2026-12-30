// Average samples over each 1/16000 s window, including fractional edges.
// Keep the phase across render quanta for 44.1 kHz devices.
class Microphone extends AudioWorkletProcessor {
  ratio = sampleRate / 16000
  remaining = this.ratio
  sum = 0
  buffer = new Float32Array(640)
  index = 0
  process(inputs) {
    const channel = inputs[0][0]
    if (!channel) return true
    for (const sample of channel) {
      let weight = 1
      while (weight > 0) {
        const take = Math.min(weight, this.remaining)
        this.sum += sample * take
        weight -= take
        this.remaining -= take
        if (this.remaining < 1e-8) {
          this.buffer[this.index++] = this.sum / this.ratio
          this.sum = 0
          this.remaining = this.ratio
          if (this.index === this.buffer.length) {
            this.port.postMessage(this.buffer)
            this.index = 0
          }
        }
      }
    }
    return true
  }
}
registerProcessor('tell-microphone', Microphone)
