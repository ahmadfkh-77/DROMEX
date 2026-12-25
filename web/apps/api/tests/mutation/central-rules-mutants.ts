import { runMutants, type Mutant } from './run-mutants.ts';

/**
 * Shows that the tests of the app's rules on the server (DEC-718) are not
 * decoration: each safety rule is removed on purpose, one at a time, and a
 * test must notice. Needs no database.
 *
 *   node --experimental-strip-types tests/mutation/central-rules-mutants.ts unit
 */

const BUILD = 'tools/build-app-rules.ts';
const PHONE = 'src/central/phone-database.ts';
const RULES_TESTS = ['tests/unit/app-rules.test.ts'];
const BOUNDARY_TESTS = ['tests/unit/app-rules-boundary.test.ts'];

const MUTANTS: Mutant[] = [
  {
    name: 'any part of the phone app may be used',
    kind: 'unit',
    file: BUILD,
    find: '? found : refuse(file);',
    replace: '? found : found;',
    tests: BOUNDARY_TESTS,
  },
  {
    name: 'any package may be used',
    kind: 'unit',
    file: BUILD,
    find: '          if (!PACKAGES.includes(packageOf(path))) return refuse(path);\n',
    replace: '',
    tests: BOUNDARY_TESTS,
  },
  {
    name: 'the built file can be committed',
    kind: 'unit',
    file: '../../.gitignore',
    find: 'apps/api/src/central/app-rules.generated.mjs\n',
    replace: '',
    tests: BOUNDARY_TESTS,
  },
  {
    name: 'GitHub does not test the server when a rule of the app changes',
    kind: 'unit',
    file: '../../../.github/workflows/web-tests.yml',
    find: "      - 'src/domain/**'\n",
    replace: '',
    tests: BOUNDARY_TESTS,
  },
  {
    name: 'another version of a package than the phone app has',
    kind: 'unit',
    file: '../../package-lock.json',
    find: '    "apps/api/node_modules/@noble/ciphers": {\n      "version": "1.3.0"',
    replace: '    "apps/api/node_modules/@noble/ciphers": {\n      "version": "1.2.0"',
    tests: BOUNDARY_TESTS,
  },
  {
    name: 'missing rules are not explained',
    kind: 'unit',
    file: 'src/central/app-rules.ts',
    find: '    await access(file);\n',
    replace: '',
    tests: RULES_TESTS,
  },
  {
    name: 'half a change stays behind when it fails',
    kind: 'unit',
    file: PHONE,
    find: "db.exec('ROLLBACK');",
    replace: "db.exec('COMMIT');",
    tests: RULES_TESTS,
  },
  {
    name: 'links are checked before a migration turns that on',
    kind: 'unit',
    file: PHONE,
    find: 'enableForeignKeyConstraints: false',
    replace: 'enableForeignKeyConstraints: true',
    tests: RULES_TESTS,
  },
  {
    name: 'text in double quotes is refused',
    kind: 'unit',
    file: PHONE,
    find: 'enableDoubleQuotedStringLiterals: true',
    replace: 'enableDoubleQuotedStringLiterals: false',
    tests: RULES_TESTS,
  },
  {
    name: 'yes and no are not turned into 1 and 0',
    kind: 'unit',
    file: PHONE,
    find: "typeof value === 'boolean' ? Number(value) : ",
    replace: '',
    tests: RULES_TESTS,
  },
  {
    name: 'a damaged file is opened as an empty database',
    kind: 'unit',
    file: PHONE,
    find: '      db.close();\n      throw cause;\n',
    replace: '      void cause;\n',
    tests: RULES_TESTS,
  },
];

runMutants('central-rules', MUTANTS);
