const processor = `registerProcessor('speech', class extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0][0]
    if (channel) this.port.postMessage(channel)
    return true
  }
})`

export const worklet = () => new Response(processor, { headers: { 'content-type': 'text/javascript', 'cache-control': 'no-cache' } })
