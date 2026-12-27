/**
 * Opens the browser's print window for one page. There the person chooses a
 * printer, or "Save as PDF". The page is put into a hidden frame that may not
 * run any program.
 */
export interface Page {
  html: string;
  /** The name the browser proposes for the PDF. */
  name: string;
  /** In points, for a receipt. A page without one says its own size. */
  width?: number;
  height?: number;
}

export async function printPage({ html, name, width, height }: Page): Promise<void> {
  const frame = document.createElement('iframe');
  frame.title = 'Print';
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.setAttribute('aria-hidden', 'true');
  // As wide as the paper, so that it is laid out in the same way before it is printed.
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: `${width ?? 595}pt`, height: `${height ?? 842}pt`, border: '0' });
  const size = width === undefined || height === undefined ? '' : `<style>@page{size:${width}pt ${height}pt;margin:0}</style>`;
  // Colours belong to the documents, so they are printed too.
  const own = `${size}<style>html{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style>`;
  frame.srcdoc = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${own}</head>`) : `${own}${html}`;
  document.body.append(frame);
  const pageTitle = document.title;
  try {
    await new Promise((loaded) => frame.addEventListener('load', loaded, { once: true }));
    const page = frame.contentWindow!;
    await page.document.fonts.ready;
    await Promise.all([...page.document.images].map((image) => image.decode().catch(() => undefined)));
    // Which of the two a browser takes for the name of the file differs.
    page.document.title = name;
    document.title = name;
    page.focus();
    const closed = new Promise((done) => page.addEventListener('afterprint', done, { once: true }));
    page.print();
    // In some browsers print() waits until the window is closed, in others it does not.
    await Promise.race([closed, new Promise((done) => setTimeout(done, 1_500))]);
  } finally {
    document.title = pageTitle;
    // Not at once: a browser may still be reading the page.
    setTimeout(() => frame.remove(), 60_000);
  }
}
