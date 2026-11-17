// An AudioWorklet that hands each block of microphone samples to the page, for push-to-talk.
// It is a file of its own (not a Blob) so the page's Content-Security-Policy needs no blob: in script-src.
class OmniPushToTalkTap extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) this.port.postMessage(channel.slice(0));
    return true;
  }
}
registerProcessor('omni-ptt-tap', OmniPushToTalkTap);
