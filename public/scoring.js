// Análise da voz (no celular) e cálculo da nota (no servidor).

export const FRAMES_PER_SEC = 20;

/** Tudo o que se calibra na nota. Tempos em quadros (20 por segundo), distâncias em semitons. */
export const TUNING = {
  // Agrupar quadros em notas
  window: 7, // quadros usados para achar o centro de uma nota
  minWindow: 3, // com menos que isso ainda não há centro
  jump: 1.5, // distância da mediana que abre uma nota nova
  step: 0.7, // mudança do centro que indica nota vizinha emendada
  stepFrames: 4, // quadros para confirmar a mudança (mais que um ciclo de vibrato)
  attack: 3, // quadros iniciais ignorados nas notas longas (escorregada)
  steadyDelta: 0.35, // variação máxima do centro numa nota sustentada
  steadyRun: 2, // quadros seguidos para contar como sustentada
  // Afinação medida por trechos: quem muda de tom aos poucos não perde a nota
  tuneBlock: 100, // quadros afinados por trecho (5 s)
  // Transformar contadores em partes de 0 a 1
  tuneFloor: 0.18, // concentração que poucas notas ao acaso já alcançam
  tuneFull: 0.6,
  // Gente comum erra a grade de semitons quase como quem canta ao acaso. Por isso
  // até metade da afinação vem da firmeza: voz em notas sustentadas, o que a fala não tem.
  firmWeight: 0.5,
  firmFloor: 0.42, // a fala fica por aqui
  firmFull: 0.6,
  steadyFull: 0.45,
  semitoneFrames: 6, // quadros sustentados para um semitom contar na variedade
  varietyFull: 5, // semitons distintos para variedade cheia
  participationFull: 0.35, // entre os versos ainda há pausas curtas
  pauseMax: 40, // quadros (2 s): o silêncio além disso é solo ou introdução e não conta
  presenceFull: 0.15, // parte da música inteira que é preciso cantar
  // Pesos: quanto vale só cantar, e quanto constância e variedade seguram a nota
  base: 0.1,
  steadyWeight: 0.35,
  varietyWeight: 0.6,
  // Frases e combo
  phraseGap: 12, // quadros de silêncio que encerram a frase (600 ms)
  phraseMax: 120, // duração máxima (6 s)
  phraseMin: 20, // voz mínima para a frase contar (1 s)
  ratings: { perfect: 0.85, great: 0.7, good: 0.4 }, // afinação mínima
};

const MIN_HZ = 70;
const MAX_HZ = 1000;
const YIN_THRESHOLD = 0.15;
/** Semitons MIDI que o detector alcança. */
export const NOTE_RANGE = [37, 84];

/** Frequência fundamental pelo método YIN, ou null se não houver nota clara. */
export function detectPitch(buf, sampleRate) {
  const maxTau = Math.min(Math.floor(sampleRate / MIN_HZ), buf.length >> 1);
  const minTau = Math.max(2, Math.floor(sampleRate / MAX_HZ));
  const window = buf.length - maxTau;
  let sum = 0;
  let before = 1;
  let here = 1;
  // Para no primeiro vale abaixo do limiar: as defasagens maiores não importam.
  for (let tau = 1; tau <= maxTau; tau++) {
    let diff = 0;
    for (let i = 0; i < window; i++) {
      const x = buf[i] - buf[i + tau];
      diff += x * x;
    }
    sum += diff;
    const next = sum > 0 ? (diff * tau) / sum : 1;
    if (tau - 1 >= minTau && here < YIN_THRESHOLD && next >= here) {
      const curve = before + next - 2 * here;
      return sampleRate / (tau - 1 + (curve ? (before - next) / (2 * curve) : 0));
    }
    before = here;
    here = next;
  }
  return null;
}

/**
 * Contadores de um trecho: quadros ouvidos, com voz, com centro de nota (tuned)
 * e sustentados (steady); cx e cy somam o desvio de cada centro em relação ao
 * semitom como vetor, o que torna a nota independente da afinação do vídeo;
 * notes conta os quadros sustentados em cada semitom MIDI; lead e tail contam
 * os quadros de silêncio no começo e no fim, para o servidor separar as frases.
 */
export function emptyBatch() {
  return { frames: 0, voiced: 0, tuned: 0, steady: 0, cx: 0, cy: 0, lead: 0, tail: 0, notes: {} };
}

/** Soma um lote ao total da música: desconta pausas longas e fecha um trecho de afinação a cada tuneBlock quadros. */
export function addToTotal(total, batch) {
  const before = total.quiet ?? 0;
  const after = before + batch.lead;
  const long = (quiet) => Math.max(0, quiet - TUNING.pauseMax);
  total.idle = (total.idle ?? 0) + long(after) - long(before);
  total.quiet = batch.voiced ? batch.tail : after;
  for (const key of ['frames', 'voiced', 'tuned', 'steady', 'cx', 'cy']) total[key] += batch[key];
  for (const [semitone, count] of Object.entries(batch.notes)) {
    total.notes[semitone] = (total.notes[semitone] ?? 0) + count;
  }
  if (total.tuned < TUNING.tuneBlock) return;
  // tuned, cx e cy passam a contar só o trecho aberto.
  total.focused = (total.focused ?? 0) + Math.hypot(total.cx, total.cy);
  total.closed = (total.closed ?? 0) + total.tuned;
  total.tuned = total.cx = total.cy = 0;
}

const middle = (notes) => (Math.max(...notes) + Math.min(...notes)) / 2;

/** Agrupa quadros em notas, neutralizando vibrato e escorregadas no ataque. */
class NoteTracker {
  #window = [];
  #length = 0; // quadros da nota atual
  #pending = []; // últimos centros, ainda não contados
  #center = null;
  #run = 0;

  /** A nota acabou: o que estava pendente conta. */
  end(batch) {
    for (const center of this.#pending) this.#count(batch, center);
    this.#window = [];
    this.#length = 0;
    this.#pending = [];
    this.#center = null;
    this.#run = 0;
  }

  push(note, batch) {
    const { window, minWindow, jump, step, stepFrames, attack, steadyDelta, steadyRun } = TUNING;
    if (this.#window.length) {
      const sorted = [...this.#window].sort((a, b) => a - b);
      if (Math.abs(note - sorted[sorted.length >> 1]) > jump) this.end(batch);
    }
    this.#window.push(note);
    if (this.#window.length > window) this.#window.shift();
    this.#length++;
    const pastAttack = attack + minWindow;
    if (this.#length === pastAttack) {
      this.#window = this.#window.slice(-minWindow);
      this.#pending = [];
    }
    if (this.#window.length < minWindow) return;
    // Notas vizinhas emendadas: enquanto a janela mistura as duas, o centro cai entre elas.
    if (this.#window.length === window) {
      const recent = this.#window.slice(-stepFrames);
      if (Math.abs(middle(recent) - middle(this.#window.slice(0, -stepFrames))) > step) {
        this.#window = recent;
        this.#pending = [];
      }
    }

    // O meio entre o ponto mais alto e o mais baixo anula o vai e vem do vibrato.
    const center = middle(this.#window);
    const near = this.#center !== null && Math.abs(center - this.#center) < steadyDelta;
    this.#run = near ? this.#run + 1 : 1;
    this.#center = center;
    this.#pending.push(center);
    if (this.#pending.length > attack) this.#count(batch, this.#pending.shift());

    if (this.#run < steadyRun) return;
    const gained = this.#run === steadyRun ? steadyRun : 1;
    const semitone = Math.round(center);
    batch.steady += gained;
    batch.notes[semitone] = (batch.notes[semitone] ?? 0) + gained;
  }

  #count(batch, center) {
    const angle = 2 * Math.PI * center;
    batch.tuned++;
    batch.cx += Math.cos(angle);
    batch.cy += Math.sin(angle);
  }
}

/** Quanto um lote pode trazer de notas que começaram no lote anterior. */
export const CARRY = { tuned: TUNING.attack, steady: TUNING.steadyRun - 1 };

const MIN_LEVEL = 0.006;
const GATE = 1.5; // quantas vezes acima do som de fundo
const MAX_MISSES = 1; // quadro sem tom que não encerra a nota (50 ms)
const MAX_GATE = 0.08;
const FLOOR_FRAMES = 300; // ~15 s

export class VoiceMeter {
  background = 0; // som de fundo em relação à voz, de 0 a 1
  #misses = 0;
  #levels = [];
  #tracker = new NoteTracker();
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
      : Math.min(MAX_GATE, Math.max(MIN_LEVEL, floor * GATE));
    this.background = floor / (sorted[Math.floor(sorted.length * 0.9)] || 1);

    const batch = this.#batch;
    batch.frames++;
    const hz = level >= gate ? detectPitch(buf, sampleRate) : null;
    if (!hz) {
      if (++this.#misses > MAX_MISSES) this.#tracker.end(batch);
      if (!batch.voiced) batch.lead++;
      batch.tail++;
      return { level, voiced: false };
    }
    batch.voiced++;
    this.#misses = 0;
    batch.tail = 0;
    this.#tracker.push(69 + 12 * Math.log2(hz / 440), batch);
    return { level, voiced: true };
  }

  /** Devolve os contadores desde a última chamada e recomeça. */
  take() {
    const batch = this.#batch;
    this.#batch = emptyBatch();
    return batch;
  }
}

const clamp = (x) => Math.min(1, Math.max(0, x));

/** Afinação de 0 a 1: notas firmes e perto do centro de um semitom. */
export function tuning(focus, steady, voiced) {
  const t = TUNING;
  const exact = clamp((focus - t.tuneFloor) / (t.tuneFull - t.tuneFloor));
  const firm = clamp((steady / voiced - t.firmFloor) / (t.firmFull - t.firmFloor));
  return exact + (1 - exact) * t.firmWeight * firm; // acertar em cheio já basta
}

/** As quatro partes da nota, cada uma de 0 a 1. */
function measure(b, elapsedSec) {
  if (!b.voiced) return { tune: 0, steadiness: 0, variety: 0, participation: 0 };
  const t = TUNING;
  // O trecho aberto só vale enquanto não há um inteiro: trechos curtos parecem afinados por acaso.
  const focus = b.closed ? b.focused / b.closed : b.tuned ? Math.hypot(b.cx, b.cy) / b.tuned : 0;
  const semitones = Object.values(b.notes).filter((frames) => frames >= t.semitoneFrames).length;
  // Solo e introdução não contam contra quem canta, mas a presença impede nota alta com só um trecho.
  const singable = Math.max(b.frames - (b.idle ?? 0), 1);
  const presence = clamp(b.voiced / Math.max(b.frames, elapsedSec * FRAMES_PER_SEC, 1) / t.presenceFull);
  return {
    tune: tuning(focus, b.steady, b.voiced),
    steadiness: clamp(b.steady / b.voiced / t.steadyFull),
    variety: clamp((semitones - 1) / (t.varietyFull - 1)),
    participation: clamp(b.voiced / singable / t.participationFull) * presence,
  };
}

/** Nota de 0 a 100 a partir dos contadores acumulados. */
export function computeScore(b, elapsedSec) {
  const { tune, steadiness, variety, participation } = measure(b, elapsedSec);
  const t = TUNING;
  const singing = t.base + (1 - t.base) * tune * (1 - t.steadyWeight + t.steadyWeight * steadiness);
  return Math.round(100 * participation * singing * (1 - t.varietyWeight + t.varietyWeight * variety));
}

/** O detalhe da nota, de 0 a 100 em cada parte, para mostrar no resultado. */
export function scoreParts(b, elapsedSec) {
  return Object.fromEntries(
    Object.entries(measure(b, elapsedSec)).map(([name, value]) => [name, Math.round(100 * value)]),
  );
}
