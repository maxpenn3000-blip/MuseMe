import type { ListenerMessage, ListenerStatus } from '../../src/analysis/protocol';
import type { LiveAtmosphere, TrackSummary } from '../../src/analysis/listener';

declare const listener: { onMessage(fn: (m: ListenerMessage) => void): void; command(c: string): void };
const KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const $ = (id: string) => document.getElementById(id)!;

function bars(el: HTMLElement, rows: [string, number, string][]) {
  if (el.children.length !== rows.length * 3) {
    el.innerHTML = rows.map(([l]) => `<span>${l}</span><span class="bar"><i></i></span><span class="num"></span>`).join('');
  }
  rows.forEach(([, v, txt], i) => {
    (el.children[i * 3 + 1].firstChild as HTMLElement).style.width = `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
    el.children[i * 3 + 2].textContent = txt;
  });
}
const pct = (v: number) => `${Math.round(v * 100)}%`;

function track(t: TrackSummary | null) {
  const el = $('track');
  if (!t) return void (el.innerHTML = '<dt>—</dt><dd>Nothing being analysed</dd>');
  const row = (k: string, v: string) => `<dt>${k}</dt><dd>${v}</dd>`;
  el.innerHTML = [
    row('Duration', `${t.durationSec} s`),
    row('Tempo', t.bpm ? `${t.bpm.value} BPM <span class="muted">(confidence ${pct(t.bpm.confidence)}, ${t.bpm.samples} windows)</span>` : '…'),
    row('Key', t.key ? `${KEYS[t.key.value.tonic]} ${t.key.value.mode} <span class="muted">(confidence ${pct(t.key.confidence)})</span>` : '…'),
    row('Brightness', t.centroidHz ? `${t.centroidHz.value} Hz centroid` : '…'),
    row('Bands', t.bands ? `low ${pct(t.bands.value.low)} · mid ${pct(t.bands.value.mid)} · high ${pct(t.bands.value.high)}` : '…'),
    row('Loudness', t.loudnessDb ? `${t.loudnessDb.value} dBFS <span class="muted">(depends on volume)</span>` : '…'),
    row('Dynamics', t.dynamicsDb ? `${t.dynamicsDb.value} dB` : '…'),
    row('Music likelihood', pct(t.musicLikelihood)),
  ].join('');
}

function status(s: ListenerStatus) {
  const label = s.paused ? 'Paused' : !s.capture.ok && s.capture.source !== 'test-signal' ? 'Not capturing' : s.state === 'analysing' ? 'Analysing music' : s.state === 'listening' ? 'Listening — not music' : 'Idle — nothing playing';
  $('state').className = 'state ' + (s.paused ? '' : !s.capture.ok && s.capture.source !== 'test-signal' ? 'error' : s.state);
  $('stateText').textContent = label;
  $('pause').textContent = s.paused ? 'Resume' : 'Pause';
  const e = s.evidence;
  bars($('evidence'), [
    ['Likelihood', e.likelihood, pct(e.likelihood)],
    ['Tonality', e.tonality, pct(e.tonality)],
    ['Beat', e.pulse, pct(e.pulse)],
    ['Pauses', e.pauses, pct(e.pauses)],
    ['Syllabic', e.syllabic, pct(e.syllabic)],
  ]);
  track(s.current);
  $('sys').innerHTML = [
    ['Capture', s.capture.ok ? `${s.capture.source} · ${s.capture.sampleRate ?? '?'} Hz` : `off${s.capture.error ? ' — ' + s.capture.error : ''}`],
    ['CPU', `${s.cpu}% of one core`],
    ['Memory', `${s.memoryMB} MB`],
    ['Version', s.version],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('recent').innerHTML = s.recent.length
    ? s.recent.slice(0, 8).map((t) => `<li>${new Date(t.startedAt).toLocaleTimeString()} · ${Math.round(t.durationSec / 60)}:${String(t.durationSec % 60).padStart(2, '0')} · ${t.bpm ? Math.round(t.bpm.value) + ' BPM' : '–'} · ${t.key ? KEYS[t.key.value.tonic] + ' ' + t.key.value.mode : '–'}</li>`).join('')
    : '<li class="muted">None yet</li>';
}

function liveBars(a: LiveAtmosphere) {
  bars($('bars'), [
    ['Energy', a.energy, pct(a.energy)],
    ['Bass', a.bass, pct(a.bass)],
    ['Mid', a.mid, pct(a.mid)],
    ['Highs', a.high, pct(a.high)],
    ['Brightness', a.brightness, pct(a.brightness)],
    ['Pulse', a.pulse, pct(a.pulse)],
    ['Level', (a.db + 60) / 60, `${Math.round(a.db)} dB`],
  ]);
}

listener.onMessage((m) => {
  if (m.type === 'status') status(m.status);
  else if (m.type === 'live') liveBars(m.live);
  else if (m.type === 'track') track(m.track.finished ? null : m.track);
});
$('connect').onclick = () => listener.command('connect');
$('pause').onclick = () => listener.command($('pause').textContent === 'Pause' ? 'pause' : 'resume');
listener.command('status');
