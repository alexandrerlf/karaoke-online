import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeScore, scoreParts } from '../public/scoring.js';
import { hum, melody, perform, randomNotes, speech } from './voices.js';

const SEC = 60;
const score = (voice) => computeScore(perform(SEC, voice), SEC);

test('zumbido numa nota só fica em 45 ou menos, com ou sem vibrato', () => {
  for (const vib of [0, 50]) {
    const s = score(hum(vib));
    assert.ok(s <= 45, `vibrato ${vib}: ${s}`);
  }
});

// Sem a melodia do vídeo, notas firmes ao acaso se parecem com um amador: só não podem tirar nota boa.
test('notas aleatórias ficam em 65 ou menos', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = score(randomNotes(seed));
    assert.ok(s <= 65, `semente ${seed}: ${s}`);
  }
});

test('fala fica em 45 ou menos', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = score(speech(seed));
    assert.ok(s <= 45, `semente ${seed}: ${s}`);
  }
});

test('silêncio vale 0 em tudo', () => {
  const batch = perform(SEC, () => null);
  assert.equal(computeScore(batch, SEC), 0);
  assert.deepEqual(scoreParts(batch, SEC), { tune: 0, steadiness: 0, variety: 0, participation: 0 });
});

test('variedade não salva quem cantou só um trecho', () => {
  assert.ok(computeScore(perform(8, melody()), 180) < 30);
});
