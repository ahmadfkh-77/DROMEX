/**
 * React Native's Alert. It is the question before something that cannot be
 * undone, so closing it in any other way than with a button never does it.
 */
type Button = { text?: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };

const STYLE = `
.dromex-alert{border:0;border-radius:19px;padding:22px;width:min(440px,calc(100vw - 32px));box-sizing:border-box;background:#FFF;color:#17212B;box-shadow:0 18px 60px rgba(8,45,97,.35);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.dromex-alert::backdrop{background:rgba(8,45,97,.55)}
.dromex-alert h2{margin:0 0 8px;font-size:19px;font-weight:900;color:#173F67}
.dromex-alert p{margin:0 0 18px;font-size:14px;line-height:21px;white-space:pre-line;overflow-wrap:anywhere}
.dromex-alert div{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end}
.dromex-alert button{min-height:46px;padding:0 18px;border-radius:13px;border:1px solid #DDD7CC;background:#FFF;color:#173F67;font:inherit;font-size:14px;font-weight:800;cursor:pointer}
.dromex-alert button.main{background:#173F67;border-color:#173F67;color:#FFF}
.dromex-alert button.destructive{background:#B3261E;border-color:#B3261E;color:#FFF}`;

let styled = false;

export function alert(title: string, message?: string, buttons?: Button[], options?: { onDismiss?: () => void }): void {
  if (!styled) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.append(style);
    styled = true;
  }
  const list: Button[] = buttons?.length ? buttons : [{ text: 'OK' }];
  const closing = list.find((button) => button.style === 'cancel') ?? (list.length === 1 ? list[0]! : { onPress: options?.onDismiss });

  const dialog = document.createElement('dialog');
  dialog.className = 'dromex-alert';
  const heading = document.createElement('h2');
  heading.id = `alert-${crypto.randomUUID()}`;
  heading.textContent = title;
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.append(heading);
  if (message) {
    const text = document.createElement('p');
    text.textContent = message;
    dialog.append(text);
  }
  const row = document.createElement('div');
  let pressed: Button = closing;
  for (const button of list) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = button.text ?? 'OK';
    element.className = button.style === 'destructive' ? 'destructive' : button.style === 'cancel' ? '' : 'main';
    element.addEventListener('click', () => {
      pressed = button;
      dialog.close();
    });
    row.append(element);
  }
  dialog.append(row);
  dialog.addEventListener('close', () => {
    dialog.remove();
    pressed.onPress?.();
  });
  document.body.append(dialog);
  dialog.showModal();
}
