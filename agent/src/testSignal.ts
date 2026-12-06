/** A synthetic "song" (chords, kick, hats) for --test-signal and --self-test. */
export function* testSong(sr: number, chunk: number, bpm = 112, root = 57): Generator<Float32Array> {
  let i = 0;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const f = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
  const beat = 60 / bpm;
  for (;;) {
    const x = new Float32Array(chunk);
    for (let k = 0; k < chunk; k++, i++) {
      const t = i / sr;
      const bar = Math.floor(t / (beat * 4)) % 4;
      // i – iv – V – i in A minor (Am, Dm, E, Am): unambiguous key
      const [r, third] = [[root, 3], [root + 5, 3], [root + 7, 4], [root, 3]][bar];
      let s = 0;
      for (const iv of [0, third, 7]) s += Math.sin(2 * Math.PI * f(r + iv) * t);
      s *= 0.4;
      const ph = t % beat;
      s += Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-ph * 30)) * ph) * Math.exp(-ph * 12);
      s += rnd() * Math.exp(-(t % (beat / 2)) * 60) * 0.25;
      x[k] = s * 0.2;
    }
    yield x;
  }
}
