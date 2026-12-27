// Análise da voz (no celular) e cálculo da nota (no servidor).

const MIN_HZ = 70;
const MAX_HZ = 1000;
const YIN_THRESHOLD = 0.15;

/** Frequência fundamental pelo método YIN, ou null se não houver nota clara. */
export function detectPitch(buf, sampleRate) {
  const maxTau = Math.min(Math.floor(sampleRate / MIN_HZ), buf.length >> 1);
  const minTau = Math.floor(sampleRate / MAX_HZ);
  const window = buf.length - maxTau;
  const d = new Float32Array(maxTau + 1);
  d[0] = 1;
  let sum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let diff = 0;
    for (let i = 0; i < window; i++) {
      const x = buf[i] - buf[i + tau];
      diff += x * x;
    }
    sum += diff;
    d[tau] = sum > 0 ? (diff * tau) / sum : 1;
  }
  for (let tau = Math.max(2, minTau); tau < maxTau; tau++) {
    if (d[tau] >= YIN_THRESHOLD) continue;
    while (tau + 1 < maxTau && d[tau + 1] < d[tau]) tau++;
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const curve = a + c - 2 * b;
    return sampleRate / (tau + (curve ? (a - c) / (2 * curve) : 0));
  }
  return null;
}

export function emptyBatch() {
  return { frames: 0, voiced: 0, steady: 0, cx: 0, cy: 0 };
}

const MIN_LEVEL = 0.01;
const MAX_GATE = 0.08;
const FLOOR_FRAMES = 300; // ~15 s
const STEADY_FRAMES = 4; // ~200 ms

export class VoiceMeter {
  #levels = [];
  #lastNote = null;
  #run = 0;
  #batch = emptyBatch();

  /** Analisa um quadro. O piso de ruído acompanha o som da TV que vaza. */
  push(buf, sampleRate) {
    let energy = 0;
    for (const x of buf) energy += x * x;
    const level = Math.sqrt(energy / buf.length);
    this.#levels.push(level);
    if (this.#levels.length > FLOOR_FRAMES) this.#levels.shift();
    const sorted = [...this.#levels].sort((a, b) => a - b);
    const floor = sorted[Math.floor(sorted.length * 0.1)];
    // Sem histórico suficiente ainda não dá para separar voz de fundo.
    const gate = this.#levels.length < 20
      ? MIN_LEVEL
      : Math.min(MAX_GATE, Math.max(MIN_LEVEL, floor * 2));

    const batch = this.#batch;
    batch.frames++;
    const hz = level >= gate ? detectPitch(buf, sampleRate) : null;
    if (!hz) {
      this.#lastNote = null;
      this.#run = 0;
      return { level, voiced: false };
    }
    const note = 69 + 12 * Math.log2(hz / 440);
    const angle = 2 * Math.PI * (note - Math.round(note));
    batch.voiced++;
    batch.cx += Math.cos(angle);
    batch.cy += Math.sin(angle);
    const near = this.#lastNote !== null && Math.abs(note - this.#lastNote) < 0.4;
    this.#run = near ? this.#run + 1 : 1;
    if (this.#run === STEADY_FRAMES) batch.steady += STEADY_FRAMES;
    else if (this.#run > STEADY_FRAMES) batch.steady++;
    this.#lastNote = note;
    return { level, voiced: true };
  }

  /** Devolve os contadores desde a última chamada e recomeça. */
  take() {
    const batch = this.#batch;
    this.#batch = emptyBatch();
    return batch;
  }
}

export const FRAMES_PER_SEC = 20;
// Cantar em 35% da música já vale participação cheia: há introdução, solos e pausas.
const FULL_PARTICIPATION = 0.35;

/** As três partes da nota, cada uma de 0 a 1. */
function measure(b, elapsedSec) {
  if (!b.voiced) return { tune: 0, steadiness: 0, participation: 0 };
  // O tempo decorrido impede nota alta com só alguns segundos enviados.
  const frames = Math.max(b.frames, elapsedSec * FRAMES_PER_SEC * 0.5, 1);
  return {
    tune: Math.min(1, Math.hypot(b.cx, b.cy) / b.voiced / 0.5),
    steadiness: Math.min(1, b.steady / b.voiced / 0.6),
    participation: Math.min(1, b.voiced / frames / FULL_PARTICIPATION),
  };
}

/** Nota de 0 a 100 a partir dos contadores acumulados. */
export function computeScore(b, elapsedSec) {
  const { tune, steadiness, participation } = measure(b, elapsedSec);
  return Math.round(100 * participation * (0.2 + 0.5 * tune + 0.3 * steadiness));
}

/** O detalhe da nota, de 0 a 100 em cada parte, para mostrar no resultado. */
export function scoreParts(b, elapsedSec) {
  return Object.fromEntries(
    Object.entries(measure(b, elapsedSec)).map(([name, value]) => [name, Math.round(100 * value)]),
  );
}
