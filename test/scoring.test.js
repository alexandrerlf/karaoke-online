import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeScore, detectPitch, scoreParts, VoiceMeter } from '../public/scoring.js';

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
  const batch = { frames: 1000, voiced: 175, steady: 63, cx: 35, cy: 0 };
  const parts = scoreParts(batch, 50);
  assert.deepEqual(parts, { tune: 40, steadiness: 60, participation: 50 });
  assert.equal(computeScore(batch, 50), Math.round(0.5 * (20 + 0.5 * 40 + 0.3 * 60)));
  assert.deepEqual(scoreParts(sing(5, () => 0), 5), { tune: 0, steadiness: 0, participation: 0 });
});
