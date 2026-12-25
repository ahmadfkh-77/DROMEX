import { describe, expect, it } from 'vitest';

import { readRun, type Report } from '../mutation/run-mutants.ts';

/**
 * The runner of the deliberate mistakes says what really happened. A mistake
 * counts as noticed only when a test failed, and a run that fails by itself
 * names the test, so a rare failure on GitHub can be found.
 */

type File = Report['testResults'][number];
const file = (over: Partial<File>): File => ({ name: '/somewhere/tests/integration/a.test.ts', status: 'passed', assertionResults: [], ...over });
const test = (status: string, failureMessages: string[] = []) => ({ fullName: 'a door stays shut', status, failureMessages });
const report = (...testResults: File[]): Report => ({ testResults });

describe('what a run of the tests says', () => {
  it('passed when every test passed', () => {
    expect(readRun(0, report(file({ assertionResults: [test('passed')] })))).toEqual({ kind: 'passed' });
  });

  it('names each failed test and the line that failed, and nothing a message may carry', () => {
    const message = [
      'AssertionError: expected postgres://dromex_server:very-secret@127.0.0.1/x to be 1',
      '    at /somewhere/node_modules/vitest/dist/index.js:10:2',
      '    at /somewhere/tests/integration/a.test.ts:42:17',
      '    at /somewhere/tests/integration/a.test.ts:99:1',
    ].join('\n');
    const run = readRun(1, report(file({ status: 'failed', assertionResults: [test('passed'), test('failed', [message])] })));
    expect(run).toEqual({ kind: 'failed', where: ['a door stays shut (a.test.ts:42)'] });
  });

  it('names the file when it could not be prepared, so that no test in it ran', () => {
    const run = readRun(1, report(file({ status: 'failed', assertionResults: [test('skipped')] })));
    expect(run).toEqual({ kind: 'failed', where: ['a.test.ts could not be prepared'] });
  });

  it.each([
    ['there is no report, as when the database did not start', 1, null],
    ['no test ran', 1, report()],
    ['no test ran although the run ended well', 0, report(file({ assertionResults: [test('skipped')] }))],
    ['every test passed and the run still ended badly', 1, report(file({ assertionResults: [test('passed')] }))],
    ['the run was stopped', null, report(file({ assertionResults: [test('passed')] }))],
  ])('proves nothing when %s', (_what, status, text) => {
    expect(readRun(status, text)).toEqual({ kind: 'broken' });
  });
});
