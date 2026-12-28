import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeScore } from '../public/scoring.js';
import { melody, sing } from './voices.js';

const SEC = 60;
const score = (voice) => computeScore(sing(SEC, voice), SEC);

for (const vib of [0, 30, 50, 80]) {
  test(`melodia afinada com vibrato de ${vib} cents tira 90 ou mais`, () => {
    const s = score(melody({ vib }));
    assert.ok(s >= 90, String(s));
  });
}

test('melodia rápida não é punida', () => {
  const s = score(melody({ dur: 0.3 }));
  assert.ok(s >= 90, String(s));
});

test('amadores que escorregam no ataque não caem com quem chuta', () => {
  for (const [error, min] of [[0.15, 70], [0.2, 40]]) {
    for (const seed of [1, 2]) {
      const s = score(melody({ error, vib: 20, scoop: 1.2, seed }));
      assert.ok(s >= min, `erro ${error}, semente ${seed}: ${s}`);
    }
  }
});

test('notas vizinhas emendadas continuam afinadas', () => {
  for (const vib of [0, 50]) {
    const batch = sing(30, melody({ dur: 0.5, gap: 0, vib }));
    const focus = Math.hypot(batch.cx, batch.cy) / batch.tuned;
    assert.ok(focus >= 0.88, `vibrato ${vib}: ${focus}`); // Perfeito, na avaliação da frase
    assert.ok(computeScore(batch, 30) >= 90);
  }
});
