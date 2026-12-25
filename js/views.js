// Cada vista recibe el contexto y devuelve HTML. Las acciones van en data-do.
import { esc } from './dialogs.js';
import {
  addDays, dateRange, weekStart, weekday, toHHMM, formatDate, daysBetween, DAY_NAMES, DAY_SHORT,
} from './dates.js';
import { isDone, freeMinutes, goalForecast, streak, taskRemaining, modeFor } from './scheduler.js';

const MODES = { normal: 'Normal', trabajo: 'Trabajo', clases: 'Clases' };
// Cada quien puede poner sus propios nombres en settings.labels
export const modeNames = (state) => ({ ...MODES, ...state.settings.labels?.modes });
export const shiftLabel = (state) => state.settings.labels?.shift ?? 'Turno temprano';
export const PRIORITY = { 3: 'Alta', 2: 'Media', 1: 'Baja' };
const WORK = ['habito', 'tarea', 'evento'];

const hours = (min) => `${Math.round(min / 6) / 10} h`;
const btn = (act, text, data = {}, cls = '') =>
  `<button type="button" class="${cls}" data-do="${act}" ${Object.entries(data)
    .map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${text}</button>`;

export function meter(label, value, total, text) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return `<div class="meter"><div class="meter-head"><span>${esc(label)}</span><span>${esc(text)}</span></div>
    <div class="track" role="meter" aria-label="${esc(label)}" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
    <div class="fill" style="width:${pct}%"></div></div></div>`;
}

export function priorities(day) {
  const seen = new Set();
  return day.blocks
    .filter((b) => WORK.includes(b.kind) && !b.optional && b.category !== 'lectura')
    .sort((a, b) => (b.kind === 'tarea' && b.priority === 3 ? 9 : b.rank ?? 2)
      - (a.kind === 'tarea' && a.priority === 3 ? 9 : a.rank ?? 2) || a.start - b.start)
    .filter((b) => !seen.has(b.title) && seen.add(b.title))
    .slice(0, 3);
}

function blockRow(b, { date, today, now }) {
  const current = date === today && !b.status && now >= b.start && now < b.start + b.duration;
  const statusText = { done: 'Hecho', partial: `Parcial ${b.minutes} min`, missed: 'No hecho' }[b.status];
  const info = [b.detail, statusText, b.reason, b.optional && 'Opcional', b.extra && 'Reposición']
    .filter(Boolean).map(esc).join(' · ');
  const mark = (status, icon, label) => `<button type="button" data-do="mark" data-key="${esc(b.key)}"
    data-status="${status}" aria-label="${label}" title="${label}" aria-pressed="${b.status === status}">${icon}</button>`;
  return `<li class="block cat-${esc(b.category)} ${b.status ?? ''} ${current ? 'current' : ''} ${b.optional ? 'optional' : ''}">
    <time>${toHHMM(b.start)}<small>${toHHMM(b.start + b.duration)}</small></time>
    <button type="button" class="block-main" data-do="editBlock" data-key="${esc(b.key)}">
      <strong>${esc(b.title)}</strong>${info ? `<span>${info}</span>` : ''}</button>
    <div class="marks">
      ${date <= today ? mark('done', '✓', 'Hecho') + mark('partial', '½', 'Parcial') + mark('missed', '✗', 'No hecho') : ''}
      ${date === today && WORK.includes(b.kind) && !isDone(b) ? btn('focus', '▶', { key: b.key, 'aria-label': 'Enfocar', title: 'Enfocar' }) : ''}
    </div></li>`;
}

export function today(ctx) {
  const { state, plan, date } = ctx;
  const day = plan.days[date];
  const work = day.blocks.filter((b) => WORK.includes(b.kind) && !b.optional);
  const planned = work.reduce((n, b) => n + b.duration, 0);
  const done = work.filter(isDone).reduce((n, b) => n + Math.min(b.minutes, b.duration), 0);
  const free = freeMinutes(day);
  const alerts = [
    ...day.conflicts,
    ...day.dropped.map((d) => `No cupo hoy: ${d.title}`),
    ...(weekday(date) !== 0 && free < 60 ? [`Día sobrecargado: solo ${free} min libres`] : []),
    ...plan.warnings.map((w) => w.text),
  ];
  const isToday = date === ctx.today;
  return `<header class="day-head">
      ${btn('shiftDate', '‹', { days: -1, 'aria-label': 'Día anterior' })}
      <div><h1>${DAY_NAMES[weekday(date)]} ${formatDate(date)}</h1>
      <p class="muted">${isToday ? 'Hoy · ' : ''}${esc(modeNames(state)[day.mode])}${day.light ? ' · Día mínimo' : ''}</p></div>
      ${btn('shiftDate', '›', { days: 1, 'aria-label': 'Día siguiente' })}
    </header>
    <div class="quick">
      ${btn('event', 'Salió un plan')}
      ${btn('task', '+ Pendiente')}
      ${date >= ctx.today ? btn('shift', esc(shiftLabel(state)), {}, state.overrides[date]?.shift ? 'on' : '') : ''}
      ${isToday ? btn('late', 'Voy tarde') : ''}
      ${date >= ctx.today ? btn('light', 'Día mínimo', {}, day.light ? 'on' : '') : ''}
      ${isToday ? '' : btn('goToday', 'Ir a hoy')}
    </div>
    ${meter('Avance del día', done, planned, `${hours(done)} de ${hours(planned)}`)}
    ${priorities(day).length ? `<section class="card"><h2>Prioridades</h2><ol>${priorities(day)
      .map((b) => `<li class="${b.status ?? ''}">${esc(b.title)}${b.detail ? ` <span class="muted">· ${esc(b.detail)}</span>` : ''}</li>`).join('')}</ol></section>` : ''}
    ${alerts.length ? `<section class="card alert"><h2>Atención</h2><ul>${alerts.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></section>` : ''}
    <ul class="timeline">${day.blocks.map((b) => blockRow(b, ctx)).join('')}</ul>`;
}

export function week(ctx) {
  const { plan, date } = ctx;
  const monday = weekStart(date);
  const days = dateRange(monday, addDays(monday, 6));
  return `<header class="day-head">
      ${btn('shiftDate', '‹', { days: -7, 'aria-label': 'Semana anterior' })}
      <div><h1>${formatDate(monday)} – ${formatDate(days[6])}</h1></div>
      ${btn('shiftDate', '›', { days: 7, 'aria-label': 'Semana siguiente' })}
    </header>
    <div class="quick">${btn('print', 'Imprimir / PDF')}${btn('calendar', 'Enviar avisos a Calendar')}</div>
    <div class="week">${days.map((d) => `<section class="card ${d === ctx.today ? 'is-today' : ''}">
      <h2>${btn('openDay', `${DAY_SHORT[weekday(d)]} ${formatDate(d)}`, { date: d }, 'link')}</h2>
      <ul>${plan.days[d].blocks.map((b) => `<li class="mini cat-${esc(b.category)} ${b.status ?? ''} ${b.optional ? 'optional' : ''}">
        <time>${toHHMM(b.start)}</time> ${esc(b.title)}</li>`).join('')}</ul></section>`).join('')}</div>`;
}

export function printSheet(ctx) {
  const monday = weekStart(ctx.date);
  const days = dateRange(monday, addDays(monday, 6));
  return `<header><h1>Plan semanal</h1><p>${formatDate(monday)} – ${formatDate(days[6])} · ${esc(modeNames(ctx.state)[modeFor(ctx.state, monday)])}</p></header>
    <table><thead><tr>${days.map((d) => `<th>${DAY_NAMES[weekday(d)]}<small>${formatDate(d)}</small></th>`).join('')}</tr></thead>
    <tbody><tr>${days.map((d) => `<td>${ctx.plan.days[d].blocks.map((b) => `<div class="p cat-${esc(b.category)}">
      <b>${toHHMM(b.start)}–${toHHMM(b.start + b.duration)}</b>${esc(b.title)}${b.optional ? ' (opcional)' : ''}</div>`).join('')}</td>`).join('')}</tr></tbody></table>
    <footer>Objetivos de la semana: ${ctx.state.goals.filter((g) => g.status === 'active').map((g) => esc(g.name)).join(' · ')}
    <span>Notas: ______________________________________</span></footer>`;
}

export function tasks(ctx) {
  const { state, plan } = ctx;
  const nextSlot = (id) => {
    for (const [d, day] of Object.entries(plan.days)) {
      const b = d >= ctx.today && day.blocks.find((x) => x.taskId === id && !x.status);
      if (b) return `${DAY_SHORT[weekday(d)]} ${formatDate(d)} ${toHHMM(b.start)}`;
    }
    return 'Sin espacio';
  };
  const open = state.tasks.filter((t) => taskRemaining(state, t) > 0)
    .sort((a, b) => b.priority - a.priority || (a.due || '9999').localeCompare(b.due || '9999'));
  const closed = state.tasks.filter((t) => !open.includes(t));
  const upcoming = state.events.filter((e) => e.date >= ctx.today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  const row = (t, done) => `<li class="row">
    ${btn('toggleTask', done ? '↺' : '✓', { id: t.id, 'aria-label': done ? 'Reabrir' : 'Completar' })}
    <div><strong>${esc(t.title)}</strong><span class="muted">${done ? 'Completado' : `${PRIORITY[t.priority]} · ${taskRemaining(state, t)} min
      ${t.due ? ` · límite ${formatDate(t.due)}` : ''} · ${nextSlot(t.id)}`}</span></div>
    ${btn('task', 'Editar', { id: t.id })}</li>`;
  return `<h1>Pendientes</h1><div class="quick">${btn('task', '+ Pendiente', {}, 'primary')}${btn('event', '+ Cita o salida')}</div>
    <section class="card"><ul class="list">${open.map((t) => row(t, false)).join('') || '<li class="muted">Nada pendiente.</li>'}</ul></section>
    <section class="card"><h2>Citas próximas</h2><ul class="list">${upcoming.map((e) => `<li class="row"><div><strong>${esc(e.title)}</strong>
      <span class="muted">${formatDate(e.date)} · ${toHHMM(e.start)} · ${e.duration} min</span></div>
      ${btn('deleteEvent', 'Quitar', { id: e.id })}</li>`).join('') || '<li class="muted">Sin citas.</li>'}</ul></section>
    ${closed.length ? `<details class="card"><summary>Completados (${closed.length})</summary><ul class="list">${closed.map((t) => row(t, true)).join('')}</ul></details>` : ''}`;
}

export function goals(ctx) {
  const { state, plan } = ctx;
  const active = state.goals.filter((g) => g.status === 'active');
  const queued = state.goals.filter((g) => g.status === 'queued');
  const done = state.goals.filter((g) => g.status === 'done');
  const card = (g) => {
    const f = goalForecast(state, g, plan, ctx.today);
    const left = g.targetDate ? daysBetween(ctx.today, g.targetDate) : null;
    const forecast = !g.targetDate ? '' : left < 0 ? 'La fecha objetivo ya pasó.'
      : f.ok ? `Llegas: ${Math.round(f.planned)} h planeadas para ${f.remaining} h pendientes.`
        : `⚠ No llegas: faltan ${Math.ceil(f.remaining - f.planned)} h antes del ${formatDate(g.targetDate)}.`;
    return `<section class="card"><h2>${esc(g.name)}</h2>
      ${meter('Avance', f.total - f.remaining, f.total, `${f.total - f.remaining} de ${f.total} h`)}
      <p class="${f.ok ? 'muted' : 'warn'}">${forecast}</p>
      <ul class="list">${g.steps.map((s) => `<li class="row"><label class="check">
        <input type="checkbox" data-do="step" data-goal="${esc(g.id)}" data-id="${esc(s.id)}" ${s.done ? 'checked' : ''}>
        ${esc(s.title)} <span class="muted">${s.hours} h</span></label>${btn('editStep', '⋯', { goal: g.id, id: s.id, 'aria-label': 'Editar tema' })}</li>`).join('')}</ul>
      <div class="quick">${btn('editStep', '+ Tema', { goal: g.id })}${btn('goal', 'Editar', { id: g.id })}
      ${btn('finishGoal', 'Completar meta', { id: g.id })}</div></section>`;
  };
  return `<h1>Metas</h1>${active.map(card).join('') || '<p class="muted">Sin metas activas.</p>'}
    <section class="card"><h2>Quiero aprender</h2><p class="muted">No entra al horario hasta que la actives (máximo 2 activas).</p>
    <ul class="list">${queued.map((g) => `<li class="row"><div><strong>${esc(g.name)}</strong></div>
      ${btn('activateGoal', 'Activar', { id: g.id })}${btn('deleteGoal', 'Quitar', { id: g.id })}</li>`).join('')}</ul>
    <div class="quick">${btn('goal', '+ Idea')}</div></section>
    ${done.length ? `<details class="card"><summary>Logradas (${done.length})</summary><ul>${done.map((g) => `<li>${esc(g.name)}</li>`).join('')}</ul></details>` : ''}`;
}

// Última versión de cada hábito (las anteriores son historial)
export const latestHabits = (state) => [...new Map(state.habits.map((h) => [h.id, h])).values()];

export function habits(ctx) {
  const { state } = ctx;
  const all = latestHabits(state);
  const row = (h) => `<li class="row cat-${esc(h.category)} stripe"><div><strong>${esc(h.title)}</strong>
    <span class="muted">${[1, 2, 3, 4, 5, 6, 0].filter((d) => h.days.includes(d)).map((d) => DAY_SHORT[d]).join(' ')}
    · ${h.slots.map(toHHMM).join(' y ')} · ${h.duration} min · prioridad ${h.rank}
    ${h.modes ? ` · ${h.modes.map((m) => esc(modeNames(state)[m])).join(', ')}` : ''}${h.paused ? ' · En pausa' : ''}</span></div>
    ${h.archived ? btn('resumeHabit', 'Restaurar', { id: h.id }) : `${btn('habit', 'Editar', { id: h.id })}
    ${h.paused ? btn('resumeHabit', 'Reanudar', { id: h.id }) : btn('pauseHabit', 'Pausar', { id: h.id })}`}</li>`;
  const archived = all.filter((h) => h.archived);
  return `<h1>Hábitos</h1><div class="quick">${btn('habit', '+ Hábito', {}, 'primary')}</div>
    <p class="muted">Si el día no alcanza, se sacrifica primero el número de prioridad más bajo.</p>
    <section class="card"><ul class="list">${all.filter((h) => !h.archived).sort((a, b) => b.rank - a.rank).map(row).join('')}</ul></section>
    ${archived.length ? `<details class="card"><summary>Archivados (${archived.length})</summary><ul class="list">${archived.map(row).join('')}</ul></details>` : ''}`;
}

function weekStats(ctx, monday) {
  const byTitle = new Map();
  for (const d of dateRange(monday, addDays(monday, 6))) {
    for (const b of ctx.plan.days[d].blocks) {
      if (!WORK.includes(b.kind) || b.optional) continue;
      const name = b.kind === 'habito' ? b.title : b.kind === 'tarea' ? 'Pendientes' : 'Citas y salidas';
      const s = byTitle.get(name) ?? { planned: 0, done: 0, due: 0 };
      s.planned += b.duration;
      if (isDone(b)) s.done += b.minutes;
      if (d < ctx.today || b.status) s.due += b.duration;
      byTitle.set(name, s);
    }
  }
  return byTitle;
}

export function progress(ctx) {
  const { state, plan } = ctx;
  const monday = weekStart(ctx.today);
  const stats = weekStats(ctx, monday);
  const weekly = latestHabits(state).filter((h) => h.weeklyTarget && !h.archived && !h.paused);
  const count = (h) => dateRange(monday, addDays(monday, 6))
    .filter((d) => plan.days[d].blocks.some((b) => b.habitId === h.id && isDone(b))).length;
  const tips = [...stats].filter(([, s]) => s.due >= 60 && s.done / s.due < 0.6)
    .map(([name, s]) => `${name}: cumpliste ${Math.round((s.done / s.due) * 100)} %. Prueba bloques más cortos u otra hora.`);
  const finished = state.tasks.filter((t) => t.done);
  const logged = (t) => Object.values(state.log).flatMap(Object.values)
    .filter((b) => b.taskId === t.id && isDone(b)).reduce((n, b) => n + b.minutes, 0);
  const sample = finished.filter((t) => logged(t) > 0);
  const factor = sample.length
    ? sample.reduce((n, t) => n + logged(t), 0) / sample.reduce((n, t) => n + t.duration, 0) : null;
  const streaks = latestHabits(state).filter((h) => !h.archived && !h.paused)
    .map((h) => [h.title, streak(state, h.id, ctx.today)]);
  return `<section class="card"><h2>Esta semana: hecho vs planeado</h2>
      ${[...stats].map(([name, s]) => meter(name, s.done, s.planned, `${hours(s.done)} de ${hours(s.planned)}`)).join('')}</section>
    <section class="card"><h2>Sesiones por semana</h2>
      ${weekly.map((h) => meter(h.title, count(h), h.weeklyTarget, `${count(h)} de ${h.weeklyTarget} (mínimo ${h.weeklyMin})`)).join('')}</section>
    <section class="card"><h2>Rachas</h2><ul class="list">${streaks.map(([t, n]) => `<li class="row"><div>${esc(t)}</div><strong>${n} ${n === 1 ? 'día' : 'días'}</strong></li>`).join('')}</ul></section>
    <section class="card"><h2>Revisión semanal</h2><ul>${tips.map((t) => `<li>${esc(t)}</li>`).join('') || '<li class="muted">Marca tus bloques para recibir sugerencias.</li>'}
      ${factor ? `<li>Tus pendientes toman ${factor.toFixed(1)}× lo estimado.</li>` : ''}</ul></section>`;
}

export function settings(ctx) {
  const { state, sync } = ctx;
  const mode = modeFor(state, ctx.today);
  const names = modeNames(state);
  const next = state.settings.modeSchedule.find((m) => m.from > ctx.today);
  const free = state.settings.protected.find((p) => !p.days.includes(0));
  const tw = state.settings.taskWindow;
  return `<section class="card"><h2>Modo de rutina</h2><div class="quick">${Object.entries(names)
      .map(([id, name]) => btn('mode', esc(name), { mode: id }, id === mode ? 'on' : '')).join('')}</div>
      ${next ? `<p class="muted">${esc(names[next.mode])} se activa solo el ${formatDate(next.from)}.</p>` : ''}</section>
    <section class="card"><h2>Horario fijo (clases, comidas, rutina)</h2><ul class="list">${[...state.routine]
      .sort((a, b) => a.start - b.start).map((r) => `<li class="row"><div><strong>${esc(r.title)}</strong>
      <span class="muted">${toHHMM(r.start)} · ${r.duration} min · ${r.days.map((d) => DAY_SHORT[d]).join(' ')}${r.modes ? ` · ${r.modes.map((m) => esc(names[m])).join(', ')}` : ''}</span></div>
      ${btn('routine', 'Editar', { id: r.id })}</li>`).join('')}</ul>
      <div class="quick">${btn('routine', '+ Clase o bloque fijo')}</div></section>
    <section class="card"><h2>Tiempo libre y pendientes</h2>
      <p class="muted">Tarde libre: ${free ? `${DAY_NAMES[free.days[0]]} desde ${toHHMM(free.start)}` : 'ninguna'} · domingo libre ·
      pendientes de ${toHHMM(tw.start)} a ${toHHMM(tw.end)}.</p><div class="quick">${btn('freeTime', 'Cambiar')}</div></section>
    <section class="card"><h2>Google (Sheets y Calendar)</h2>
      <p class="muted">${sync.url ? 'Conectado. Se sincroniza al abrir y después de cada cambio.' : 'Sin configurar: los datos solo viven en este dispositivo.'}</p>
      <div class="quick">${btn('syncConfig', 'Configurar')}${btn('syncNow', 'Sincronizar ahora')}${btn('calendar', 'Enviar avisos a Calendar')}</div></section>
    <section class="card"><h2>Respaldo</h2><div class="quick">${btn('exportData', 'Descargar copia')}${btn('importData', 'Restaurar copia')}${btn('reset', 'Restablecer todo', {}, 'danger')}</div></section>`;
}
