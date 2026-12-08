// Small DOM helpers for the SiteSpring workspace: element builder, dialogs, notices, and formatting. No framework.

// h('a', { href: '#/x', class: 'link', onclick: fn }, 'Text', childElement)
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  let deferredValue;
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'value') { deferredValue = value; continue; }
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'selected') el[key] = value;
      else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  if (deferredValue !== undefined) el.value = deferredValue;
  return el;
}

let toastTimer = 0;
export function toast(message, kind = 'ok') {
  const host = document.getElementById('toast');
  if (!host) return;
  host.className = `toast ${kind}`;
  host.textContent = message;
  host.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { host.hidden = true; }, 4500);
}

function openDialog(dialog) {
  document.body.append(dialog);
  dialog.showModal();
}

// Resolves true when confirmed, false when cancelled or closed. Never uses the browser's confirm() dialog.
export function askConfirm({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'dialog', 'aria-labelledby': 'dlg-title' },
      h('form', { method: 'dialog', class: 'dialog-body' },
        h('h2', { id: 'dlg-title', text: title }),
        message ? h('p', { text: message }) : null,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'ghost', text: 'Cancel', onclick: () => dialog.close('cancel') }),
          h('button', { type: 'submit', class: danger ? 'danger' : 'primary', value: 'ok', text: confirmLabel }))));
    dialog.addEventListener('close', () => {
      const ok = dialog.returnValue === 'ok';
      dialog.remove();
      resolve(ok);
    });
    openDialog(dialog);
  });
}

// Resolves the typed text, or null when cancelled.
export function askText({ title, label, value = '', max = 120, confirmLabel = 'Save' }) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', maxlength: String(max), value, required: true, 'aria-label': label });
    const dialog = h('dialog', { class: 'dialog', 'aria-labelledby': 'dlg-title' },
      h('form', { method: 'dialog', class: 'dialog-body' },
        h('h2', { id: 'dlg-title', text: title }),
        h('label', { class: 'field' }, h('span', { text: label }), input),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'ghost', text: 'Cancel', onclick: () => dialog.close('cancel') }),
          h('button', { type: 'submit', class: 'primary', value: 'ok', text: confirmLabel }))));
    dialog.addEventListener('close', () => {
      const result = dialog.returnValue === 'ok' ? input.value.trim() : '';
      dialog.remove();
      resolve(result || null);
    });
    openDialog(dialog);
    input.focus();
    input.select();
  });
}

export function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function fmtTime(date) {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export const STATUS_LABELS = {
  pending: 'Draft',
  active: 'In progress',
  review: 'In review',
  completed: 'Completed',
  on_hold: 'On hold',
  cancelled: 'Cancelled',
};

export function statusLabel(status) {
  return STATUS_LABELS[status] || status || 'Draft';
}

export function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  // Kept for a minute: a browser can start the download after the click returns, so revoking at once can cut it short.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function notice(title, message, action) {
  return h('section', { class: 'notice' },
    h('h1', { text: title }),
    message ? h('p', { text: message }) : null,
    action || null);
}

export function emptyState(message) {
  return h('div', { class: 'empty' }, h('p', { text: message }));
}

export function debounce(fn, ms) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
