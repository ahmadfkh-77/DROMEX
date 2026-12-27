import { fakeTerminal } from './fake-terminal.ts';

/** What the person does at a question: the words, or something worked out from the screen, such as a code. */
export type Answer = string | ((screen: string) => string | Promise<string>);

/**
 * TEST-ONLY. A person in front of the screen, who types each answer only when
 * its question is there, in this order. `left` are the questions that never came.
 */
export function personAtScreen(answers: ReadonlyArray<readonly [question: string, answer: Answer]>) {
  const io = fakeTerminal();
  const left = [...answers];
  const show = io.output.write.bind(io.output);
  let seen = 0;
  io.output.write = (chunk: string) => {
    show(chunk);
    const next = left[0];
    if (next !== undefined && io.output.written.indexOf(next[0], seen) >= 0) {
      left.shift();
      seen = io.output.written.length;
      // Only when the question is waiting for its answer.
      setImmediate(async () => {
        const answer = next[1];
        io.input.type(`${typeof answer === 'string' ? answer : await answer(io.output.written)}\r`);
      });
    }
    return true;
  };
  return {
    terminal: io,
    screen: () => io.output.written,
    left: () => left.map(([question]) => question),
  };
}
