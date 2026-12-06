/**
 * Sonic Listener — runs in the background (tray), analyses music playing on
 * this PC, locally. No audio is stored or uploaded.
 *
 *   capture page (hidden) ──PCM──► main ──► worker (ListenerCore + Essentia.js)
 *                                    │◄────── state / live / track events
 *                                    ├─► tray tooltip, diagnostics window
 *                                    ├─► 127.0.0.1 HTTP + WebSocket (paired web app)
 *                                    └─► sessions.json (summaries only)
 */
import { app, BrowserWindow, desktopCapturer, ipcMain, Menu, nativeImage, powerMonitor, session, shell, Tray } from 'electron';
import { Worker } from 'node:worker_threads';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startServer, type Server } from './server';
import { testSong } from './testSignal';
import { LISTENER_VERSION, type CaptureInfo, type ListenerMessage, type ListenerStatus } from '../../src/analysis/protocol';
import type { LiveAtmosphere, ListenerState, TrackSummary } from '../../src/analysis/listener';
import type { MusicEvidence } from '../../src/analysis/detect';

const args = process.argv.slice(1);
const SELF_TEST = args.find((a) => a.startsWith('--self-test'));
const TEST_SIGNAL = args.includes('--test-signal') || !!SELF_TEST;
const KEY_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

interface Config {
  token: string;
  startAtLogin: boolean;
  paused: boolean;
  appUrl: string;
}

// nothing here needs the GPU; this saves a process and memory
app.disableHardwareAcceleration();
if (!SELF_TEST && !app.requestSingleInstanceLock()) app.quit();
const SHOT = args.find((a) => a.startsWith('--screenshot='))?.split('=')[1];

const userFile = (n: string) => path.join(app.getPath('userData'), n);
function loadConfig(): Config {
  const d: Config = { token: randomBytes(24).toString('hex'), startAtLogin: true, paused: false, appUrl: 'https://maxpenn3000-blip.github.io/MuseMe/' };
  try {
    return { ...d, ...JSON.parse(readFileSync(userFile('config.json'), 'utf8')) };
  } catch {
    return d;
  }
}
let config: Config;
const saveConfig = () => writeFileSync(userFile('config.json'), JSON.stringify(config, null, 2));

let sessions: TrackSummary[] = [];
const saveSessions = () => writeFileSync(userFile('sessions.json'), JSON.stringify(sessions.slice(0, 200)));

let state: ListenerState = 'idle';
let evidence: MusicEvidence = { tonality: 0, pulse: 0, pauses: 1, syllabic: 0, likelihood: 0 };
let capture: CaptureInfo = { ok: false, source: 'none' };
let current: TrackSummary | null = null;
let live: LiveAtmosphere | null = null;
let cpu = 0;
let memoryMB = 0;
let lastPcmAt = 0;
let estimatorName = '';

let worker: Worker;
let server: Server;
let tray: Tray | null = null;
let captureWin: BrowserWindow | null = null;
let diagWin: BrowserWindow | null = null;

function status(): ListenerStatus {
  return { app: 'sonic-listener', version: LISTENER_VERSION, state, paused: config.paused, capture, evidence, cpu, memoryMB, current, recent: sessions.slice(0, 20) };
}
function emit(m: ListenerMessage) {
  server?.broadcast(m);
  diagWin?.webContents.send('msg', m);
}
function emitStatus() {
  emit({ type: 'status', status: status() });
  updateTray();
}

function startWorker() {
  worker = new Worker(path.join(__dirname, 'worker.js'));
  worker.on('message', (m: any) => {
    if (m.type === 'ready') estimatorName = m.estimator;
    else if (m.type === 'state') {
      const changed = m.state !== state;
      state = m.state;
      evidence = m.evidence;
      if (state === 'idle') current = null;
      if (changed) emitStatus();
    } else if (m.type === 'live') {
      live = m.live;
      emit({ type: 'live', live: m.live });
    } else if (m.type === 'track') {
      const t: TrackSummary = m.track;
      current = t.finished ? null : t;
      if (t.finished) {
        sessions = [t, ...sessions.filter((s) => s.id !== t.id)];
        if (!SELF_TEST) saveSessions();
      }
      emit({ type: 'track', track: t });
      emitStatus();
    }
  });
  worker.on('error', (e) => console.error('worker error', e));
}

// ── capture ───────────────────────────────────────────────────────────────
function startCapture() {
  stopCapture();
  if (config.paused) return;
  captureWin = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
  });
  void captureWin.loadFile(path.join(__dirname, 'capture.html'));
}
function stopCapture() {
  captureWin?.destroy();
  captureWin = null;
  worker?.postMessage({ type: 'reset' });
}

ipcMain.on('pcm', (_e, data: Float32Array, sr: number) => {
  if (config.paused || TEST_SIGNAL) return;
  lastPcmAt = Date.now();
  worker.postMessage({ type: 'pcm', sr, data }, [data.buffer as ArrayBuffer]);
});
ipcMain.on('capture-status', (_e, info: CaptureInfo) => {
  capture = info;
  emitStatus();
  // device changed / capture ended: try again shortly
  if (!info.ok && info.source === 'loopback' && !config.paused) setTimeout(startCapture, 2000);
});
ipcMain.on('command', (_e, c: string) => {
  if (c === 'pause') setPaused(true);
  else if (c === 'resume') setPaused(false);
  else if (c === 'connect') connectApp();
  else if (c === 'status') diagWin?.webContents.send('msg', { type: 'status', status: status() });
});

function setPaused(p: boolean) {
  config.paused = p;
  saveConfig();
  if (p) {
    stopCapture();
    state = 'idle';
    current = null;
    capture = { ok: false, source: 'none', error: 'Paused' };
  } else startCapture();
  emitStatus();
}

function connectApp() {
  void shell.openExternal(`${config.appUrl}#listener=${server.port}.${config.token}`);
}

// ── UI ────────────────────────────────────────────────────────────────────
function describe(): string {
  if (config.paused) return 'Paused';
  if (!capture.ok && capture.source !== 'test-signal') return `Not capturing${capture.error ? ': ' + capture.error : ''}`;
  if (state === 'idle') return 'Idle — nothing playing';
  if (state === 'listening') return 'Listening — not music';
  const bits = ['Analysing'];
  if (current?.bpm) bits.push(`${Math.round(current.bpm.value)} BPM`);
  if (current?.key) bits.push(`${KEY_NAMES[current.key.value.tonic]} ${current.key.value.mode}`);
  return bits.join(' · ');
}
function updateTray() {
  if (!tray) return;
  tray.setToolTip(`Sonic Listener — ${describe()}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: describe(), enabled: false },
      { type: 'separator' },
      { label: 'Open Sonic Landscape (connect)', click: connectApp },
      { label: 'Diagnostics…', click: showDiag },
      config.paused ? { label: 'Resume listening', click: () => setPaused(false) } : { label: 'Pause listening', click: () => setPaused(true) },
      {
        label: 'Start when I sign in',
        type: 'checkbox',
        checked: config.startAtLogin,
        click: (i) => {
          config.startAtLogin = i.checked;
          saveConfig();
          app.setLoginItemSettings({ openAtLogin: i.checked });
        },
      },
      { type: 'separator' },
      { label: 'Quit Sonic Listener', click: () => app.quit() },
    ]),
  );
}
function showDiag() {
  if (diagWin) return diagWin.show();
  diagWin = new BrowserWindow({ width: 560, height: 720, title: 'Sonic Listener — diagnostics', autoHideMenuBar: true, backgroundColor: '#0d0c12', webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  void diagWin.loadFile(path.join(__dirname, 'diag.html'));
  diagWin.webContents.on('did-finish-load', () => diagWin?.webContents.send('msg', { type: 'status', status: status() }));
  diagWin.on('closed', () => (diagWin = null));
}

// ── resource use ──────────────────────────────────────────────────────────
setInterval(() => {
  if (!app.isReady()) return;
  const ms = app.getAppMetrics();
  cpu = Math.round(ms.reduce((a, m) => a + m.cpu.percentCPUUsage, 0) * 10) / 10;
  memoryMB = Math.round(ms.reduce((a, m) => a + m.memory.workingSetSize, 0) / 1024);
  // watchdog: capture says ok but no audio for 15 s (Chromium normally sends silence too)
  if (capture.ok && capture.source === 'loopback' && Date.now() - lastPcmAt > 15000) startCapture();
  if (diagWin || server?.clients()) emitStatus();
}, 2000);

// ── test signal ───────────────────────────────────────────────────────────
function runTestSignal(realtime: boolean, seconds = Infinity) {
  const sr = 44100;
  const chunk = 4410;
  const gen = testSong(sr, chunk);
  capture = { ok: true, source: 'test-signal', sampleRate: sr, since: Date.now() };
  let sent = 0;
  return new Promise<void>((resolve) => {
    const tick = () => {
      const n = realtime ? 1 : 50;
      for (let i = 0; i < n && sent < seconds * 10; i++, sent++) {
        const x = gen.next().value!;
        worker.postMessage({ type: 'pcm', sr, data: x }, [x.buffer]);
      }
      if (sent >= seconds * 10) return resolve();
      setTimeout(tick, realtime ? 100 : 0);
    };
    tick();
  });
}

// ── self-test (used by CI on Windows and here) ────────────────────────────
async function selfTest(out: string) {
  const report: any = { platform: process.platform, arch: process.arch, electron: process.versions.electron, version: LISTENER_VERSION };
  const t0 = Date.now();
  await runTestSignal(false, 45);
  // let the worker finish, then end the "song" with silence
  const sil = new Float32Array(4410);
  for (let i = 0; i < 40; i++) worker.postMessage({ type: 'pcm', sr: 44100, data: sil.slice() });
  await new Promise((r) => setTimeout(r, 4000));
  report.estimator = estimatorName;
  report.analysisSeconds = (Date.now() - t0) / 1000;
  report.testSong = sessions[0] ?? null;
  report.testSongOk = !!sessions[0]?.bpm && Math.abs(sessions[0].bpm.value - 112) < 4 && sessions[0].key?.value.tonic === 9 && sessions[0].key?.value.mode === 'minor';
  // local API
  report.api = await new Promise((resolve) => {
    http
      .get({ host: '127.0.0.1', port: server.port, path: '/status', headers: { authorization: `Bearer ${config.token}` } }, (res) => {
        let b = '';
        res.on('data', (d) => (b += d));
        res.on('end', () => resolve({ status: res.statusCode, port: server.port, state: JSON.parse(b).state }));
      })
      .on('error', (e) => resolve({ error: String(e) }));
  });
  report.apiRejectsNoToken = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: server.port, path: '/status' }, (res) => resolve(res.statusCode === 401)).on('error', () => resolve(false));
  });
  // real loopback capture (needs an audio device; CI runners may not have one)
  capture = { ok: false, source: 'none' };
  const loop = new Promise<CaptureInfo>((resolve) => {
    const h = (_e: unknown, info: CaptureInfo) => {
      ipcMain.off('capture-status', h);
      resolve(info);
    };
    ipcMain.on('capture-status', h);
    setTimeout(() => resolve({ ok: false, source: 'none', error: 'timeout' }), 10000);
  });
  startCapture();
  report.loopback = await loop;
  report.cpu = cpu;
  report.memoryMB = memoryMB;
  report.ok = report.testSongOk && report.api?.status === 200 && report.apiRejectsNoToken === true;
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  app.exit(report.ok ? 0 : 1);
}

// ── lifecycle ─────────────────────────────────────────────────────────────
app.on('second-instance', () => showDiag());
app.on('window-all-closed', () => {
  /* keep running in the tray */
});
powerMonitor.on('resume', () => setTimeout(startCapture, 3000));

void app.whenReady().then(async () => {
  config = loadConfig();
  if (!SELF_TEST) saveConfig();
  try {
    if (!SELF_TEST && existsSync(userFile('sessions.json'))) sessions = JSON.parse(readFileSync(userFile('sessions.json'), 'utf8'));
  } catch {
    sessions = [];
  }
  session.defaultSession.setDisplayMediaRequestHandler((_req, callback) => {
    desktopCapturer
      .getSources({ types: ['screen'] })
      .then((sources) => callback({ video: sources[0], audio: 'loopback' }))
      .catch(() => callback({}));
  });
  startWorker();
  server = await startServer(config.token, status, () => sessions);
  if (SELF_TEST) return void selfTest(SELF_TEST.split('=')[1] || 'selftest.json');
  if (process.platform === 'win32') app.setLoginItemSettings({ openAtLogin: config.startAtLogin });
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png')));
  tray.on('click', showDiag);
  updateTray();
  if (TEST_SIGNAL) void runTestSignal(true);
  else startCapture();
  if (!args.includes('--hidden') && !app.getLoginItemSettings().wasOpenedAtLogin) showDiag();
  if (SHOT) {
    // docs/debug: capture the diagnostics window after some test audio
    setTimeout(async () => {
      const img = await diagWin!.webContents.capturePage();
      writeFileSync(SHOT, img.toPNG());
      console.log(JSON.stringify({ cpu, memoryMB, state }));
      app.exit(0);
    }, 26000);
  }
});
