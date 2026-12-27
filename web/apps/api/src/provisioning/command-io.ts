/** Where a typed command writes, and how it ends. Shared by every typed command. */

export interface CommandOutput {
  write(chunk: string): unknown;
}

export interface CommandIO {
  stdout: CommandOutput;
  stderr: CommandOutput;
}

export const EXIT_REFUSED = 1;
export const EXIT_USAGE = 2;
