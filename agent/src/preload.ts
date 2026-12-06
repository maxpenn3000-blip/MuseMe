import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('listener', {
  // capture page → main
  pcm: (data: Float32Array, sr: number) => ipcRenderer.send('pcm', data, sr),
  captureStatus: (info: unknown) => ipcRenderer.send('capture-status', info),
  // diagnostics page ← main
  onMessage: (fn: (m: unknown) => void) => ipcRenderer.on('msg', (_e, m) => fn(m)),
  command: (c: string) => ipcRenderer.send('command', c),
});
