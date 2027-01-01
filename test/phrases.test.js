import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhraseTracker } from '../src/phrases.js';

// Lotes de 10 quadros (0,5 s). focus é a concentração da afinação, de 0 a 1.
const voice = (focus) => ({ frames: 10, voiced: 10, lead: 0, tail: 0, tuned: 10, steady: 0, cx: 10 * focus, cy: 0 });
const quiet = (frames = 10) => ({ frames, voiced: 0, lead: frames, tail: frames, tuned: 0, steady: 0, cx: 0, cy: 0 });
/** Canta seconds e faz 1 s de pausa; devolve as avaliações que saíram. */
function phrase(t, focus, seconds = 3) {
  const out = [];
  for (let i = 0; i < seconds * 2; i++) out.push(t.add(voice(focus), 500));
  out.push(t.add(quiet(), 500), t.add(quiet(), 500));
  return out.filter(Boolean);
}

test('cada frase é avaliada pela afinação', () => {
  const t = new PhraseTracker();
  assert.deepEqual([0.95, 0.52, 0.4, 0.2].flatMap((f) => phrase(t, f)), ['perfect', 'great', 'good', 'almost']);
});

test('Perfeito e Muito bom somam, Bom mantém, Quase zera, o maior combo fica', () => {
  const t = new PhraseTracker();
  const combos = [0.95, 0.52, 0.4, 0.95, 0.2, 0.95].map((f) => { phrase(t, f); return t.combo; });
  assert.deepEqual(combos, [1, 2, 2, 3, 0, 1]);
  assert.equal(t.best, 3);
});

test('frase com menos de 1 s de voz não conta nem quebra o combo', () => {
  const t = new PhraseTracker();
  phrase(t, 0.95);
  assert.deepEqual(phrase(t, 0.1, 0.5), []);
  assert.equal(t.combo, 1);
});

test('pausa longa não quebra o combo; respiro curto não divide a frase', () => {
  const t = new PhraseTracker();
  phrase(t, 0.95);
  for (let i = 0; i < 60; i++) assert.equal(t.add(quiet(), 500), null);
  assert.equal(t.combo, 1);
  t.add(voice(0.95), 500);
  t.add(quiet(), 500); // 500 ms: ainda é a mesma frase
  t.add(voice(0.95), 500);
  assert.equal(t.add(quiet(), 500), null);
  assert.equal(t.add(quiet(2), 100), 'perfect', 'fecha ao completar 600 ms');
  assert.equal(t.combo, 2);
});

test('canto sem pausa vira frases de 6 s', () => {
  const t = new PhraseTracker();
  const ratings = Array.from({ length: 24 }, () => t.add(voice(0.95), 500));
  assert.deepEqual(ratings.flatMap((r, i) => (r ? [i] : [])), [11, 23]);
});

test('silêncio somado entre dois lotes separa as frases', () => {
  const t = new PhraseTracker();
  t.add(voice(0.95), 500);
  t.add(voice(0.95), 500);
  t.add({ ...voice(0.95), voiced: 4, tuned: 4, cx: 3.8, tail: 6 }, 500);
  const next = { frames: 10, voiced: 4, lead: 6, tail: 0, tuned: 4, steady: 0, cx: -4, cy: 0 };
  assert.equal(t.add(next, 500), 'perfect', 'a voz nova não entra na frase antiga');
});

test('nota que termina no lote seguinte conta na frase certa', () => {
  const t = new PhraseTracker();
  t.add(voice(0.95), 500);
  t.add({ ...voice(0), tuned: 0, cx: 0 }, 500);
  t.add({ ...quiet(), tuned: 3, cx: -3, cy: 0 }, 500);
  assert.equal(t.add(quiet(), 500), 'great', 'sem os 3 pendentes seria Perfeito');
});

test('queda de conexão encerra a frase e mantém o combo', () => {
  const t = new PhraseTracker();
  phrase(t, 0.95);
  for (let i = 0; i < 4; i++) t.add(voice(0.95), 500);
  assert.equal(t.add(voice(0.1), 5000), 'perfect', 'a frase de antes da queda é avaliada');
  assert.equal(t.combo, 2);
});

test('a última frase conta mesmo sem silêncio no fim', () => {
  const t = new PhraseTracker();
  for (let i = 0; i < 4; i++) t.add(voice(0.95), 500);
  t.finish();
  assert.equal(t.best, 1);
  t.finish();
  assert.equal(t.best, 1);
});

test('notas firmes valem Bom mesmo fora do centro', () => {
  const t = new PhraseTracker();
  for (let i = 0; i < 6; i++) t.add({ ...voice(0.15), steady: 8 }, 500);
  assert.equal(t.add(quiet(12), 600), 'good');
});
