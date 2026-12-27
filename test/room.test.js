import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CALL_MS, RESULT_MS, Room } from '../src/room.js';

const VID = 'dQw4w9WgXcQ';
const good = { frames: 20, voiced: 15, steady: 12, cx: 14, cy: 0 };

function setup() {
  const room = new Room('ABCD');
  const ana = room.join('Ana');
  const bia = room.join('Bia');
  room.add(ana.id, VID, 'Evidências', 0);
  room.add(bia.id, VID, 'Garçom', 0);
  return { room, ana, bia };
}
function play(room, singer, from, seconds) {
  for (let s = 1; s <= seconds; s++) assert.ok(room.addBatch(singer.id, good, from + s * 1000));
}

test('do pedido ao ranking e à próxima pessoa', () => {
  const { room, ana, bia } = setup();
  assert.equal(room.phase, 'calling');
  room.ready(bia.id);
  assert.equal(room.phase, 'calling', 'só quem foi chamado começa');
  room.ready(ana.id);
  room.tvStarted(room.current.id, 1000);
  play(room, ana, 1000, 30);
  room.tvEnded(room.current.id, 31_000);
  assert.equal(room.phase, 'result');
  assert.equal(room.ranking[0].singer, 'Ana');
  assert.ok(room.ranking[0].score > 80);
  assert.deepEqual(Object.keys(room.publicState(0).parts), ['tune', 'steadiness', 'participation']);
  room.tick(31_000 + RESULT_MS);
  assert.equal(room.current.singer, 'Bia');
  assert.equal(room.score, 0);
  assert.equal(room.publicState(0).parts, null);
});

test('celular que volta com o token continua pontuando', () => {
  const { room, ana } = setup();
  room.ready(ana.id);
  room.tvStarted(room.current.id, 0);
  play(room, ana, 0, 10);
  const again = room.join('Ana', ana.token);
  assert.equal(again.id, ana.id);
  const before = room.score;
  assert.ok(room.addBatch(again.id, good, 11_000));
  assert.ok(room.score >= before - 5);
});

test('quem não aparece perde a vez após o prazo', () => {
  const { room } = setup();
  assert.equal(room.tick(CALL_MS - 1), false);
  assert.equal(room.tick(CALL_MS), true);
  assert.equal(room.current.singer, 'Bia');
  assert.match(room.notice, /Ana/);
});

test('mensagens atrasadas da TV são ignoradas', () => {
  const { room, ana, bia } = setup();
  const old = room.current.id;
  room.tvSkip(old, 0);
  room.ready(bia.id);
  room.tvEnded(old, 0);
  room.tvFailed(old, 0);
  room.tvSkip(old, 0);
  assert.equal(room.phase, 'playing');
  assert.equal(room.current.singer, 'Bia');
  assert.equal(room.addBatch(ana.id, good, 1000), false);
});

test('contadores absurdos são recusados', () => {
  const { room, ana } = setup();
  room.ready(ana.id);
  assert.equal(room.addBatch(ana.id, good, 0), false, 'antes de o vídeo começar');
  room.tvStarted(room.current.id, 0);
  for (const bad of [null, {}, { ...good, frames: 1e9, voiced: 1e9 }, { ...good, cx: 500 },
    { ...good, voiced: 21 }, { ...good, steady: '9' }, { ...good, cy: NaN }]) {
    assert.equal(room.addBatch(ana.id, bad, 1000), false);
  }
  assert.equal(room.score, 0);
});

test('pular cedo não dá nota; depois de um minuto dá', () => {
  for (const [ms, phase] of [[59_000, 'calling'], [60_000, 'result']]) {
    const { room, ana, bia } = setup();
    room.ready(ana.id);
    room.tvStarted(room.current.id, 0);
    room.skip(bia.id, ms);
    assert.equal(room.phase, 'playing');
    room.skip(ana.id, ms);
    assert.equal(room.phase, phase);
  }
});

test('vídeo bloqueado avisa e a fila anda', () => {
  const { room, ana } = setup();
  room.ready(ana.id);
  room.tvFailed(room.current.id, 0);
  assert.match(room.notice, /Evidências/);
  assert.equal(room.current.singer, 'Bia');
});

test('limites de nome, vídeo e fila; só o dono remove', () => {
  const { room, ana, bia } = setup();
  assert.throws(() => room.join('  '), /nome/);
  assert.equal(room.join('x'.repeat(50)).name.length, 20);
  assert.throws(() => room.add(ana.id, 'ruim', '', 0), /válido/);
  for (let i = 0; i < 5; i++) room.add(ana.id, VID, 'x', 0);
  assert.throws(() => room.add(ana.id, VID, 'x', 0), /5 músicas/);
  const item = room.queue[0];
  room.remove(ana.id, item.id);
  assert.ok(room.queue.includes(item));
  room.remove(bia.id, item.id);
  assert.ok(!room.queue.includes(item));
});
