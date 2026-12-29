import { randomBytes } from 'node:crypto';
import { CARRY, computeScore, emptyBatch, FRAMES_PER_SEC, NOTE_RANGE, scoreParts } from '../public/scoring.js';
import { MODES, plan, startMatch, TEAMS } from './modes.js';
import { PhraseTracker } from './phrases.js';

export const CALL_MS = 90_000;
export const RESULT_MS = 12_000;
export const FINAL_MS = 15_000;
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
  phase = 'idle'; // idle | calling | playing | result | final
  mode = 'free';
  match = null; // partida em andamento, no duelo e nos times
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
  #members = new Map(); // token -> { id, name, avatar, team }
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
    const [a, b] = this.#teamSizes();
    const member = { id: newId(), name, avatar, team: a > b ? 1 : 0 };
    token = newId();
    this.#members.set(token, member);
    return { ...member, token };
  }

  add(memberId, videoId, title, now) {
    const member = this.#member(memberId);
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
    if (this.phase === 'idle') this.#start(now);
  }

  /** Troca o modo sem mexer na fila; quem está no palco termina a sua música. */
  setMode(mode, now) {
    if (!MODES.includes(mode) || mode === this.mode) return;
    this.mode = mode;
    this.match = null;
    if (this.phase === 'idle' || this.phase === 'final') this.#next(now);
  }

  switchTeam(memberId, now) {
    const member = this.#member(memberId);
    if (!member || this.mode !== 'teams') return;
    if (this.match) throw new RoomError('Dá para trocar de time quando a partida acabar.');
    if (this.#teamSizes()[member.team] < 2) throw new RoomError('Seu time ficaria vazio. Chame mais alguém antes de trocar.');
    member.team = 1 - member.team;
    if (this.phase === 'idle') this.#start(now);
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
    if (this.#sangEnough(now)) this.#finish(now);
    else this.#drop(now);
  }

  /** Pulada pela TV: em partida, uma música que já passou de um minuto vale nota. */
  tvSkip(itemId, now) {
    if (this.current?.id !== itemId) return;
    if (this.phase === 'result') this.#next(now);
    else if (this.match && this.#sangEnough(now)) this.#finish(now);
    else this.#drop(now);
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
    this.#drop(now, true);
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
    let missed = null;
    if (this.phase === 'calling') {
      missed = this.current.singer;
      this.#drop(now);
    } else {
      if (this.phase === 'idle') { // duelo à espera de outra música de quem ficou sem vídeo
        missed = this.match.sides[this.match.waitingSide].name;
        this.match.record(null, this.match.waitingSide);
      }
      this.#next(now);
    }
    if (missed) this.notice = `${missed} não apareceu. A fila andou.`;
    return true;
  }

  publicState(now) {
    const { order, planned } = plan(this.mode, this.queue, this.match, this.#teamOf, this.#teamSizes());
    return {
      code: this.code,
      phase: this.phase,
      current: this.current,
      mode: this.mode,
      match: this.match?.view() ?? null,
      waiting: this.#waiting(),
      queue: order,
      planned,
      ranking: this.ranking,
      members: [...this.#members.values()].map(({ id, name, avatar, team }) => ({ id, name, avatar, team })),
      notice: this.notice,
      score: this.score,
      parts: this.parts,
      combo: this.#phrases.combo,
      bestCombo: this.#phrases.best,
      started: this.startedAt !== null,
      remainingMs: this.deadline === null ? null : Math.max(0, this.deadline - now),
    };
  }

  #member(id) {
    return [...this.#members.values()].find((m) => m.id === id);
  }

  #teamOf = (id) => this.#member(id)?.team;

  #teamSizes() {
    const sizes = [0, 0];
    for (const m of this.#members.values()) sizes[m.team]++;
    return sizes;
  }

  #sangEnough(now) {
    return this.startedAt !== null && now - this.startedAt >= MIN_SCORED_MS;
  }

  /** Por que o palco está parado, quando há fila ou partida; senão, vazio. */
  #waiting() {
    if (this.phase !== 'idle' || this.mode === 'free') return '';
    if (this.mode === 'duel') {
      if (this.match) return `${this.match.sides[this.match.waitingSide].name}, escolha outra música para o duelo.`;
      return this.queue.length ? `${this.queue[0].singer} já escolheu. Quem encara o duelo?` : '';
    }
    if (this.#teamSizes().some((n) => !n)) return 'Falta gente para formar dois times.';
    return this.match ? `Falta música do ${TEAMS[this.match.waitingSide]}.` : '';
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
    if (this.match?.turn != null) this.match.record(this.score);
    this.phase = 'result';
    this.deadline = now + RESULT_MS;
  }

  /** A música sai sem nota: ausência, desistência ou vídeo que não toca. */
  #drop(now, broken = false) {
    const { match } = this;
    if (match?.turn != null) {
      // Vídeo que nem começou não é culpa de quem ia cantar: a vez continua.
      if (this.phase === 'playing' && this.startedAt === null) broken = true;
      if (!broken && match.kind === 'duel') match.record(null);
      else if (!broken && this.startedAt !== null) match.record(0);
      match.turn = null;
    }
    this.#next(now);
  }

  #next(now) {
    this.notice = '';
    this.score = 0;
    this.parts = null;
    this.startedAt = null;
    this.current = null;
    if (this.phase === 'final') this.match = null;
    if (this.match?.done) {
      this.phase = 'final';
      this.deadline = now + FINAL_MS;
      return;
    }
    this.phase = 'idle';
    this.deadline = this.match?.kind === 'duel' ? now + CALL_MS : null;
    this.#start(now);
  }

  /** Chama a próxima pessoa, se o modo já tiver quem cante. */
  #start(now) {
    let index = 0;
    if (this.mode !== 'free' && this.queue.length) {
      this.match ??= startMatch(this.mode, this.queue, this.#teamOf, this.#teamSizes());
      const found = this.match?.next(this.queue, this.#teamOf);
      if (!found) return;
      index = found.index;
      this.match.turn = found.side;
    }
    if (!this.queue.length) return;
    [this.current] = this.queue.splice(index, 1);
    this.notice = '';
    this.phase = 'calling';
    this.deadline = now + CALL_MS;
  }
}
