import { DAY_SHORT } from './dates.js';

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function show(html) {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = html;
  document.body.append(dlg);
  dlg.showModal();
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => {
      const form = dlg.querySelector('form');
      resolve({ action: dlg.returnValue, data: form ? new FormData(form) : null });
      dlg.remove();
    }, { once: true });
  });
}

function field(f) {
  const value = esc(f.value ?? '');
  const attrs = `name="${f.name}" ${f.required ? 'required' : ''}`;
  if (f.type === 'select') {
    return `<label>${esc(f.label)}<select ${attrs}>${f.options.map(([v, text]) =>
      `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
  }
  if (f.type === 'checks') {
    return `<fieldset><legend>${esc(f.label)}</legend>${f.options.map(([v, text]) =>
      `<label class="check"><input type="checkbox" name="${f.name}" value="${esc(v)}" ${
        f.value.includes(v) ? 'checked' : ''}>${esc(text)}</label>`).join('')}</fieldset>`;
  }
  const limits = ['min', 'max', 'step', 'placeholder'].filter((k) => f[k] !== undefined)
    .map((k) => `${k}="${esc(f[k])}"`).join(' ');
  return `<label>${esc(f.label)}<input type="${f.type ?? 'text'}" ${attrs} ${limits} value="${value}"></label>`;
}

export const dayOptions = [1, 2, 3, 4, 5, 6, 0].map((d) => [String(d), DAY_SHORT[d]]);

// Devuelve { action, values } o null si se cancela.
export async function form(title, fields, { submit = 'Guardar', extra = [], note = '' } = {}) {
  const buttons = extra.map(([action, text, cls = '']) =>
    `<button value="${action}" class="${cls}" formnovalidate>${esc(text)}</button>`).join('');
  // El botón principal va primero en el DOM para que Enter lo active
  const { action, data } = await show(`<form method="dialog"><h2>${esc(title)}</h2>
    ${note ? `<p class="muted">${esc(note)}</p>` : ''}
    ${fields.map(field).join('')}
    <div class="actions"><button value="ok" class="primary">${esc(submit)}</button>${buttons}
    <button value="" formnovalidate>Cancelar</button></div></form>`);
  if (!action) return null;
  const values = {};
  for (const f of fields) {
    values[f.name] = f.type === 'checks' ? data.getAll(f.name) : String(data.get(f.name) ?? '').trim();
  }
  return { action, values };
}

export async function confirmBox(title, bodyHtml, ok = 'Aplicar') {
  const { action } = await show(`<form method="dialog"><h2>${esc(title)}</h2>${bodyHtml}
    <div class="actions"><button value="ok" class="primary">${esc(ok)}</button>
    <button value="">Cancelar</button></div></form>`);
  return action === 'ok';
}

export function toast(text, action) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    btn.onclick = () => { el.remove(); action.run(); };
    el.append(btn);
  }
  document.body.append(el);
  setTimeout(() => el.remove(), 6000);
}
