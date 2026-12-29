import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CALL_MS, FINAL_MS, RESULT_MS, Room } from '../src/room.js';

const VID = 'dQw4w9WgXcQ';
const good = { frames: 20, voiced: 15, tuned: 14, steady: 14, cx: 13, cy: 0, lead: 0, tail: 5, notes: { 60: 3, 62: 3, 64: 3, 65: 3, 67: 2 } };
const weak = { ...good, cx: 5 };

/** Sala com relógio próprio: sala.sing('Ana', good) leva a música até a nota. */
function party(mode, names, songs = names) {
  const room = new Room('ABCD');
  const who = Object.fromEntries(names.map((n) => [n, room.join(n)]));
  const s = {
    room, who, now: 0,
    add: (name, title = name) => room.add(who[name].id, VID, title, s.now),
    pass: (ms) => { s.now += ms; return room.tick(s.now); },
    begin(name) {
      assert.equal(room.phase, 'calling');
      assert.equal(room.current.singer, name);
      room.ready(who[name].id);
      room.tvStarted(room.current.id, s.now);
    },
    voice(name, batch, seconds) {
      for (let i = 0; i < seconds; i++) assert.ok(room.addBatch(who[name].id, batch, s.now += 1000));
    },
    sing(name, batch = good) {
      s.begin(name);
      s.voice(name, batch, 10);
      room.tvEnded(room.current.id, s.now);
      assert.equal(room.phase, 'result');
      const { score } = room;
      s.pass(RESULT_MS);
      return score;
    },
    match: () => room.publicState(s.now).match,
    queue: () => room.publicState(s.now).queue.map((i) => i.title),
  };
  room.setMode(mode, 0);
  for (const name of songs) s.add(name);
  return s;
}

test('duelo: espera a segunda pessoa, uma música cada, placar final e próxima dupla', () => {
  const s = party('duel', ['Ana', 'Bia', 'Caio', 'Duda'], []);
  s.add('Ana', 'a1');
  s.add('Ana', 'a2');
  assert.equal(s.room.phase, 'idle', 'ninguém duela contra si');
  assert.match(s.room.publicState(0).waiting, /Ana já escolheu/);
  assert.equal(s.room.publicState(0).planned, 0);
  s.add('Bia', 'b1');
  s.add('Caio', 'c1');
  assert.deepEqual(s.queue(), ['b1', 'a2', 'c1'], 'a fila mostra a ordem em que vai tocar');
  const a = s.sing('Ana');
  const b = s.sing('Bia', weak);
  assert.ok(a > b);
  assert.equal(s.room.phase, 'final');
  assert.equal(s.match().winner, 0);
  assert.equal(s.match().headline, 'Ana venceu o duelo!');
  assert.deepEqual(s.match().sides.map((x) => [x.name, x.scores]), [['Ana', [a]], ['Bia', [b]]]);
  assert.equal(s.room.ranking.length, 2, 'as notas também valem no ranking da noite');
  s.pass(FINAL_MS);
  assert.deepEqual(s.match().sides.map((x) => x.name), ['Ana', 'Caio']);
});

test('duelo: ausência e desistência dão W.O., e a outra pessoa ainda canta', () => {
  const s = party('duel', ['Ana', 'Bia']);
  s.pass(CALL_MS);
  assert.match(s.room.notice, /Ana não apareceu/);
  s.sing('Bia', { ...weak, cx: 0, notes: { 60: 1 } });
  assert.equal(s.match().winner, 1);
  assert.deepEqual(s.match().sides[0].scores, [null]);

  const t = party('duel', ['Ana', 'Bia']);
  t.sing('Ana');
  t.begin('Bia');
  t.now += 20_000;
  t.room.skip(t.who.Bia.id, t.now);
  assert.equal(t.room.phase, 'final', 'desistir encerra o duelo');
  assert.equal(t.match().winner, 0);
});

test('duelo: ninguém canta, não há vencedor e a noite segue', () => {
  const s = party('duel', ['Ana', 'Bia']);
  s.pass(CALL_MS);
  s.pass(CALL_MS);
  assert.equal(s.room.phase, 'final');
  assert.equal(s.match().winner, null);
  assert.equal(s.match().headline, 'Ninguém subiu ao palco');
  s.pass(FINAL_MS);
  assert.equal(s.room.phase, 'idle');
  assert.equal(s.match(), null);
});

test('duelo: empate continua empate', () => {
  const s = party('duel', ['Ana', 'Bia']);
  assert.equal(s.sing('Ana'), s.sing('Bia'));
  assert.equal(s.match().done, true);
  assert.equal(s.match().headline, 'Empate!');
  assert.equal(s.match().winner, null);
});

test('duelo: vídeo com defeito não derrota ninguém; há um prazo para escolher outro', () => {
  const s = party('duel', ['Ana', 'Bia', 'Caio']);
  s.room.ready(s.who.Ana.id);
  s.room.tvFailed(s.room.current.id, s.now);
  assert.equal(s.room.phase, 'idle');
  assert.match(s.room.publicState(0).waiting, /Ana, escolha outra/);
  s.pass(60_000);
  s.add('Caio', 'c2');
  assert.equal(s.room.phase, 'idle', 'só a Ana resolve');
  s.add('Ana', 'a2');
  assert.equal(s.room.current.title, 'a2');
  assert.equal(s.room.notice, '');
  s.room.ready(s.who.Ana.id);
  s.room.tvSkip(s.room.current.id, s.now); // travou e alguém pulou pela TV
  assert.equal(s.room.phase, 'idle');
  s.pass(60_000);
  s.add('Caio', 'c3');
  assert.equal(s.pass(30_000), true, 'músicas de outras pessoas não esticam o prazo');
  assert.deepEqual(s.match().sides[0].scores, [null]);
  assert.equal(s.room.current.singer, 'Bia');
});

test('duelo: quem cai volta com o token e continua no mesmo duelo', () => {
  const s = party('duel', ['Ana', 'Bia']);
  s.begin('Ana');
  s.voice('Ana', good, 5);
  s.now += 15_000;
  assert.equal(s.room.join('Ana', s.who.Ana.token).id, s.who.Ana.id);
  s.voice('Ana', good, 5);
  s.room.tvEnded(s.room.current.id, s.now);
  assert.ok(s.match().sides[0].scores[0] > 0);
  s.pass(RESULT_MS);
  s.room.join('Bia', s.who.Bia.token);
  s.sing('Bia');
  assert.equal(s.room.phase, 'final');
});

test('times: três músicas para cada lado, maior média vence', () => {
  const s = party('teams', ['Ana', 'Bia', 'Caio'], []); // Dó: Ana e Caio; Ré: Bia
  for (const name of ['Ana', 'Ana', 'Caio', 'Bia', 'Bia', 'Bia', 'Bia']) s.add(name);
  const singers = [];
  while (s.room.phase !== 'final') {
    const { singer } = s.room.current;
    singers.push(singer);
    s.sing(singer, singer === 'Bia' ? weak : good);
  }
  assert.deepEqual(singers, ['Ana', 'Bia', 'Ana', 'Bia', 'Caio', 'Bia'], 'os times se alternam');
  assert.deepEqual(s.match().sides.map((x) => x.scores.length), [3, 3]);
  assert.equal(s.match().winner, 0);
  assert.equal(s.room.queue.length, 1);
});

test('times: quem falta não gasta a vez do time; quem desiste no meio marca zero', () => {
  const s = party('teams', ['Ana', 'Bia', 'Caio'], ['Ana', 'Caio', 'Bia']);
  s.pass(CALL_MS);
  assert.deepEqual(s.match().sides[0].scores, []);
  s.begin('Caio');
  s.now += 30_000;
  s.room.skip(s.who.Caio.id, s.now);
  assert.deepEqual(s.match().sides[0].scores, [0]);
  assert.equal(s.room.current.singer, 'Bia');
});

test('times: sem música de um lado, o outro adianta até o limite e a sala espera', () => {
  const s = party('teams', ['Ana', 'Bia'], ['Ana', 'Ana', 'Ana', 'Ana']);
  for (let i = 0; i < 3; i++) s.sing('Ana');
  assert.equal(s.room.phase, 'idle');
  assert.equal(s.room.publicState(s.now).waiting, 'Falta música do Time Ré.');
  assert.equal(s.pass(60 * 60_000), false, 'espera sem prazo');
  s.add('Bia');
  assert.equal(s.room.current.singer, 'Bia');
});

test('times: empate, vídeo com defeito e música pulada pela TV depois de um minuto', () => {
  const s = party('teams', ['Ana', 'Bia'], []);
  for (let i = 0; i < 4; i++) { s.add('Ana'); s.add('Bia'); }
  s.room.ready(s.who.Ana.id);
  s.room.tvFailed(s.room.current.id, s.now);
  assert.deepEqual(s.match().sides.map((x) => x.scores), [[], []]);
  s.begin(s.room.current.singer);
  s.voice(s.room.current.singer, good, 60);
  s.room.tvSkip(s.room.current.id, s.now);
  assert.equal(s.room.phase, 'result', 'um minuto de música vale nota');

  const t = party('teams', ['Ana', 'Bia'], ['Ana', 'Bia', 'Ana', 'Bia']);
  t.add('Ana');
  t.add('Bia');
  while (t.room.phase !== 'final') t.sing(t.room.current.singer);
  assert.equal(t.match().winner, null);
  assert.equal(t.match().sides[0].average, t.match().sides[1].average);
});

test('times: equilíbrio, troca e reconexão', () => {
  const s = party('teams', ['Ana', 'Bia', 'Caio'], []);
  const teams = () => s.room.publicState(0).members.map((m) => m.team);
  assert.deepEqual(teams(), [0, 1, 0]);
  s.room.switchTeam(s.who.Caio.id, 0);
  assert.deepEqual(teams(), [0, 1, 1]);
  assert.throws(() => s.room.switchTeam(s.who.Ana.id, 0), /vazio/);
  s.room.join('Caio', s.who.Caio.token);
  assert.deepEqual(teams(), [0, 1, 1], 'quem volta continua no time');
  s.add('Bia');
  assert.throws(() => s.room.switchTeam(s.who.Caio.id, 0), /partida acabar/);

  const solo = party('teams', ['Ana']);
  assert.equal(solo.room.phase, 'idle');
  assert.match(solo.room.publicState(0).waiting, /dois times/);
});

test('trocar o modo não apaga a fila nem interrompe quem está no palco', () => {
  const s = party('free', ['Ana', 'Bia', 'Caio', 'Duda']);
  s.begin('Ana');
  s.room.setMode('duel', s.now);
  assert.equal(s.room.phase, 'playing');
  assert.deepEqual(s.queue(), ['Bia', 'Caio', 'Duda']);
  s.voice('Ana', good, 5);
  s.room.tvEnded(s.room.current.id, s.now);
  assert.equal(s.match(), null, 'a música que já tocava fica fora do duelo');
  s.pass(RESULT_MS);
  assert.deepEqual(s.match().sides.map((x) => x.name), ['Bia', 'Caio']);
  s.room.setMode('inventado', s.now);
  assert.equal(s.room.mode, 'duel');
  s.room.setMode('free', s.now);
  assert.equal(s.match(), null);
  assert.equal(s.room.current.singer, 'Bia');
  assert.deepEqual(s.queue(), ['Caio', 'Duda']);

  const t = party('duel', ['Ana', 'Bia'], ['Ana']);
  t.room.setMode('free', 0);
  assert.equal(t.room.current.singer, 'Ana', 'quem esperava par canta já');
});

test('modo livre: pular pela TV continua sem dar nota', () => {
  const s = party('free', ['Ana', 'Bia']);
  s.begin('Ana');
  s.voice('Ana', good, 61);
  s.room.tvSkip(s.room.current.id, s.now);
  assert.equal(s.room.ranking.length, 0);
  assert.equal(s.room.current.singer, 'Bia');
});
