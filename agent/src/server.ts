/**
 * Local interface on 127.0.0.1 only. Requests need the pairing token. Browsers
 * may call it only from the Sonic Landscape origins listed in ALLOWED_ORIGINS.
 */
import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { LISTENER_PORTS, type ListenerMessage, type ListenerStatus } from '../../src/analysis/protocol';
import type { TrackSummary } from '../../src/analysis/listener';

export const ALLOWED_ORIGINS = ['https://maxpenn3000-blip.github.io', 'http://localhost:5173', 'http://127.0.0.1:5173'];

export interface Server {
  port: number;
  broadcast(m: ListenerMessage): void;
  clients(): number;
  close(): void;
}

export async function startServer(token: string, getStatus: () => ListenerStatus, getTracks: () => TrackSummary[]): Promise<Server> {
  const authed = (req: http.IncomingMessage) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const t = bearer || url.searchParams.get('token') || '';
    // constant-time-ish compare
    if (t.length !== token.length) return false;
    let d = 0;
    for (let i = 0; i < t.length; i++) d |= t.charCodeAt(i) ^ token.charCodeAt(i);
    return d === 0;
  };
  const cors = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      // Chrome's private/local network access preflight
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
  };
  const server = http.createServer((req, res) => {
    cors(req, res);
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    if (req.headers.origin && !ALLOWED_ORIGINS.includes(req.headers.origin)) return void res.writeHead(403).end();
    if (!authed(req)) return void res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"pairing token required"}');
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const send = (body: unknown) => res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    if (path === '/status') return send(getStatus());
    if (path === '/tracks') return send(getTracks());
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin;
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if ((origin && !ALLOWED_ORIGINS.includes(origin)) || path !== '/live' || !authed(req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: 'status', status: getStatus() } satisfies ListenerMessage));
    });
  });
  let port = 0;
  for (const p of LISTENER_PORTS) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(p, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      port = p;
      break;
    } catch {
      /* port busy: try the next */
    }
  }
  if (!port) throw new Error(`Ports ${LISTENER_PORTS.join(', ')} are all in use`);
  return {
    port,
    broadcast(m) {
      const s = JSON.stringify(m);
      wss.clients.forEach((c: WebSocket) => c.readyState === c.OPEN && c.send(s));
    },
    clients: () => wss.clients.size,
    close() {
      wss.clients.forEach((c) => c.terminate());
      server.close();
    },
  };
}
