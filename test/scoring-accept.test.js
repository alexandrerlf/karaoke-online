import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeScore } from '../public/scoring.js';
import { human, melody, perform, sing } from './voices.js';

const SEC = 60;
const score = (voice) => computeScore(perform(SEC, voice), SEC);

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
  for (const [error, min] of [[0.15, 90], [0.2, 65]]) {
    for (const seed of [1, 2]) {
      const s = score(melody({ error, vib: 20, scoop: 1.2, seed }));
      assert.ok(s >= min, `erro ${error}, semente ${seed}: ${s}`);
    }
  }
});

test('mudar de tom aos poucos, sem banda de apoio, não derruba a nota', () => {
  const tune = melody({ error: 0.1, vib: 20 });
  const shifted = (shift) => (t) => (tune(t) === null ? null : tune(t) + shift(t));
  for (const shift of [(t) => -t / SEC, (t) => 0.4 * Math.sin((2 * Math.PI * t) / 25)]) {
    const s = score(shifted(shift));
    assert.ok(s >= 85, String(s));
  }
});

test('a nota não desce no solo nem com introdução longa', () => {
  const tune = melody();
  const solo = (t) => (t > 15 && t < 40 ? tune(t) : null); // 15 s de introdução e 20 s de solo
  assert.equal(score(solo), computeScore(perform(40, solo), 40));
  assert.ok(score(solo) >= 90, String(score(solo)));
});

test('gente comum passa de 50, e errar menos vale mais', () => {
  for (const seed of [1, 2, 3]) {
    const [good, fair] = [0.1, 0.3].map((error) => score(human(seed, error)));
    assert.ok(fair >= 50, `semente ${seed}: ${fair}`);
    assert.ok(good >= fair + 15, `semente ${seed}: ${good} e ${fair}`);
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
