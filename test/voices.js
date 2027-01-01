// Vozes sintéticas compartilhadas pelos testes da nota. Tudo com semente fixa.
import { addToTotal, emptyBatch, VoiceMeter } from '../public/scoring.js';

export const SR = 48000;
export const N = 2048;
const HOP = SR / 20;
const MELODY = [60, 62, 64, 65, 67, 65, 64, 62];

export function seeded(seed) {
  let state = seed * 7919 + 13;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const gauss = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  return { random, gauss };
}

/** Transforma noteAt(t), em semitons MIDI ou null no silêncio, em quadros de áudio. */
export function* frames(seconds, noteAt, amp = 0.2) {
  const audio = new Float32Array(seconds * SR + N);
  let phase = 0;
  for (let i = 0; i < seconds * SR; i++) {
    const note = noteAt(i / SR);
    if (note === null) continue;
    phase += (2 * Math.PI * 440 * 2 ** ((note - 69) / 12)) / SR;
    audio[i] = amp * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase));
  }
  for (let i = 0; i < seconds * SR; i += HOP) yield audio.subarray(i, i + N);
}

export function sing(seconds, noteAt) {
  const meter = new VoiceMeter();
  for (const frame of frames(seconds, noteAt)) meter.push(frame, SR);
  return meter.take();
}

/** Como na sala: o celular manda um lote a cada meio segundo e o servidor soma. */
export function perform(seconds, noteAt) {
  const meter = new VoiceMeter();
  const total = emptyBatch();
  let n = 0;
  for (const frame of frames(seconds, noteAt)) {
    meter.push(frame, SR);
    if (++n % 10 === 0) addToTotal(total, meter.take());
  }
  addToTotal(total, meter.take());
  return total;
}

const vibrato = (cents, rate = 5.5) => (t) => (cents / 100) * Math.sin(2 * Math.PI * rate * t);

/** Melodia com opções de amador: erro por nota (semitons) e escorregada no ataque. */
export function melody({ dur = 0.6, vib = 0, offset = 0, error = 0, scoop = 0, gap = 0.1, rate = 5.5, seed = 1 } = {}) {
  const { gauss } = seeded(seed);
  const errors = Array.from({ length: 600 }, () => error * gauss());
  const wave = vibrato(vib, rate);
  return (t) => {
    const i = Math.floor(t / dur);
    const u = t % dur;
    if (gap && u > dur - gap) return null;
    return MELODY[i % 8] + offset + errors[i] + wave(t) - (u < 0.12 ? scoop * (1 - u / 0.12) : 0);
  };
}

export const hum = (vib = 0) => (t) => (t % 5 > 4.6 ? null : 60 + vibrato(vib)(t));

export function randomNotes(seed, dur = 0.6) {
  const { random } = seeded(seed);
  const notes = Array.from({ length: 600 }, () => 55 + random() * 17);
  return (t) => (t % dur > dur - 0.1 ? null : notes[Math.floor(t / dur)]);
}

/** Fala: sílabas de 0,28 s com o tom sempre escorregando. */
export function speech(seed) {
  const { random } = seeded(seed);
  const syllables = Array.from({ length: 600 }, () => [48 + random() * 8, -5 + random() * 8]);
  return (t) => {
    const i = Math.floor(t / 0.28);
    const u = (t % 0.28) / 0.28;
    return i % 9 > 6 || u > 0.82 ? null : syllables[i][0] + syllables[i][1] * u + 0.6 * Math.sin(9 * t);
  };
}

/** Canto de gente comum: sílabas de duração variada, ligadas por deslizes, com erro por nota e tremor. */
export function human(seed, error = 0.3, { short = 0.2, long = 0.8 } = {}) {
  const { random, gauss } = seeded(seed);
  const scale = [0, 2, 4, 5, 7, 9, 11, 12];
  const notes = [];
  let degree = 2;
  for (let t = 0; t < 122;) {
    const u = random();
    const end = t + short + (long - short) * u * u;
    degree = Math.max(0, Math.min(7, degree + Math.round(gauss() * 1.5)));
    notes.push({ t, end, note: 55 + scale[degree] + error * gauss(), vib: end - t > 0.5 ? 0.3 * random() : 0, consonant: random() < 0.5 ? 0.05 : 0 });
    t = notes.length % 9 ? end : end + 0.5 + random(); // respiração entre as frases
  }
  const shift = 6 * random();
  let i = 0;
  return (t) => {
    if (t < notes[i].t) i = 0;
    while (i < notes.length - 1 && t >= notes[i + 1].t) i++;
    const now = notes[i];
    if (t > now.end - now.consonant) return null;
    const from = i && now.t - notes[i - 1].end < 0.01 ? notes[i - 1].note : now.note - 1;
    const glide = Math.max(0, 1 - (t - now.t) / 0.1) * (from - now.note);
    const tremor = 0.085 * (Math.sin(8.2 * t + shift) + Math.sin(18.2 * t + 2 * shift));
    return now.note + glide + tremor + now.vib * Math.sin(34.5 * t);
  };
}
