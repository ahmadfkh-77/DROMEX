/**
 * On a phone the records are there in a moment. Here they come over the
 * internet. Until everything a click asked for has arrived, the page takes no
 * other click and no key. Otherwise a late answer would write over what
 * somebody typed meanwhile, and an impatient second click would do something on
 * a page that is about to change.
 */

/** A question this soon after a click was asked because of it. */
const AFTER_CLICK_MS = 500;
/** One answer often leads to the next question, so it waits this long for one. */
const NEXT_QUESTION_MS = 80;
/** Saved by itself while somebody writes or signs, and not to be waited for. */
const BY_ITSELF: ReadonlySet<string> = new Set(['LoadRepository.saveDraft']);

const STYLE = `
.dromex-waiting{position:fixed;inset:0;z-index:90000;display:none;align-items:flex-end;justify-content:center;cursor:progress;touch-action:none}
.dromex-waiting.on{display:flex}
.dromex-waiting p{margin:0 0 96px;padding:12px 20px;border-radius:999px;background:#173F67;color:#FFF;font:800 14px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;animation:dromex-waiting .2s .9s both}
@keyframes dromex-waiting{from{opacity:0}to{opacity:1}}`;

let lastClick = -Infinity;
let lastKey = -Infinity;
let open = 0;
let ending: ReturnType<typeof setTimeout> | undefined;
let cover: HTMLElement | undefined;

const isOn = () => cover?.classList.contains('on') === true;

function show(on: boolean): void {
  if (cover === undefined) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.append(style);
    cover = document.createElement('div');
    cover.className = 'dromex-waiting';
    cover.setAttribute('role', 'status');
    const words = document.createElement('p');
    words.textContent = 'Waiting for the server…';
    cover.append(words);
    document.body.append(cover);
  }
  cover.classList.toggle('on', on);
}

/** The page waits for this, whatever the reason was. */
export async function hold<Answer>(answer: Promise<Answer>): Promise<Answer> {
  open += 1;
  clearTimeout(ending);
  show(true);
  try {
    return await answer;
  } finally {
    open -= 1;
    if (open === 0) ending = setTimeout(() => show(false), NEXT_QUESTION_MS);
  }
}

/** The page waits for this when it was asked because of a click, and not while somebody types. */
export function holdAfterClick<Answer>(call: string, answer: Promise<Answer>): Promise<Answer> {
  const because = isOn() || (performance.now() - lastClick < AFTER_CLICK_MS && lastKey < lastClick);
  return because && !BY_ITSELF.has(call) ? hold(answer) : answer;
}

/** Signing in again and a question with buttons lie above the page, and can always be answered. */
const isAbove = (target: EventTarget | null) => target instanceof Element && target.closest('.sign, dialog') !== null;

const clicked = () => {
  lastClick = performance.now();
};
const typed = (event: Event) => {
  if (isOn() && !isAbove(event.target)) {
    event.preventDefault();
    event.stopPropagation();
  } else if (event.type === 'beforeinput') lastKey = performance.now();
};
window.addEventListener('click', clicked, true);
window.addEventListener('popstate', clicked, true);
window.addEventListener('keydown', typed, true);
window.addEventListener('beforeinput', typed, true);
