export const MODES = ['free', 'duel', 'teams'];
export const TEAMS = ['Time Dó', 'Time Ré'];
export const TEAM_SONGS = 3; // por time, em cada partida

/** Uma partida: dois lados e as notas de cada um. Nota null é W.O. */
export class Match {
  turn = null; // lado que está no palco

  constructor(kind, sides, scores = [[], []]) {
    this.kind = kind;
    this.sides = sides; // [{ id, name, avatar }]; nos times, id é o número do time
    this.scores = scores;
    this.goal = kind === 'duel' ? 1 : TEAM_SONGS;
  }

  get done() {
    return this.scores.every((s) => s.length >= this.goal);
  }

  /** Próxima música da partida como { index, side }, ou null se é preciso esperar. */
  next(queue, teamOf) {
    const open = [0, 1].filter((s) => this.scores[s].length < this.goal);
    const sideOf = (item) => this.kind === 'duel'
      ? this.sides.findIndex((s) => s.id === item.singerId) : teamOf(item.singerId);
    const find = (sides) => {
      const index = queue.findIndex((item) => sides.includes(sideOf(item)));
      return index < 0 ? null : { index, side: sideOf(queue[index]) };
    };
    // No duelo a ordem é fixa; nos times, vai quem cantou menos e, sem ninguém na fila, o outro adianta.
    if (this.kind === 'duel') return open.length ? find([open[0]]) : null;
    const least = Math.min(...open.map((s) => this.scores[s].length));
    return find(open.filter((s) => this.scores[s].length === least)) ?? find(open);
  }

  /** Lado que falta cantar, para dizer quem a sala espera. */
  get waitingSide() {
    return this.scores[1].length < this.scores[0].length ? 1 : 0;
  }

  record(score, side = this.turn) {
    this.scores[side].push(score);
    this.turn = null;
  }

  /** 0 ou 1; null se empatou ou se ninguém cantou. W.O. perde até de nota zero. */
  get winner() {
    const [a, b] = this.scores.map((s) => s.reduce((sum, n) => sum + (n ?? -1), 0));
    return a === b ? null : a > b ? 0 : 1;
  }

  /** Frase do placar final, igual na TV e no celular. */
  get headline() {
    if (!this.done) return '';
    if (this.winner !== null) return `${this.sides[this.winner].name} venceu${this.kind === 'duel' ? ' o duelo' : ''}!`;
    return this.scores.flat().every((n) => n === null) ? 'Ninguém subiu ao palco' : 'Empate!';
  }

  view() {
    return {
      kind: this.kind, goal: this.goal, turn: this.turn, done: this.done,
      winner: this.done ? this.winner : null, headline: this.headline,
      sides: this.sides.map(({ name, avatar }, i) => {
        const scores = this.scores[i];
        const sum = scores.reduce((total, n) => total + (n ?? 0), 0);
        return { name, avatar, scores, average: scores.length ? Math.round((sum / scores.length) * 10) / 10 : null };
      }),
    };
  }
}

/** Abre uma partida se a fila e a sala permitirem. */
export function startMatch(mode, queue, teamOf, teamSizes) {
  if (mode === 'duel') {
    const first = queue[0];
    const second = queue.find((i) => i.singerId !== first.singerId);
    if (!second) return null;
    return new Match('duel', [first, second].map((i) => ({ id: i.singerId, name: i.singer, avatar: i.avatar })));
  }
  if (!queue.length || teamSizes.some((n) => !n)) return null;
  return new Match('teams', TEAMS.map((name, id) => ({ id, name })));
}

/** A fila na ordem em que vai tocar e quantas músicas já têm vez certa. */
export function plan(mode, queue, match, teamOf, teamSizes) {
  if (mode === 'free') return { order: queue, planned: queue.length };
  const rest = [...queue];
  const order = [];
  let now = match && new Match(match.kind, match.sides, match.scores.map((s) => [...s]));
  if (now && match.turn !== null) now.record(0, match.turn);
  while (rest.length) {
    if (!now || now.done) now = startMatch(mode, rest, teamOf, teamSizes);
    const found = now?.next(rest, teamOf);
    if (!found) break;
    order.push(...rest.splice(found.index, 1));
    now.record(0, found.side);
  }
  return { order: [...order, ...rest], planned: order.length };
}
