/** Questions whose answers never change while a repository is open, each asked once. */

/** The answers to questions of one kind, by the question. */
export class Once<T> {
  readonly #limit: number;
  readonly #keeps: (answer: T) => boolean;
  readonly #answers = new Map<string, Promise<T>>();

  /**
   * Keeps the last `limit` answers, and of those only the ones `keeps` says to. One that failed is
   * never kept.
   */
  constructor(limit: number, keeps: (answer: T) => boolean = () => true) {
    this.#limit = limit;
    this.#keeps = keeps;
  }

  /**
   * The answer to `question`: what `ask` gives, unless it was asked before and its answer is kept,
   * or is still being worked out, when whoever asks shares it.
   */
  get(question: string, ask: () => Promise<T>): Promise<T> {
    const known = this.#answers.get(question);
    if (known !== undefined) return known;
    const asked = ask();
    this.#answers.set(question, asked);
    const forget = () => {
      if (this.#answers.get(question) === asked) this.#answers.delete(question);
    };
    asked.then((answer) => {
      if (!this.#keeps(answer)) forget();
    }, forget);
    for (const oldest of this.#answers.keys()) {
      if (this.#answers.size <= this.#limit) break;
      this.#answers.delete(oldest);
    }
    return asked;
  }
}
