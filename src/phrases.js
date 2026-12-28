import { FRAMES_PER_SEC, TUNING } from '../public/scoring.js';

const FRAME_MS = 1000 / FRAMES_PER_SEC;
const DROPPED_MS = 2000; // sem lotes por mais que isso, a conexão caiu

/** Divide o canto em frases, avalia cada uma e conta o combo. */
export class PhraseTracker {
  combo = 0;
  best = 0;
  #open = null; // { length, voiced, quiet, tuned, cx, cy }, em quadros

  /**
   * Recebe um lote e o tempo desde o anterior. Devolve a avaliação se uma
   * frase terminou: 'perfect', 'great', 'good', 'almost'; senão, null.
   */
  add(batch, gapMs) {
    let rating = null;
    if (gapMs - batch.frames * FRAME_MS > DROPPED_MS) rating = this.finish();
    if (batch.voiced) {
      if (this.#open && this.#open.quiet + batch.lead >= TUNING.phraseGap) rating = this.finish();
      this.#open ??= { length: -batch.lead, voiced: 0, quiet: 0, tuned: 0, cx: 0, cy: 0 };
    }
    const phrase = this.#open;
    if (!phrase) return rating;
    phrase.length += batch.frames;
    phrase.voiced += batch.voiced;
    phrase.quiet = batch.voiced ? batch.tail : phrase.quiet + batch.frames;
    // Num lote sem voz, estes são os quadros pendentes da última nota da frase.
    phrase.tuned += batch.tuned;
    phrase.cx += batch.cx;
    phrase.cy += batch.cy;
    const over = phrase.quiet >= TUNING.phraseGap || phrase.length >= TUNING.phraseMax;
    return over ? this.finish() : rating;
  }

  /** Encerra a frase aberta, se houver, e devolve a avaliação. */
  finish() {
    const phrase = this.#open;
    this.#open = null;
    if (!phrase || phrase.voiced < TUNING.phraseMin) return null;
    const focus = phrase.tuned ? Math.hypot(phrase.cx, phrase.cy) / phrase.tuned : 0;
    const { perfect, great, good } = TUNING.ratings;
    if (focus < good) {
      this.combo = 0;
      return 'almost';
    }
    if (focus < great) return 'good';
    this.combo++;
    this.best = Math.max(this.best, this.combo);
    return focus < perfect ? 'great' : 'perfect';
  }
}
