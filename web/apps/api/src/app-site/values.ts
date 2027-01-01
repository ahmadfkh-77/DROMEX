/**
 * What a screen gives to a call, on its way from the browser to the server as
 * text. JSON has no word for something that was left out, nor for a number that
 * is none, and writes null for both. A wrong number would then arrive as
 * "nothing entered", and be saved instead of refused by the rules of the app.
 */
const LEFT_OUT = 'dromexLeftOut';
const NUMBER = 'dromexNumber';
const WRONG_NUMBERS: ReadonlyMap<unknown, number> = new Map([
  ['NaN', Number.NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
]);

/** In the browser, before it is sent. */
export function packed(args: readonly unknown[]): unknown[] {
  const mark = (_name: string, value: unknown) => (typeof value === 'number' && !Number.isFinite(value) ? { [NUMBER]: String(value) } : value);
  return args.map((arg) => {
    const text = JSON.stringify(arg, mark) as string | undefined;
    return text === undefined ? { [LEFT_OUT]: true } : (JSON.parse(text) as unknown);
  });
}

type Place = Record<string, unknown>;
const isPlace = (value: unknown): value is Place => typeof value === 'object' && value !== null;
/** What stands under this name, when there is nothing else. */
const marked = (value: unknown, name: string) => (isPlace(value) && Object.keys(value).length === 1 && Object.hasOwn(value, name) ? value[name] : undefined);

/** On the server, after it was read. Without a call in a call, so that no text can be nested too deep for it. */
export function unpacked(args: readonly unknown[]): unknown[] {
  const list = args.map((arg) => (marked(arg, LEFT_OUT) === true ? undefined : arg));
  const open: Place[] = [list as unknown as Place];
  for (let place = open.pop(); place !== undefined; place = open.pop())
    for (const [name, value] of Object.entries(place)) {
      const number = WRONG_NUMBERS.get(marked(value, NUMBER));
      if (number !== undefined) place[name] = number;
      else if (isPlace(value)) open.push(value);
    }
  return list;
}
