import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CALL_MS, RESULT_MS, Room } from '../src/room.js';

const VID = 'dQw4w9WgXcQ';
const good = { frames: 20, voiced: 15, tuned: 14, steady: 14, cx: 13, cy: 0, lead: 0, tail: 5, notes: { 60: 3, 62: 3, 64: 3, 65: 3, 67: 2 } };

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
  assert.deepEqual(room.ranking[0].parts, room.parts, 'o detalhe fica guardado para abrir no ranking');
  assert.equal(room.ranking[0].bestCombo, room.publicState(0).bestCombo);
  assert.deepEqual(Object.keys(room.publicState(0).parts), ['tune', 'steadiness', 'variety', 'participation']);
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
    { ...good, voiced: 21 }, { ...good, steady: '9' }, { ...good, cy: NaN },
    { ...good, tuned: 19 }, { ...good, tuned: -1 }, { ...good, voiced: 14.5 }, { ...good, steady: 17 }, { ...good, cx: 15 },
    { ...good, lead: undefined }, { ...good, lead: 1 }, { ...good, tail: -1 }, { ...good, tail: 1.5 },
    { frames: 5, voiced: 0, tuned: 0, steady: 0, cx: 0, cy: 0, lead: 5, tail: 0, notes: {} },
    { ...good, notes: undefined }, { ...good, notes: null }, { ...good, notes: [14] }, { ...good, notes: 'abc' },
    { ...good, notes: { 36: 1 } }, { ...good, notes: { 85: 1 } }, { ...good, notes: { '060': 1 } }, { ...good, notes: { 60.5: 1 } },
    { ...good, notes: JSON.parse('{"__proto__": 1}') }, { ...good, notes: { 60: -1 } }, { ...good, notes: { 60: 1.5 } },
    { ...good, notes: { 60: 15 } }, { ...good, notes: { 60: '3' } },
    { ...good, notes: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [40 + i, 0])) }]) {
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

test('nota que atravessa lotes e reconexão mantêm os semitons acumulados', () => {
  const { room, ana } = setup();
  room.ready(ana.id);
  room.tvStarted(room.current.id, 0);
  // O fim de uma nota pode trazer até 3 quadros pendentes e 1 estável do lote anterior.
  assert.ok(room.addBatch(ana.id, { frames: 10, voiced: 1, tuned: 4, steady: 2, cx: 4, cy: 0, lead: 0, tail: 9, notes: { 60: 2 } }, 1000));
  const one = (note) => ({ frames: 10, voiced: 8, tuned: 8, steady: 8, cx: 8, cy: 0, lead: 0, tail: 2, notes: { [note]: 8 } });
  assert.ok(room.addBatch(ana.id, one(60), 2000));
  const before = room.score;
  const again = room.join('Ana', ana.token);
  assert.ok(room.addBatch(again.id, one(62), 3000));
  assert.ok(room.score > before, `${before} -> ${room.score}`);
  room.tvEnded(room.current.id, 3000);
  assert.equal(room.publicState(3000).parts.variety, 25);
});

test('o combo sobrevive à reconexão, aparece no resultado e recomeça na próxima música', () => {
  const { room, ana, bia } = setup();
  room.ready(ana.id);
  room.tvStarted(room.current.id, 0);
  const voice = { frames: 10, voiced: 10, tuned: 10, steady: 10, cx: 10, cy: 0, lead: 0, tail: 0, notes: { 60: 10 } };
  const quiet = { frames: 10, voiced: 0, tuned: 0, steady: 0, cx: 0, cy: 0, lead: 10, tail: 10, notes: {} };
  let now = 0;
  const send = (batch) => assert.ok(room.addBatch(ana.id, batch, now += 500));
  const phrase = () => [voice, voice, voice, quiet, quiet].forEach(send);
  phrase();
  assert.equal(room.phrase, 'perfect');
  assert.equal(room.publicState(now).combo, 1);
  now += 20_000;
  room.join('Ana', ana.token);
  phrase();
  [voice, voice, voice].forEach(send);
  assert.equal(room.phrase, null, 'só o lote que fecha a frase traz a avaliação');
  room.tvEnded(room.current.id, now);
  assert.equal(room.publicState(now).bestCombo, 3, 'a frase aberta no fim da música conta');
  room.tick(now + RESULT_MS);
  room.ready(bia.id);
  assert.deepEqual([room.publicState(now).combo, room.publicState(now).bestCombo], [0, 0]);
});

test('avatar escolhido acompanha a pessoa na sala, na fila e no ranking', () => {
  const room = new Room('ABCD');
  const ana = room.join('Ana', undefined, 7);
  room.join('Bia', undefined, 99);
  room.join('Caio', undefined, '3');
  assert.deepEqual(room.publicState(0).members.map(({ name, avatar }) => ({ name, avatar })), [{ name: 'Ana', avatar: 7 }, { name: 'Bia', avatar: 1 }, { name: 'Caio', avatar: 2 }]);
  room.add(ana.id, VID, 'Evidências', 0);
  assert.equal(room.current.avatar, 7);
  room.ready(ana.id);
  room.tvStarted(room.current.id, 1000);
  play(room, ana, 1000, 5);
  room.tvEnded(room.current.id, 7000);
  assert.equal(room.ranking[0].avatar, 7);
  assert.equal(room.join('Ana', ana.token).avatar, 7, 'quem volta mantém');
  assert.equal(room.join('Ana', ana.token, 4).avatar, 4, 'e pode trocar');
});
