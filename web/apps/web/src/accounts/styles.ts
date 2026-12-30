/**
 * Accounts screens (DEC-716, section 27), in the DROMEX "Foreman's Field
 * Ledger" system (DESIGN.md) and the approved mockup: Structural Navy for
 * structure, one Signal Orange action, Ledger Cream paper, and red only where
 * an action ends something. Every pairing here meets WCAG AA. No card carries
 * a line down one side.
 */
export const ACCOUNT_STYLES = `
  .accounts {
    --navy: #173f67;
    --navy-deep: #082d61;
    --orange: #c84b31;
    --orange-deep: #8e2e1b;
    --cream: #f5f2ec;
    --paper: #fffcf6;
    --surface: #ffffff;
    --ink: #17212b;
    --muted: #56626d;
    --line: #ddd7cc;
    --line-strong: #c9c1b3;
    --danger: #b3261e;
    --danger-deep: #8c1d17;
    --radius-control: 13px;
    --radius-panel: 16px;
    max-width: 72rem;
    margin: 0 auto;
    padding: 1.5rem 1rem 4rem;
    font-size: 1rem;
  }
  .accounts ::selection { background: rgba(200, 75, 49, 0.22); color: var(--ink); }
  .accounts h1 {
    font-size: 1.875rem;
    line-height: 1.15;
    font-weight: 850;
    letter-spacing: -0.01em;
    color: var(--navy);
    margin: 1rem 0 0.35rem;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }
  /* Headings take focus only to give screen readers context; they are not controls. */
  .accounts h1[tabindex='-1']:focus { outline: none; }
  /* A name keeps its own direction but lines up with the ledger column. */
  .accounts h1[dir='auto'], .accounts .row-name[dir='auto'] { text-align: left; }
  .accounts h2 {
    font-size: 1.1875rem;
    line-height: 1.25;
    font-weight: 850;
    color: var(--navy);
    margin: 0 0 0.25rem;
  }
  .accounts .lede { margin: 0; max-width: 40rem; color: var(--ink); }
  .accounts time { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .accounts bdi { unicode-bidi: isolate; }

  .accounts a:focus-visible,
  .accounts button:focus-visible,
  .accounts input:focus-visible,
  .accounts select:focus-visible,
  .accounts textarea:focus-visible {
    outline: 3px solid var(--orange);
    outline-offset: 2px;
  }

  .visually-hidden {
    position: absolute !important;
    width: 1px; height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* Live announcements read as one calm confirmation line; empty, it takes no space. */
  .accounts .live {
    margin: 1rem 0 0;
    padding: 0.75rem 1rem;
    border: 1px solid #b9d6c7;
    border-radius: var(--radius-control);
    background: #eef6f1;
    color: #1d5a3f;
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  .accounts .live:empty { padding: 0; border: 0; margin: 0; }

  .page-head { margin: 0 0 1.75rem; }
  .text-link {
    color: var(--navy);
    font-weight: 750;
    text-decoration: underline;
    text-underline-offset: 0.22em;
    text-decoration-thickness: 1px;
  }
  .text-link:hover { color: var(--navy-deep); text-decoration-thickness: 2px; }
  /* State pills: the state in words, with AA contrast on its own tint. */
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.2rem 0.65rem;
    border-radius: 999px;
    font-size: 0.8125rem;
    font-weight: 750;
    line-height: 1.4;
    white-space: nowrap;
    border: 1px solid transparent;
  }
  .badge-active { color: #1d5a3f; background: #e7f3ec; border-color: #b9d6c7; }
  .badge-waiting { color: #6e4a0c; background: #fbf1dc; border-color: #e6cf9f; }
  .badge-again { color: #6e4a0c; background: #fbf1dc; border-color: #e6cf9f; }
  .badge-ended { color: #55616c; background: #efebe3; border-color: var(--line); }
  .badge-expired, .badge-deactivated { color: var(--danger-deep); background: #fcefed; border-color: #ebb9b4; }

  /* Buttons: 48px controls (44px when small), one filled primary per view. */
  .button {
    font: inherit;
    font-weight: 800;
    font-size: 0.9375rem;
    min-height: 3rem;
    padding: 0.625rem 1rem;
    border-radius: var(--radius-control);
    border: 1px solid transparent;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    transition: background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out;
  }
  .button:disabled { cursor: not-allowed; background: #e4e0d8; color: #55616c; border-color: transparent; }
  .button-small { min-height: 2.75rem; padding: 0.5rem 0.875rem; font-size: 0.875rem; }
  .button-primary { background: var(--orange); color: #fff; }
  .button-primary:hover:not(:disabled) { background: var(--orange-deep); }
  .button-navy { background: var(--navy); color: #fff; }
  .button-navy:hover:not(:disabled) { background: var(--navy-deep); }
  .button-quiet { background: var(--surface); color: var(--navy); border-color: var(--line-strong); }
  .button-quiet:hover:not(:disabled) { background: #f4f1eb; border-color: var(--navy); }
  .button-danger { background: var(--danger); color: #fff; }
  .button-danger:hover:not(:disabled) { background: var(--danger-deep); }
  .button-danger-outline { background: var(--surface); color: var(--danger); border: 1.5px solid var(--danger); }
  .button-danger-outline:hover:not(:disabled) { background: #fcefed; }
  @media (prefers-reduced-motion: reduce) { .button { transition: none; } }

  .panel {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-panel);
    padding: 1.25rem;
    min-width: 0;
  }
  .panel > h2 { margin-bottom: 0.75rem; }
  .facts { margin: 0; display: grid; }
  .facts > div {
    display: grid;
    gap: 0.25rem;
    padding: 0.75rem 0;
    border-top: 1px solid var(--line);
  }
  .facts > div:first-child { border-top: 0; padding-top: 0; }
  @media (min-width: 40rem) {
    .facts > div { grid-template-columns: 11rem minmax(0, 1fr); gap: 1rem; }
  }
  .facts dt { font-size: 0.8125rem; font-weight: 800; color: var(--muted); }
  .facts dd { margin: 0; display: grid; gap: 0.35rem; justify-items: start; overflow-wrap: anywhere; }
  .fact-note { color: var(--muted); font-size: 0.875rem; }
  .fact-reason {
    padding: 0.5rem 0.75rem;
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 10px;
    max-width: 40rem;
  }

  /* Forms. */
  .field { display: grid; gap: 0.35rem; }
  .field label { font-weight: 750; font-size: 0.9375rem; }
  .field input,
  .field textarea {
    font: inherit;
    width: 100%;
    min-height: 3rem;
    padding: 0.625rem 0.8rem;
    border: 1px solid var(--line-strong);
    border-radius: 11px;
    background: #fcfbf8;
    color: var(--ink);
  }
  .field textarea { resize: vertical; min-height: 5.5rem; line-height: 1.45; }
  .field input[aria-invalid='true'],
  .field textarea[aria-invalid='true'] { border-color: var(--danger); border-width: 2px; }
  .field-hint, .field-count { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .field-count.over { color: var(--danger); font-weight: 750; }

  /* Notices. */
  .notice {
    margin: 0 0 1.25rem;
    padding: 0.875rem 1rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-control);
    background: var(--surface);
    display: grid;
    gap: 0.5rem;
    justify-items: start;
    overflow-wrap: anywhere;
  }
  .notice p { margin: 0; }
  .notice-title { font-weight: 800; }
  .notice-error { border-color: var(--danger); background: #fdf3f2; color: var(--ink); }

  .accounts .eyebrow { margin: 0; color: var(--orange-deep); font-size: 0.75rem; font-weight: 900; letter-spacing: 0.08em; text-transform: uppercase; }
  .accounts h1 { margin-top: 0.2rem; }
  .accounts .page-head { margin: 0.5rem 0 0; }
  .accounts h3 { font-size: 0.9375rem; font-weight: 850; margin: 0; }
  .accounts p { margin: 0; }
  .stack { display: grid; gap: 0.875rem; grid-template-columns: minmax(0, 1fr); }
  .bar { display: flex; flex-wrap: wrap; gap: 0.625rem; align-items: center; }
  .help { color: var(--muted); font-size: 0.875rem; font-weight: 400; display: block; }
  .plain { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.375rem; overflow-wrap: anywhere; }
  .history li { border-bottom: 1px solid #efe9de; padding-bottom: 0.4rem; }
  .text-button {
    justify-self: start; min-height: 2.75rem; display: inline-flex; align-items: center; padding: 0; border: 0; background: none;
    font: inherit; font-weight: 850; color: var(--navy); text-decoration: underline; text-underline-offset: 0.2em; cursor: pointer; overflow-wrap: anywhere;
  }
  .filter[aria-pressed='true'] { border-color: var(--navy); }
  .people { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  .person {
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.375rem 0.875rem; min-height: 4rem;
    padding: 0.75rem 1rem; background: var(--surface); border: 1px solid var(--line); border-radius: 14px; color: inherit; text-decoration: none;
  }
  a.person:hover { border-color: var(--navy); }
  .person-main { flex: 1 1 12rem; min-width: 0; overflow-wrap: anywhere; }
  .person b { display: block; }
  .person b[dir='auto'] { text-align: left; }
  .earlier { flex: 1 1 100%; min-width: 0; border-top: 1px solid var(--line); margin-top: 0.25rem; }
  .earlier summary { min-height: 2.75rem; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; font-weight: 750; font-size: 0.9rem; color: var(--navy); cursor: pointer; }
  .earlier summary::-webkit-details-marker { display: none; }
  .earlier summary::after { content: '+'; font-size: 1.25rem; }
  .earlier[open] summary::after { content: '\\2212'; }
  .earlier summary:focus-visible { outline: 3px solid var(--orange); outline-offset: 2px; border-radius: 8px; }
  .earlier ul { padding-bottom: 0.4rem; font-size: 0.875rem; color: var(--muted); }
  fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
  legend { font-weight: 850; padding: 0; margin-bottom: 0.25rem; }
  .choice { display: flex; gap: 0.55rem; align-items: center; min-height: 2.75rem; }
  .choice input { width: 1.2rem; height: 1.2rem; flex: none; accent-color: var(--navy); }
  .field-error { color: var(--danger-deep); font-weight: 750; font-size: 0.875rem; }
  .notice-warn { background: #fff3d8; color: #714a08; border-color: #e3c681; font-weight: 650; }
  .notice-info { background: #e8eff6; color: var(--navy); border-color: #bcd0e2; font-weight: 650; }
  .notice .button { justify-self: start; }
  .one-time {
    font-family: ui-monospace, Consolas, 'Courier New', monospace; font-size: clamp(0.9rem, 4.4vw, 1.6rem); font-weight: 700;
    background: #fcfbf8; border: 2px solid var(--navy); border-radius: var(--radius-control); padding: 1rem 0.25rem; text-align: center; overflow-wrap: anywhere;
  }
  .area-row {
    display: grid; grid-template-columns: 12rem minmax(0, 1fr); gap: 0.625rem; align-items: center;
    background: var(--surface); border: 1px solid var(--line); border-radius: 13px; padding: 0.4rem 0.875rem;
  }
  .ticks { display: flex; flex-wrap: wrap; gap: 0 1.125rem; }
  .ticks .choice { min-height: 2.5rem; }
  .choice.changed { background: #fff3d8; border-radius: 8px; padding: 0 0.45rem; margin: 0 -0.45rem; }
  .area-fold { background: var(--surface); border: 1px solid var(--line); border-radius: 13px; padding: 0 0.875rem; }
  .area-fold summary { min-height: 3.125rem; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; font-weight: 850; cursor: pointer; }
  .area-fold summary span:first-child { flex: 1; }
  .area-fold summary::after { content: '+'; font-size: 1.25rem; color: var(--navy); }
  .area-fold[open] summary::after { content: '\\2212'; }
  .area-fold .ticks { flex-direction: column; padding-bottom: 0.5rem; }
  .area-fold .ticks .choice { min-height: 2.75rem; }
  .owner-only { background: var(--navy); color: #fff8ed; border-radius: var(--radius-panel); padding: 1rem; display: grid; gap: 0.25rem; }
  .accounts .owner-only h3 { color: inherit; }
  .save-bar {
    position: sticky; bottom: 0; background: var(--surface); border: 1px solid var(--navy); border-radius: 14px; padding: 0.7rem 0.875rem;
    display: flex; flex-wrap: wrap; gap: 0.625rem; justify-content: space-between; align-items: center;
  }
  /* The activity log: one line for each thing that happened, under its day. */
  .log-page { container-type: inline-size; }
  .log-filters { display: grid; gap: 0.875rem; padding: 1rem; }
  .log-fields { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr; gap: 0.75rem; }
  .log-fields label { display: grid; gap: 0.3rem; font-weight: 750; font-size: 0.875rem; min-width: 0; }
  .log-fields input, .log-fields select {
    font: inherit; font-size: 1rem; font-weight: 400; color: var(--ink); width: 100%; min-width: 0; min-height: 3rem; padding: 0 0.75rem;
    border: 1px solid var(--line-strong); border-radius: 11px; background: #fcfbf8;
  }
  .log-fields input::placeholder { color: #5f6a74; opacity: 1; }
  .log-kinds { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .log-kinds button {
    font: inherit; font-weight: 800; font-size: 0.875rem; min-height: 2.75rem; padding: 0 0.875rem; border-radius: var(--radius-control);
    border: 1px solid var(--line-strong); background: var(--surface); color: var(--navy); cursor: pointer;
  }
  .log-kinds button:hover { border-color: var(--navy); }
  .log-kinds button[aria-pressed='true'] { background: var(--navy); border-color: var(--navy); color: #fff; }
  .accounts .log { padding: 0; }
  .log[aria-busy='true'] section { opacity: 0.55; }
  .accounts .log h2 { margin: 0; padding: 0.875rem 1.125rem 0.5rem; font-size: 1.0625rem; border-top: 1px solid var(--line); }
  .accounts .log section:first-child h2 { border-top: 0; }
  .log ul { list-style: none; margin: 0; padding: 0; }
  .log-line { border-top: 1px solid #efe9de; }
  .log-line > button {
    font: inherit; color: inherit; text-align: left; width: 100%; background: none; border: 0; cursor: pointer; display: grid;
    grid-template-columns: 3.25rem 6.5rem minmax(0, 1fr) 13.125rem 1.125rem; gap: 0.75rem; align-items: center; padding: 0.6875rem 1.125rem; min-height: 3.75rem;
  }
  .log-line > button:hover { background: #faf8f4; }
  .accounts .log-line > button:focus-visible { outline-offset: -3px; }
  .log-line time { font-weight: 750; }
  .log-what, .log-who { min-width: 0; overflow-wrap: anywhere; }
  .log-what b { font-weight: 800; }
  .log-what small, .log-who small { display: block; font-size: 0.875rem; color: var(--muted); }
  .log-who { font-size: 0.9375rem; }
  .log-arrow {
    color: var(--navy); width: 9px; height: 9px; border-right: 2.5px solid; border-top: 2.5px solid; transform: rotate(45deg); justify-self: center;
    transition: transform 150ms ease-out;
  }
  [aria-expanded='true'] > .log-arrow { transform: rotate(135deg); }
  @media (prefers-reduced-motion: reduce) { .log-arrow { transition: none; } }
  .log-tag { justify-self: start; padding: 0.2rem 0.625rem; border-radius: 999px; border: 1px solid; font-size: 0.8125rem; font-weight: 750; white-space: nowrap; }
  .log-good { color: #1d5a3f; background: #e7f3ec; border-color: #b9d6c7; }
  .log-edit { color: #6e4a0c; background: #fbf1dc; border-color: #e6cf9f; }
  .log-stop { color: var(--danger-deep); background: #fcefed; border-color: #ebb9b4; }
  .log-calm { color: #46525d; background: #efebe3; border-color: var(--line); }
  .log-sign {
    display: table; margin-top: 0.25rem; padding: 1px 0.5625rem; border-radius: 999px; border: 1px solid #e3c681; background: #fff3d8; color: #714a08;
    font-size: 0.8125rem; font-weight: 700;
  }
  .log-more { margin: 0 1.125rem 1rem; background: var(--cream); border: 1px solid var(--line); border-radius: var(--radius-control); padding: 0.875rem 1rem; display: grid; gap: 0.75rem; }
  .log-more dl { margin: 0; display: grid; gap: 0.3rem; font-size: 0.9375rem; }
  .log-more dl > div { display: grid; grid-template-columns: 11rem minmax(0, 1fr); gap: 1.125rem; }
  .log-more dt { font-weight: 800; color: var(--muted); font-size: 0.875rem; }
  .log-more dd { margin: 0; overflow-wrap: anywhere; white-space: pre-line; }
  .log-more table { border-collapse: collapse; width: 100%; max-width: 38.75rem; background: var(--surface); font-size: 0.9375rem; table-layout: fixed; }
  .log-more th, .log-more td { border: 1px solid var(--line); padding: 0.45rem 0.625rem; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  .log-more th { background: #e8eff6; color: var(--navy); font-size: 0.875rem; }
  .log-was { color: var(--muted); }
  .log-is { font-weight: 800; }
  .log-foot { padding: 0.875rem 1.125rem; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 0.75rem; justify-content: space-between; align-items: center; min-height: 4.75rem; }
  .accounts .log-none { padding: 1.375rem 1.125rem; }
  /* By the room beside the menu, not by the window: a tablet has a menu and little room. */
  @container (max-width: 44rem) {
    .log-fields { grid-template-columns: 1fr 1fr; }
    .log-fields label:first-child, .log-fields label:last-child { grid-column: 1 / -1; }
    .log-line > button { grid-template-columns: auto minmax(0, 1fr) 1.125rem; gap: 0.3rem 0.625rem; padding: 0.75rem 0.875rem; }
    .log-tag { grid-column: 2; }
    .log-arrow { grid-column: 3; grid-row: 1; }
    .log-what, .log-who { grid-column: 1 / -1; }
    .log-who small { display: inline; margin-left: 0.3em; }
    .log-who small::before { content: '\\00b7  '; }
    .accounts .log h2 { padding: 0.875rem 0.875rem 0.5rem; }
    .log-more { margin: 0 0.875rem 0.875rem; padding: 0.75rem; }
    .log-more dl > div { grid-template-columns: minmax(0, 1fr); gap: 0; }
    .log-more dl { gap: 0.5rem; }
    .log-foot, .accounts .log-none { padding-left: 0.875rem; padding-right: 0.875rem; }
  }

  /* The menu between the Owner's pages: a column beside the page, a bar under it on a phone. */
  .owner-columns { max-width: 85rem; display: grid; grid-template-columns: 12.5rem minmax(0, 1fr); gap: 0 1.75rem; align-items: start; }
  .owner-columns > main { max-width: 72rem; min-width: 0; }
  .owner-menu { display: grid; gap: 0.25rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-panel); padding: 0.75rem; }
  .owner-menu a {
    min-height: 2.75rem; display: flex; align-items: center; padding: 0 0.75rem; border: 1px solid transparent; border-radius: 11px;
    color: var(--muted); font-weight: 800; text-decoration: none;
  }
  .owner-menu a:hover { color: var(--navy); }
  .owner-menu a[aria-current] { background: #e8eff6; border-color: var(--navy); color: var(--navy); }
  @media (max-width: 47.5em) {
    .owner-columns { grid-template-columns: minmax(0, 1fr); gap: 1.5rem 0; }
    .owner-menu { order: 1; display: flex; padding: 0.25rem; }
    .owner-menu a { flex: 1; justify-content: center; text-align: center; padding: 0 0.25rem; font-size: 0.8125rem; min-height: 3.5rem; }
    .owner-menu a[aria-current] { background: none; border-color: transparent; color: var(--orange-deep); text-decoration: underline; text-decoration-thickness: 3px; text-underline-offset: 6px; }
    .stack > .bar > .button:not(.filter) { flex: 1 1 100%; }
    .save-bar .bar { flex: 1 1 100%; flex-wrap: nowrap; }
    .save-bar .button { flex: 1 1 0; }
  }
`;
