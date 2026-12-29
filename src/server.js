import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { Room, RoomError } from './room.js';
import { lookupVideo, parseVideoId, searchVideos, YoutubeError } from './youtube.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8',
};
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // sem I, L e O, fáceis de confundir
const MAX_ROOMS = 1000;
const EMPTY_ROOM_MS = 30 * 60_000;
const MAX_CACHE = 500;
const REACTIONS = new Set(['👏', '🔥', '😍', '😂']);
const REACTION_GAP_MS = 200;

export function createApp({ youtubeKey, publicUrl, fetch = globalThis.fetch } = {}) {
  const rooms = new Map(); // código -> { room, sockets, emptySince }
  const searches = new Map();

  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

  function broadcast(entry) {
    const state = entry.room.publicState(Date.now());
    for (const ws of entry.sockets) send(ws, { t: 'state', state });
  }

  function createRoom() {
    if (rooms.size >= MAX_ROOMS) throw new RoomError('Há salas demais abertas. Tente mais tarde.');
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    while (rooms.has(code));
    const entry = { room: new Room(code), sockets: new Set(), emptySince: null };
    rooms.set(code, entry);
    return entry;
  }

  async function search(q) {
    const id = parseVideoId(q);
    if (id) return [await lookupVideo(id, { fetch })];
    const key = q.toLowerCase().replace(/\s+/g, ' ');
    if (!searches.has(key)) {
      const results = await searchVideos(q, { key: youtubeKey, fetch });
      if (searches.size >= MAX_CACHE) searches.delete(searches.keys().next().value);
      searches.set(key, results);
    }
    return searches.get(key);
  }

  async function handle(req, res) {
    const reply = (status, type, body, headers = {}) => {
      res.writeHead(status, {
        'content-type': type,
        'x-content-type-options': 'nosniff',
        // O player do YouTube recusa páginas que não informam a origem.
        'referrer-policy': 'strict-origin-when-cross-origin',
        'cache-control': 'no-cache',
        ...headers,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const json = (status, data) => reply(status, 'application/json', JSON.stringify(data));
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'Método inválido' });

    let url, pathname;
    try {
      url = new URL(req.url, 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return json(400, { error: 'Endereço inválido' });
    }
    if (pathname === '/healthz') return json(200, { ok: true });

    if (pathname === '/api/search') {
      // Só quem está numa sala gasta a cota da busca.
      if (!rooms.has(url.searchParams.get('code'))) return json(404, { error: 'Essa sala não existe mais.' });
      const q = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
      if (!q) return json(400, { error: 'Digite o nome da música.' });
      try {
        return json(200, { results: await search(q) });
      } catch (err) {
        if (err instanceof YoutubeError) return json(502, { error: err.message });
        throw err;
      }
    }

    const qr = pathname.match(/^\/qr\/([A-Z]{4})\.(png|svg)$/);
    if (qr) {
      const proto = (req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim();
      const base = publicUrl ?? `${proto}://${req.headers.host}`;
      const link = `${base}/s/${qr[1]}`;
      // PNG: o modo escuro de alguns celulares apaga o contraste do SVG. O SVG fica para TVs com a página antiga aberta.
      return qr[2] === 'png' ? reply(200, 'image/png', await QRCode.toBuffer(link, { width: 740, margin: 2 }))
        : reply(200, 'image/svg+xml', await QRCode.toString(link, { type: 'svg', margin: 2 }));
    }

    const file = pathname === '/' ? 'tv.html'
      : pathname === '/entrar' || /^\/s\/[^/]+$/.test(pathname) ? 'phone.html'
      : pathname.slice(1);
    const full = path.join(PUBLIC, file);
    if (!full.startsWith(PUBLIC) || !TYPES[path.extname(full)]) return reply(404, 'text/plain', 'Not found');
    let body;
    try {
      body = await readFile(full);
    } catch {
      return reply(404, 'text/plain', 'Not found');
    }
    reply(200, TYPES[path.extname(full)], body,
      file.startsWith('fonts/') ? { 'cache-control': 'public, max-age=31536000, immutable' }
        : file.startsWith('art/') ? { 'cache-control': 'public, max-age=86400' } : {});
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

  function attach(ws, entry, session) {
    ws.session = { entry, ...session };
    entry.sockets.add(ws);
    entry.emptySince = null;
  }

  function onMessage(ws, msg) {
    const now = Date.now();
    if (!ws.session) {
      if (msg.t === 'tv') {
        const found = rooms.get(msg.code);
        const entry = found && found.room.key === msg.key ? found : createRoom();
        attach(ws, entry, { role: 'tv' });
        send(ws, { t: 'room', code: entry.room.code, key: entry.room.key });
      } else if (msg.t === 'join') {
        const entry = rooms.get(String(msg.code).toUpperCase());
        if (!entry) return send(ws, { t: 'gone' });
        const member = entry.room.join(msg.name, msg.token, msg.avatar);
        attach(ws, entry, { role: 'phone', memberId: member.id });
        send(ws, { t: 'joined', ...member, search: Boolean(youtubeKey) });
      } else return;
      return broadcast(ws.session.entry);
    }

    const { entry, role, memberId } = ws.session;
    const { room } = entry;
    if (role === 'phone' && msg.t === 'batch') {
      if (room.addBatch(memberId, msg.batch, now)) {
        const { score, quality, phrase } = room;
        const { combo } = room.publicState(now);
        for (const s of entry.sockets) send(s, { t: 'live', score, quality, phrase, combo });
      }
      return;
    }
    if (role === 'phone' && msg.t === 'react') {
      if (!REACTIONS.has(msg.emoji) || now - (ws.reactedAt ?? 0) < REACTION_GAP_MS) return;
      ws.reactedAt = now;
      for (const s of entry.sockets) if (s.session.role === 'tv') send(s, { t: 'react', emoji: msg.emoji });
      return;
    }
    const actions = role === 'tv' ? {
      started: () => room.tvStarted(msg.itemId, now),
      ended: () => room.tvEnded(msg.itemId, now),
      failed: () => room.tvFailed(msg.itemId, now),
      skip: () => room.tvSkip(msg.itemId, now),
      mode: () => room.setMode(msg.mode, now),
    } : {
      add: () => {
        room.add(memberId, msg.videoId, msg.title, now);
        send(ws, { t: 'added' });
      },
      remove: () => room.remove(memberId, msg.itemId),
      ready: () => room.ready(memberId),
      team: () => room.switchTeam(memberId, now),
      skip: () => room.skip(memberId, now),
    };
    if (!Object.hasOwn(actions, msg.t)) return;
    actions[msg.t]();
    broadcast(entry);
  }

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => {});
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      try {
        onMessage(ws, msg);
      } catch (err) {
        if (!(err instanceof RoomError)) console.error(err);
        send(ws, { t: 'error', message: err instanceof RoomError ? err.message : 'Algo deu errado. Tente de novo.' });
      }
    });
    ws.on('close', () => {
      const entry = ws.session?.entry;
      if (!entry) return;
      entry.sockets.delete(ws);
      if (!entry.sockets.size) entry.emptySince = Date.now();
    });
  });

  const clock = setInterval(() => {
    const now = Date.now();
    for (const [code, entry] of rooms) {
      if (entry.emptySince && now - entry.emptySince > EMPTY_ROOM_MS) rooms.delete(code);
      else if (entry.room.tick(now)) broadcast(entry);
    }
  }, 1000);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 30_000);
  server.on('close', () => {
    clearInterval(clock);
    clearInterval(heartbeat);
  });
  server.closeAll = () => {
    for (const ws of wss.clients) ws.terminate();
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  };
  return server;
}
