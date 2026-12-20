const processor = `registerProcessor('speech', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Float32Array(Math.round(sampleRate * 0.128))
    this.used = 0
    this.port.onmessage = () => {
      this.done = true
      if (this.used) this.send()
      this.port.postMessage(null)
    }
  }
  send() {
    const samples = this.frame.subarray(0, this.used)
    this.frame = new Float32Array(this.frame.length)
    this.used = 0
    this.port.postMessage(samples, [samples.buffer])
  }
  process(inputs) {
    if (this.done) return false
    const channel = inputs[0][0]
    if (!channel) return true
    let offset = 0
    while (offset < channel.length) {
      const count = Math.min(channel.length - offset, this.frame.length - this.used)
      this.frame.set(channel.subarray(offset, offset + count), this.used)
      this.used += count
      offset += count
      if (this.used === this.frame.length) this.send()
    }
    return true
  }
})`

export const worklet = () => new Response(processor, { headers: { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=86400' } })
