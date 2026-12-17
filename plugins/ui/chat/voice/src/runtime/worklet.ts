const processor = `registerProcessor('speech', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.port.onmessage = () => {
      this.done = true
      this.port.postMessage(null)
    }
  }
  process(inputs) {
    if (this.done) return false
    const channel = inputs[0][0]
    if (channel) this.port.postMessage(channel)
    return true
  }
})`

export const worklet = () => new Response(processor, { headers: { 'content-type': 'text/javascript', 'cache-control': 'no-cache' } })
