import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/tv-sound.js', import.meta.url), 'utf8');

/** Executa o arquivo com um áudio falso que só conta o que tocou. */
function load(saved = {}) {
  const log = { started: 0, cut: 0, saved };
  const param = () => new Proxy({}, { get: () => () => {}, set: () => true });
  const node = () => ({
    gain: param(), frequency: param(), Q: param(), threshold: param(), ratio: param(), playbackRate: param(),
    connect() {}, disconnect() { log.cut++; }, start() { log.started++; }, stop() {},
  });
  class AudioContext {
    currentTime = 0; sampleRate = 48000; state = 'running'; destination = {};
    resume() { return Promise.resolve(); }
    createBuffer(_, n) { return { getChannelData: () => new Float32Array(n) }; }
  }
  for (const k of ['Gain', 'Oscillator', 'BiquadFilter', 'BufferSource', 'DynamicsCompressor']) {
    AudioContext.prototype[`create${k}`] = node;
  }
  const window = { AudioContext };
  const localStorage = { getItem: (k) => log.saved[k] ?? null, setItem: (k, v) => { log.saved[k] = v; } };
  vm.runInNewContext(source, { window, localStorage, Float32Array, Math });
  return { sound: window.TvSound, log };
}

test('todos os efeitos tocam depois de abrir o palco, e nenhum antes', () => {
  const { sound, log } = load();
  sound.play('join');
  assert.equal(log.started, 0);
  sound.unlock();
  for (const [name, arg] of [['join'], ['call'], ['curtain'], ['drums'], ['applause', 95], ['applause', 10],
    ['👏'], ['🔥'], ['😍'], ['😂']]) {
    const before = log.started;
    sound.play(name, arg);
    assert.ok(log.started > before, name);
  }
});

test('durante a música nada toca, e o que tocava é cortado', () => {
  const { sound, log } = load();
  sound.unlock();
  sound.play('curtain');
  const { started, cut } = log;
  sound.setLive(true);
  assert.ok(log.cut > cut);
  for (const name of ['join', 'applause', '👏']) sound.play(name, 90);
  assert.equal(log.started, started);
  sound.setLive(false);
  sound.play('join');
  assert.ok(log.started > started);
});

test('o mudo vale na hora e fica salvo', () => {
  const { sound, log } = load();
  sound.unlock();
  assert.equal(sound.toggle(), true);
  sound.play('call');
  assert.equal(log.started, 0);
  const again = load(log.saved);
  assert.equal(again.sound.muted(), true);
  assert.equal(again.sound.toggle(), false);
});
