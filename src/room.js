import { randomBytes } from 'node:crypto';
import { CARRY, computeScore, emptyBatch, FRAMES_PER_SEC, NOTE_RANGE, scoreParts } from '../public/scoring.js';
import { PhraseTracker } from './phrases.js';

export const CALL_MS = 90_000;
export const RESULT_MS = 12_000;
const MIN_SCORED_MS = 60_000;
const MAX_MEMBERS = 100;
const MAX_PER_MEMBER = 5;
const MAX_QUEUE = 50;
export const AVATARS = 12;
const MAX_SEMITONES = 20; // por lote

const newId = () => randomBytes(9).toString('base64url');

/** Erro cuja mensagem pode ser mostrada a quem está usando. */
export class RoomError extends Error {}

function clean(text, max) {
  return typeof text === 'string'
    ? [...text.replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, max).join('')
    : '';
}

/** Semitons de um lote como [semitom, quadros], ou null se algo não fizer sentido. */
function readNotes(raw, steady) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const notes = Object.entries(raw);
  if (notes.length > MAX_SEMITONES) return null;
  const [low, high] = NOTE_RANGE;
  let total = 0;
  for (const [semitone, frames] of notes) {
    if (!/^\d\d$/.test(semitone) || semitone < low || semitone > high) return null;
    if (!Number.isInteger(frames) || frames < 1) return null;
    total += frames;
  }
  return total <= steady ? notes : null;
}

export class Room {
  phase = 'idle'; // idle | calling | playing | result
  current = null;
  queue = [];
  ranking = [];
  notice = '';
  score = 0;
  parts = null; // detalhe da nota, só no resultado
  phrase = null; // avaliação, se o último lote encerrou uma frase
  quality = 0; // quão bem foi o último lote, de 0 a 1
  startedAt = null;
  deadline = null;
  #members = new Map(); // token -> { id, name, avatar }
  #batch = emptyBatch();
  #phrases = new PhraseTracker();
  #lastBatchAt = 0;

  constructor(code) {
    this.code = code;
    this.key = newId();
  }

  join(name, token, avatar) {
    name = clean(name, 20);
    if (!name) throw new RoomError('Digite seu nome.');
    const known = this.#members.get(token);
    if (!Number.isInteger(avatar) || avatar < 0 || avatar >= AVATARS) avatar = known?.avatar ?? this.#members.size % AVATARS;
    if (known) {
      known.name = name;
      known.avatar = avatar;
      return { ...known, token };
    }
    if (this.#members.size >= MAX_MEMBERS) throw new RoomError('A sala está cheia.');
    const member = { id: newId(), name, avatar };
    token = newId();
    this.#members.set(token, member);
    return { ...member, token };
  }

  add(memberId, videoId, title, now) {
    const member = [...this.#members.values()].find((m) => m.id === memberId);
    if (!member) throw new RoomError('Entre na sala de novo.');
    if (!/^[\w-]{11}$/.test(videoId)) throw new RoomError('Esse vídeo não é válido.');
    if (this.queue.length >= MAX_QUEUE) throw new RoomError('A fila está cheia.');
    if (this.queue.filter((i) => i.singerId === memberId).length >= MAX_PER_MEMBER) {
      throw new RoomError(`Você já tem ${MAX_PER_MEMBER} músicas na fila.`);
    }
    this.queue.push({
      id: newId(),
      videoId,
      title: clean(title, 120) || 'Vídeo do YouTube',
      singerId: memberId,
      singer: member.name,
      avatar: member.avatar,
    });
    if (this.phase === 'idle') this.#next(now);
  }

  remove(memberId, itemId) {
    this.queue = this.queue.filter((i) => i.id !== itemId || i.singerId !== memberId);
  }

  ready(memberId) {
    if (this.phase !== 'calling' || this.current.singerId !== memberId) return;
    this.phase = 'playing';
    this.deadline = null;
    this.startedAt = null;
    this.score = 0;
    this.phrase = null;
    this.#phrases = new PhraseTracker();
    this.#batch = emptyBatch();
  }

  /** Quem canta encerra; depois de um minuto de música ainda recebe a nota. */
  skip(memberId, now) {
    if (!['calling', 'playing'].includes(this.phase) || this.current.singerId !== memberId) return;
    if (this.startedAt !== null && now - this.startedAt >= MIN_SCORED_MS) this.#finish(now);
    else this.#next(now);
  }

  tvSkip(itemId, now) {
    if (this.current?.id === itemId) this.#next(now);
  }

  tvStarted(itemId, now) {
    if (this.#isPlaying(itemId) && this.startedAt === null) {
      this.startedAt = now;
      this.#lastBatchAt = now;
    }
  }

  tvEnded(itemId, now) {
    if (this.#isPlaying(itemId)) this.#finish(now);
  }

  tvFailed(itemId, now) {
    if (!this.#isPlaying(itemId)) return;
    const { title } = this.current;
    this.#next(now);
    this.notice = `“${title}” não pode tocar aqui. Escolha outra versão.`;
  }

  /** Acumula contadores do celular; devolve se foram aceitos. */
  addBatch(memberId, raw, now) {
    if (this.phase !== 'playing' || this.startedAt === null) return false;
    if (this.current.singerId !== memberId || !raw) return false;
    const { frames, voiced, tuned, steady, cx, cy, lead, tail } = raw;
    if (![frames, voiced, tuned, steady, lead, tail].every((n) => Number.isInteger(n) && n >= 0)) return false;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
    // Folga de 1 s para atrasos de rede; mais que isso não é tempo real.
    const maxFrames = ((now - this.#lastBatchAt) / 1000 + 1) * FRAMES_PER_SEC * 1.5;
    if (frames > maxFrames || voiced > frames) return false;
    if (voiced ? voiced + lead + tail > frames : lead !== frames || tail !== frames) return false;
    if (tuned > voiced + CARRY.tuned || steady > voiced + CARRY.steady) return false;
    if (Math.hypot(cx, cy) > tuned + 0.01) return false;
    const notes = readNotes(raw.notes, steady);
    if (!notes) return false;
    this.phrase = this.#phrases.add({ frames, voiced, tuned, cx, cy, lead, tail }, now - this.#lastBatchAt);
    this.#lastBatchAt = now;
    const b = this.#batch;
    b.frames += frames;
    b.voiced += voiced;
    b.tuned += tuned;
    b.steady += steady;
    b.cx += cx;
    b.cy += cy;
    for (const [semitone, count] of notes) b.notes[semitone] = (b.notes[semitone] ?? 0) + count;
    this.quality = tuned && frames ? Math.min(1, (Math.hypot(cx, cy) / tuned) * (voiced / frames)) : 0;
    this.score = computeScore(b, (now - this.startedAt) / 1000);
    return true;
  }

  /** Aplica prazos vencidos; devolve se algo mudou. */
  tick(now) {
    if (this.deadline === null || now < this.deadline) return false;
    const missed = this.phase === 'calling' ? this.current.singer : null;
    this.#next(now);
    if (missed) this.notice = `${missed} não apareceu. A fila andou.`;
    return true;
  }

  publicState(now) {
    return {
      code: this.code,
      phase: this.phase,
      current: this.current,
      queue: this.queue,
      ranking: this.ranking,
      members: [...this.#members.values()].map(({ name, avatar }) => ({ name, avatar })),
      notice: this.notice,
      score: this.score,
      parts: this.parts,
      combo: this.#phrases.combo,
      bestCombo: this.#phrases.best,
      started: this.startedAt !== null,
      remainingMs: this.deadline === null ? null : Math.max(0, this.deadline - now),
    };
  }

  #isPlaying(itemId) {
    return this.phase === 'playing' && this.current.id === itemId;
  }

  #finish(now) {
    const elapsedSec = (now - (this.startedAt ?? now)) / 1000;
    this.score = computeScore(this.#batch, elapsedSec);
    this.#phrases.finish();
    this.parts = scoreParts(this.#batch, elapsedSec);
    const { id, singer, avatar, title } = this.current;
    this.ranking = [...this.ranking, { id, singer, avatar, title, score: this.score }]
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);
    this.phase = 'result';
    this.deadline = now + RESULT_MS;
  }

  #next(now) {
    this.notice = '';
    this.score = 0;
    this.parts = null;
    this.startedAt = null;
    this.current = this.queue.shift() ?? null;
    this.phase = this.current ? 'calling' : 'idle';
    this.deadline = this.current ? now + CALL_MS : null;
  }
}
