import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeScore, detectPitch, emptyBatch, scoreParts, VoiceMeter } from '../public/scoring.js';
import * as voices from './voices.js';

const SR = 48000;
const N = 2048;
const HOP = SR / 20;

/** Sintetiza voz com harmônicos seguindo hzAt(t) e devolve os contadores. */
function sing(seconds, hzAt, amp = 0.2) {
  const audio = new Float32Array(seconds * SR);
  let phase = 0;
  for (let i = 0; i < audio.length; i++) {
    const hz = hzAt(i / SR);
    phase += (2 * Math.PI * hz) / SR;
    if (hz) audio[i] = amp * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase));
  }
  const meter = new VoiceMeter();
  for (let i = 0; i + N <= audio.length; i += HOP) meter.push(audio.subarray(i, i + N), SR);
  return meter.take();
}
const midi = (n) => 440 * 2 ** ((n - 69) / 12);
const MELODY = [60, 62, 64, 65, 67, 65, 64, 62];
const melody = (offset = 0) => (t) => (t % 0.6 > 0.5 ? 0 : midi(MELODY[Math.floor(t / 0.6) % 8] + offset));

test('detecta notas graves e agudas em 44,1 e 48 kHz', () => {
  for (const sr of [44100, 48000]) for (const hz of [98, 220, 440, 880]) {
    const buf = Float32Array.from({ length: N }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / sr));
    assert.ok(Math.abs(1200 * Math.log2(detectPitch(buf, sr) / hz)) < 10, `${hz} @ ${sr}`);
  }
});

test('silêncio e ruído não dão nota', () => {
  assert.equal(computeScore(sing(10, () => 0), 10), 0);
  const meter = new VoiceMeter();
  for (let i = 0; i < 200; i++) meter.push(Float32Array.from({ length: N }, () => Math.random() * 0.2 - 0.1), SR);
  assert.ok(computeScore(meter.take(), 10) < 10);
});

test('melodia afinada vale muito, mesmo com o vídeo fora de 440 Hz', () => {
  assert.ok(computeScore(sing(20, melody()), 20) >= 90);
  assert.ok(computeScore(sing(20, melody(0.45)), 20) >= 90);
});

test('voz deslizando sem nota vale bem menos', () => {
  const slide = sing(20, (t) => midi(60 + 6 * Math.sin(2 * Math.PI * 0.7 * t)));
  assert.ok(computeScore(slide, 20) < 50, String(computeScore(slide, 20)));
});

test('cantar só alguns segundos não garante nota alta', () => {
  assert.ok(computeScore(sing(5, melody()), 180) < 25);
});

test('som constante de fundo deixa de contar como voz', () => {
  const meter = new VoiceMeter();
  const buf = Float32Array.from({ length: N }, (_, i) => 0.03 * Math.sin((2 * Math.PI * 220 * i) / SR));
  for (let i = 0; i < 40; i++) meter.push(buf, SR);
  assert.equal(meter.push(buf, SR).voiced, false);
  assert.equal(meter.push(buf.map((x) => x * 6), SR).voiced, true);
});

test('o detalhe explica a nota', () => {
  // concentração 0,35 -> afinação 0,4; 63 de 175 quadros -> constância 0,8; 3 semitons -> variedade 0,5
  const batch = { frames: 1000, voiced: 175, tuned: 100, steady: 63, cx: 35, cy: 0, notes: { 60: 30, 62: 20, 64: 8, 65: 5 } };
  assert.deepEqual(scoreParts(batch, 50), { tune: 40, steadiness: 80, variety: 50, participation: 50 });
  assert.equal(computeScore(batch, 50), Math.round(50 * (0.1 + 0.9 * 0.4 * (0.65 + 0.35 * 0.8)) * 0.7));
  assert.deepEqual(scoreParts(emptyBatch(), 5), { tune: 0, steadiness: 0, variety: 0, participation: 0 });
});

const focus = (b) => Math.hypot(b.cx, b.cy) / b.tuned;

test('vibrato e escorregada no ataque não borram a afinação', () => {
  assert.ok(focus(voices.sing(10, voices.melody({ vib: 50 }))) >= 0.7);
  assert.ok(focus(voices.sing(10, voices.melody({ scoop: 1.2 }))) >= 0.9);
});

test('cada nota sustentada entra no seu semitom', () => {
  const b = voices.sing(10, voices.melody());
  assert.deepEqual(Object.keys(b.notes).filter((k) => b.notes[k] >= 6), ['60', '62', '64', '65', '67']);
  assert.equal(Object.values(b.notes).reduce((x, y) => x + y), b.steady);
});

test('dividir em lotes não perde nem duplica quadros', () => {
  const voice = voices.melody({ vib: 30 });
  const whole = voices.sing(10, voice);
  const meter = new VoiceMeter();
  const sum = emptyBatch();
  let n = 0;
  const collect = () => {
    const { notes, ...rest } = meter.take();
    for (const [k, v] of Object.entries(rest)) sum[k] += v;
    for (const [k, v] of Object.entries(notes)) sum.notes[k] = (sum.notes[k] ?? 0) + v;
  };
  for (const frame of voices.frames(10, voice)) {
    meter.push(frame, voices.SR);
    if (++n % 10 === 0) collect();
  }
  collect();
  for (const k of ['frames', 'voiced', 'tuned', 'steady']) assert.equal(sum[k], whole[k], k);
  assert.ok(Math.abs(sum.cx - whole.cx) < 1e-6);
  assert.deepEqual(sum.notes, whole.notes);
});

test('o lote conta o silêncio do começo e do fim', () => {
  const meter = new VoiceMeter();
  const voice = Float32Array.from({ length: N }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / SR));
  const none = new Float32Array(N);
  const count = (...bufs) => {
    for (const buf of bufs) meter.push(buf, SR);
    const { frames, voiced, lead, tail } = meter.take();
    return { frames, voiced, lead, tail };
  };
  assert.deepEqual(count(none, none, voice, none, voice, none), { frames: 6, voiced: 2, lead: 2, tail: 1 });
  assert.deepEqual(count(none, none), { frames: 2, voiced: 0, lead: 2, tail: 2 });
});
