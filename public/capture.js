class Capture extends AudioWorkletProcessor {
  constructor(){
    super()
    // Keep voice activity timing independent of the microphone sample rate.
    this.frame=Math.round(sampleRate/50)
    this.buf=new Float32Array(this.frame)
    this.count=0
  }
  process(inputs){
    const channel=inputs[0]?.[0]
    if(channel)for(const sample of channel){
      this.buf[this.count++]=sample
      if(this.count===this.buf.length){
        this.port.postMessage(this.buf,[this.buf.buffer])
        this.buf=new Float32Array(this.frame);this.count=0
      }
    }
    return true
  }
}
registerProcessor("chatbob-capture",Capture)
