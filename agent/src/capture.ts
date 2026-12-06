/**
 * Hidden page that captures what the PC is playing (WASAPI loopback, through
 * Chromium's display-media loopback on Windows) and streams mono PCM to the
 * main process. Audio never leaves memory.
 */
declare const listener: { pcm(d: Float32Array, sr: number): void; captureStatus(i: unknown): void };

async function start() {
  try {
    // the main process answers this with { video: <screen>, audio: 'loopback' } — no picker is shown
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    stream.getVideoTracks().forEach((t) => t.stop()); // only the audio is used
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error('No system audio track was provided (loopback unavailable on this system).');
    const ctx = new AudioContext();
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const node = new AudioWorkletNode(ctx, 'pcm-collector');
    node.port.onmessage = (e) => listener.pcm(e.data as Float32Array, ctx.sampleRate);
    src.connect(node); // not connected to the speakers: nothing is played back
    listener.captureStatus({ ok: true, source: 'loopback', sampleRate: ctx.sampleRate, since: Date.now() });
    track.addEventListener('ended', () => listener.captureStatus({ ok: false, source: 'loopback', error: 'Audio device changed or capture ended' }));
  } catch (e) {
    listener.captureStatus({ ok: false, source: 'none', error: e instanceof Error ? e.message : String(e) });
  }
}
void start();
