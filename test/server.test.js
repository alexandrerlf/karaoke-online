import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../src/server.js';

let app, base;
before(async () => {
  app = createApp();
  await new Promise((r) => app.listen(0, r));
  base = `http://localhost:${app.address().port}`;
});
after(() => app.closeAll());

async function connect(hello) {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
  const seen = [];
  const waiting = [];
  ws.on('message', (d) => {
    seen.push(JSON.parse(d));
    for (const check of [...waiting]) check();
  });
  await new Promise((r) => ws.on('open', r));
  const c = {
    ws,
    send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    next: (match) => new Promise((resolve) => {
      const check = () => {
        const i = seen.findIndex(match);
        if (i < 0) return;
        waiting.splice(waiting.indexOf(check), 1);
        resolve(seen.splice(0, i + 1).at(-1));
      };
      waiting.push(check);
      check();
    }),
  };
  c.send(hello);
  return c;
}
const type = (t) => (m) => m.t === t;

test('TV que recarrega recupera sala e fila; chave errada cria outra sala', async () => {
  const tv = await connect({ t: 'tv' });
  const { code, key } = await tv.next(type('room'));
  const phone = await connect({ t: 'join', code: code.toLowerCase(), name: 'Ana' });
  await phone.next(type('joined'));
  phone.send({ t: 'add', videoId: 'dQw4w9WgXcQ', title: 'Garçom' });
  await tv.next((m) => m.t === 'state' && m.state.current);
  tv.ws.close();
  const tv2 = await connect({ t: 'tv', code, key });
  assert.equal((await tv2.next(type('room'))).code, code);
  assert.equal((await tv2.next(type('state'))).state.current.title, 'Garçom');
  const other = await connect({ t: 'tv', code, key: 'errada' });
  assert.notEqual((await other.next(type('room'))).code, code);
});

test('mensagens malformadas não derrubam o servidor', async () => {
  const tv = await connect({ t: 'tv' });
  const { code } = await tv.next(type('room'));
  const phone = await connect({ t: 'join', code, name: 'Ana' });
  await phone.next(type('joined'));
  for (const m of ['{', 'null', '3', '[]', { t: 'constructor' }, { t: 'batch' }, { t: 'add' }]) phone.send(m);
  assert.match((await phone.next(type('error'))).message, /válido/);
  assert.equal((await fetch(base + '/healthz')).status, 200);
});

test('sala inexistente, páginas, QR e tentativa de sair da pasta pública', async () => {
  const phone = await connect({ t: 'join', code: 'ZZZZ', name: 'Ana' });
  await phone.next(type('gone'));
  for (const p of ['/', '/entrar', '/s/ABCD', '/qr/ABCD.svg', '/qr/ABCD.png']) assert.equal((await fetch(base + p)).status, 200, p);
  for (const p of ['/..%2fpackage.json', '/..%2fsrc%2fmain.js', '/%00.js', '/nada.js']) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
  for (const [p, mime] of [['/art/mico-anuncia.webp', 'image/webp'], ['/art/mico-anuncia.png', 'image/png'], ['/art/cena-chamada.jpg', 'image/jpeg']]) {
    assert.equal((await fetch(base + p)).headers.get('content-type'), mime);
  }
  assert.equal((await fetch(base + '/%E0%A4%A')).status, 400);
  assert.equal((await fetch(base + '/api/search?q=x&code=ZZZZ')).status, 404);
});

test('reações válidas chegam à TV; texto livre e excesso não', async () => {
  const tv = await connect({ t: 'tv' });
  const { code } = await tv.next(type('room'));
  const phone = await connect({ t: 'join', code, name: 'Bia', avatar: 5 });
  assert.equal((await phone.next(type('joined'))).search, false);
  const [bia] = (await tv.next((m) => m.t === 'state' && m.state.members.length)).state.members;
  assert.deepEqual([bia.name, bia.avatar], ['Bia', 5]);
  const got = [];
  tv.ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'react') got.push(m.emoji); });
  for (const emoji of ['<b>oi</b>', '🔥', '👏']) phone.send({ t: 'react', emoji });
  await new Promise((r) => setTimeout(r, 250));
  phone.send({ t: 'react', emoji: '😍' });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(got, ['🔥', '😍']);
});

test('a TV recebe a avaliação e o combo no lote que fecha a frase', async () => {
  const tv = await connect({ t: 'tv' });
  const { code } = await tv.next(type('room'));
  const phone = await connect({ t: 'join', code, name: 'Ana' });
  await phone.next(type('joined'));
  phone.send({ t: 'add', videoId: 'dQw4w9WgXcQ', title: 'Garçom' });
  const { state } = await tv.next((m) => m.t === 'state' && m.state.current);
  phone.send({ t: 'ready' });
  tv.send({ t: 'started', itemId: state.current.id });
  await phone.next((m) => m.t === 'state' && m.state.started);
  const batch = (b) => phone.send({ t: 'batch', batch: { frames: 10, tuned: 0, steady: 0, cx: 0, cy: 0, notes: {}, ...b } });
  for (let i = 0; i < 2; i++) batch({ voiced: 10, tuned: 10, cx: 10, lead: 0, tail: 0 });
  assert.deepEqual([(await tv.next(type('live'))).phrase, (await tv.next(type('live'))).combo], [null, 0]);
  const began = Date.now();
  batch({ frames: 12, voiced: 0, lead: 12, tail: 12 });
  const live = await tv.next(type('live'));
  assert.deepEqual([live.phrase, live.combo], ['perfect', 1]);
  assert.ok(Date.now() - began < 400, 'com os 600 ms de silêncio, chega em até 1 s');
});

test('só a TV muda o modo, e a troca de time vem do celular', async () => {
  const tv = await connect({ t: 'tv' });
  const { code } = await tv.next(type('room'));
  const phones = [];
  for (const name of ['Ana', 'Bia', 'Caio']) {
    const phone = await connect({ t: 'join', code, name });
    await phone.next(type('joined'));
    phones.push(phone);
  }
  phones[0].send({ t: 'mode', mode: 'duel' });
  tv.send({ t: 'mode', mode: 'teams' });
  assert.deepEqual((await tv.next((m) => m.t === 'state' && m.state.mode !== 'free')).state.members.map((m) => m.team), [0, 1, 0]);
  phones[2].send({ t: 'team' });
  assert.ok(await tv.next((m) => m.t === 'state' && m.state.members[2].team === 1));
  phones[0].send({ t: 'team' });
  assert.match((await phones[0].next(type('error'))).message, /vazio/);
});
