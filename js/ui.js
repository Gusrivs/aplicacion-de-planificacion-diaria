import { store } from './store.js';
import { syncNow, sendCalendar, isConfigured } from './sync.js';
import { buildPlan, diffPlans, freeMinutes, taskRemaining, isDone } from './scheduler.js';
import { todayStr, nowMin, addDays, weekStart, toMin, toHHMM, formatDate } from './dates.js';
import { esc, form, confirmBox, toast, dayOptions } from './dialogs.js';
import * as views from './views.js';

const { modeNames, shiftLabel, latestHabits } = views;
const VIEWS = { hoy: views.today, semana: views.week, tareas: views.tasks, metas: views.goals, habitos: views.habits,
  mas: (ctx) => `<h1>Progreso y ajustes</h1>${views.progress(ctx)}${views.settings(ctx)}` };
const app = document.getElementById('app');
let date = todayStr();
let ctx;

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const override = (s, d) => (s.overrides[d] ??= {});
const view = () => (VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'hoy');

function context() {
  const today = todayStr();
  const monday = weekStart(date);
  const targets = store.state.goals.filter((g) => g.status === 'active').map((g) => g.targetDate);
  const to = [addDays(monday, 6), ...targets].filter(Boolean).sort().at(-1);
  return { state: store.state, sync: store.sync, today, date, now: nowMin(),
    plan: buildPlan(store.state, monday, to, today) };
}

function render() {
  ctx = context();
  app.innerHTML = VIEWS[view()](ctx);
  document.querySelectorAll('nav a').forEach((a) => {
    a.toggleAttribute('aria-current', a.hash === `#${view()}`);
  });
  document.getElementById('undo').disabled = !store.canUndo();
}

// Muestra lo que cambiaría y aplica solo si se confirma.
async function propose(mutate) {
  const draft = structuredClone(store.state);
  mutate(draft);
  const today = todayStr();
  override(draft, today).now = Math.floor(nowMin() / 5) * 5;
  const to = addDays(today, 13);
  const before = buildPlan(store.state, today, to, today);
  const after = buildPlan(draft, today, to, today);
  const changes = diffPlans(before, after, today, to);
  const oldWarnings = new Set(before.warnings.map((w) => w.text));
  const alerts = after.warnings.map((w) => w.text).filter((t) => !oldWarnings.has(t));
  for (let d = today; d <= to; d = addDays(d, 1)) {
    const day = after.days[d];
    const was = new Set(before.days[d].dropped.map((x) => x.key));
    day.dropped.filter((x) => !was.has(x.key)).forEach((x) => alerts.push(`${formatDate(d)}: no cabe ${x.title}`));
    day.conflicts.filter((c) => !before.days[d].conflicts.includes(c)).forEach((c) => alerts.push(`${formatDate(d)}: ${c}`));
    const free = freeMinutes(day);
    if (free < 60 && free < freeMinutes(before.days[d])) alerts.push(`${formatDate(d)}: quedan solo ${free} min libres`);
  }
  if (changes.length || alerts.length) {
    const text = (c) => ({
      agrega: () => `+ ${esc(c.title)} a las ${toHHMM(c.after.start)}`,
      renombra: () => `✎ ${esc(c.before.title)} → ${esc(c.title)} (${toHHMM(c.after.start)})`,
      quita: () => `− ${esc(c.title)} (${toHHMM(c.before.start)})`,
      mueve: () => `↷ ${esc(c.title)}: ${toHHMM(c.before.start)} (${c.before.duration} min) → ${toHHMM(c.after.start)} (${c.after.duration} min)`,
    })[c.type]();
    const byDate = Object.groupBy?.(changes, (c) => c.date)
      ?? changes.reduce((acc, c) => ((acc[c.date] ??= []).push(c), acc), {});
    const body = `${alerts.length ? `<ul class="warn">${alerts.map((a) => `<li>⚠ ${esc(a)}</li>`).join('')}</ul>` : ''}
      <div class="changes">${Object.entries(byDate).map(([d, list]) =>
        `<h3>${formatDate(d)}</h3><ul>${list.map((c) => `<li>${text(c)}</li>`).join('')}</ul>`).join('') || '<p>Sin cambios en el horario.</p>'}</div>`;
    if (!await confirmBox('Cambios propuestos (próximas 2 semanas)', body)) return render();
  }
  store.apply(draft);
  toast('Plan actualizado', { label: 'Deshacer', run: () => store.undo() });
}

// --- Registro del día ---
function snapshot(block) {
  const { status, minutes, reason, ...rest } = block;
  return { ...rest, optional: false };
}

async function mark({ key, status }) {
  const block = ctx.plan.days[date].blocks.find((b) => b.key === key);
  if (!block) return;
  let extra = { status, minutes: status === 'done' ? block.duration : 0 };
  if (block.status === status) extra = null;
  else if (status === 'partial') {
    const r = await form('¿Cuántos minutos hiciste?', [{ name: 'min', label: 'Minutos', type: 'number', min: 1, max: 600, required: true, value: Math.round(block.duration / 2) }]);
    if (!r) return;
    extra.minutes = Number(r.values.min);
  } else if (status === 'missed') {
    const r = await form('No hecho', [{ name: 'reason', label: 'Motivo (opcional)' }]);
    if (!r) return;
    extra.reason = r.values.reason;
  }
  const d = date;
  store.commit((s) => {
    const log = (s.log[d] ??= {});
    if (extra) log[key] = { ...snapshot(block), ...extra };
    else delete log[key];
  });
}

// --- Editar un bloque ---
async function editBlock({ key }) {
  const d = date;
  const block = ctx.plan.days[d].blocks.find((b) => b.key === key);
  if (!block) return;
  const slot = Number(key.split(':')[1]);
  const repeatable = !block.status && (block.kind === 'rutina' || (block.kind === 'habito' && Number.isInteger(slot)));
  const extra = block.status ? [] : [['skip', block.kind === 'evento' ? 'Quitar cita' : 'Saltar este día', 'danger']];
  if (block.kind === 'habito' && block.detail) extra.push(['step', 'Tema terminado']);
  const r = await form(block.title, [
    { name: 'start', label: 'Hora', type: 'time', value: toHHMM(block.start), required: true },
    { name: 'duration', label: 'Duración (min)', type: 'number', min: 5, max: 720, value: block.duration, required: true },
    ...(block.status ? [] : [{ name: 'day', label: 'Día', type: 'date', value: d, min: todayStr(), required: true }]),
    ...(repeatable ? [{ name: 'scope', label: 'Aplicar', type: 'select', value: 'hoy', options: [['hoy', 'Solo este día'], ['siempre', 'Todos los días así']] }] : []),
  ], { extra });
  if (!r) return;
  if (r.action === 'step') return completeNextStep(block.habitId);

  const start = toMin(r.values.start);
  const duration = Number(r.values.duration);
  if (block.status) {
    return store.commit((s) => Object.assign(s.log[d][key], { start, duration }));
  }
  const manual = key.startsWith('m:');
  const removeHere = (s) => {
    const ov = override(s, d);
    if (manual) ov.extra = ov.extra.filter((x) => x.key !== key);
    else (ov.skips ??= []).push(key);
  };
  return propose((s) => {
    if (r.action === 'skip') {
      if (block.kind === 'evento' && !manual) s.events = s.events.filter((e) => e.id !== block.eventId);
      else removeHere(s);
      return;
    }
    const day = r.values.day;
    if (block.kind === 'evento' && !manual) {
      Object.assign(s.events.find((e) => e.id === block.eventId), { date: day, start, duration });
      delete s.overrides[d]?.moves?.[key];
    } else if (day !== d || block.kind === 'tarea') {
      removeHere(s);
      const copy = snapshot(block);
      delete copy.extra;
      (override(s, day).extra ??= []).push({ ...copy, key: `m:${uid()}`, start, duration });
    } else if (r.values.scope === 'siempre') {
      if (block.kind === 'rutina') {
        Object.assign(s.routine.find((x) => x.id === key), { start, duration });
      } else {
        const current = s.habits.filter((h) => h.id === block.habitId).at(-1);
        const slots = current.slots.map((x, i) => (i === slot ? start : x));
        editHabit(s, block.habitId, { slots, duration }, d);
      }
      delete s.overrides[d]?.moves?.[key];
    } else {
      (override(s, d).moves ??= {})[key] = { start, duration };
    }
  });
}

// --- Acciones rápidas ---
async function addEvent() {
  const r = await form('Salió un plan', [
    { name: 'title', label: '¿Qué es?', required: true, placeholder: 'Cena con amigos' },
    { name: 'date', label: 'Día', type: 'date', value: date, required: true },
    { name: 'start', label: 'Hora', type: 'time', value: '18:00', required: true },
    { name: 'duration', label: 'Duración (min)', type: 'number', min: 5, max: 900, value: 120, required: true },
  ], { submit: 'Ver cambios' });
  if (!r) return;
  const v = r.values;
  await propose((s) => s.events.push({ id: uid(), title: v.title, date: v.date, start: toMin(v.start), duration: Number(v.duration) }));
}

async function editTask({ id }) {
  const task = store.state.tasks.find((t) => t.id === id);
  const r = await form(task ? 'Editar pendiente' : 'Nuevo pendiente', [
    { name: 'title', label: '¿Qué hay que hacer?', required: true, value: task?.title },
    { name: 'duration', label: 'Duración estimada (min)', type: 'number', min: 5, max: 3000, value: task?.duration ?? 60, required: true },
    { name: 'priority', label: 'Prioridad', type: 'select', value: String(task?.priority ?? 2), options: [['3', 'Alta'], ['2', 'Media'], ['1', 'Baja']] },
    { name: 'due', label: 'Fecha límite (opcional)', type: 'date', value: task?.due },
    ...(task ? [] : [{ name: 'time', label: 'Hora fija (opcional, crea una cita el día límite u hoy)', type: 'time' }]),
  ], { extra: task ? [['delete', 'Borrar', 'danger']] : [] });
  if (!r) return;
  const v = r.values;
  await propose((s) => {
    if (r.action === 'delete') s.tasks = s.tasks.filter((t) => t.id !== id);
    else if (v.time) s.events.push({ id: uid(), title: v.title, date: v.due || todayStr(), start: toMin(v.time), duration: Number(v.duration) });
    else {
      const data = { title: v.title, duration: Number(v.duration), priority: Number(v.priority), due: v.due };
      if (task) Object.assign(s.tasks.find((t) => t.id === id), data);
      else s.tasks.push({ id: uid(), done: false, created: { date: todayStr(), min: nowMin() }, ...data });
    }
  });
}

async function shift() {
  const d = date;
  if (store.state.overrides[d]?.shift) return propose((s) => { delete s.overrides[d].shift; });
  const r = await form(shiftLabel(store.state), [{ name: 'until', label: '¿Hasta qué hora?', type: 'time', value: '09:00', required: true }], { submit: 'Ver cambios' });
  if (r) await propose((s) => { override(s, d).shift = { until: toMin(r.values.until) }; });
}

async function late() {
  const r = await form('Voy tarde', [{ name: 'by', label: '¿Cuántos minutos?', type: 'number', min: 5, max: 600, step: 5, value: 30, required: true }], { submit: 'Ver cambios' });
  if (!r) return;
  const d = todayStr();
  const now = nowMin();
  const current = ctx.plan.days[d].blocks.find((b) => !b.status && now >= b.start && now < b.start + b.duration);
  await propose((s) => {
    const prev = s.overrides[d]?.delay;
    override(s, d).delay = { from: prev?.from ?? current?.start ?? Math.floor(now / 5) * 5, by: (prev?.by ?? 0) + Number(r.values.by) };
  });
}

// --- Metas ---
function completeNextStep(habitId) {
  const goal = store.state.goals.find((g) => g.habitId === habitId && g.status === 'active');
  const step = goal?.steps.find((x) => !x.done);
  if (step) return toggleStep({ goal: goal.id, id: step.id });
  return undefined;
}

async function toggleStep({ goal, id }) {
  store.commit((s) => {
    const step = s.goals.find((g) => g.id === goal).steps.find((x) => x.id === id);
    step.done = !step.done;
  });
  const g = store.state.goals.find((x) => x.id === goal);
  if (g.status === 'active' && g.steps.every((x) => x.done)) await finishGoal({ id: goal });
}

async function editStep({ goal, id }) {
  const step = store.state.goals.find((g) => g.id === goal).steps.find((x) => x.id === id);
  const r = await form(step ? 'Editar tema' : 'Nuevo tema', [
    { name: 'title', label: 'Tema', required: true, value: step?.title },
    { name: 'hours', label: 'Horas estimadas', type: 'number', min: 0.5, step: 0.5, value: step?.hours ?? 2, required: true },
  ], { extra: step ? [['delete', 'Borrar', 'danger']] : [] });
  if (!r) return;
  store.commit((s) => {
    const g = s.goals.find((x) => x.id === goal);
    const data = { title: r.values.title, hours: Number(r.values.hours) };
    if (r.action === 'delete') g.steps = g.steps.filter((x) => x.id !== id);
    else if (step) Object.assign(g.steps.find((x) => x.id === id), data);
    else g.steps.push({ id: uid(), done: false, ...data });
  });
}

async function editGoal({ id }) {
  const goal = store.state.goals.find((g) => g.id === id);
  const r = await form(goal ? 'Editar meta' : 'Quiero aprender…', [
    { name: 'name', label: 'Nombre', required: true, value: goal?.name },
    { name: 'targetDate', label: 'Fecha objetivo (opcional)', type: 'date', value: goal?.targetDate },
  ]);
  if (!r) return;
  store.commit((s) => {
    if (goal) Object.assign(s.goals.find((g) => g.id === id), r.values);
    else s.goals.push({ id: uid(), ...r.values, habitId: null, status: 'queued', steps: [] });
  });
}

async function activateGoal({ id }) {
  const { goals } = store.state;
  const active = goals.filter((g) => g.status === 'active');
  if (active.length >= 2) return toast('Máximo 2 metas activas: completa una primero.');
  const free = latestHabits(store.state).filter((h) => !h.archived && !h.paused && !active.some((g) => g.habitId === h.id));
  const r = await form('¿Dónde entra en tu horario?', [
    { name: 'habit', label: 'Usar el tiempo de', type: 'select', value: 'new', options: [['new', 'Un hábito nuevo'], ...free.map((h) => [h.id, h.title])] },
    { name: 'start', label: 'Si es nuevo: hora', type: 'time', value: '14:00' },
    { name: 'duration', label: 'Si es nuevo: minutos', type: 'number', min: 10, value: 60 },
  ], { submit: 'Ver cambios' });
  if (!r) return undefined;
  const v = r.values;
  return propose((s) => {
    const g = s.goals.find((x) => x.id === id);
    let habitId = v.habit;
    if (habitId === 'new') {
      habitId = uid();
      s.habits.push({ id: habitId, title: g.name, category: 'aprendizaje', days: [1, 2, 3, 4, 5],
        slots: [toMin(v.start || '14:00')], duration: Number(v.duration) || 60, min: 20, rank: 3, modes: null, from: todayStr(), until: null });
    }
    Object.assign(g, { habitId, status: 'active' });
  });
}

async function finishGoal({ id }) {
  const { goals } = store.state;
  const goal = goals.find((g) => g.id === id);
  const others = latestHabits(store.state).filter((h) => !h.archived && !h.paused && h.id !== goal.habitId);
  const queued = goals.filter((g) => g.status === 'queued');
  const r = await form(`Lograste "${goal.name}" 🎉`, [
    { name: 'next', label: '¿Qué hacemos con ese tiempo?', type: 'select', value: queued.length ? `q:${queued[0].id}` : 'free',
      options: [...queued.map((g) => [`q:${g.id}`, `Seguir con: ${g.name}`]), ['new', 'Un hábito nuevo'],
        ...others.map((h) => [`s:${h.id}`, `Dárselo a: ${h.title}`]), ['free', 'Dejarlo libre']] },
    { name: 'name', label: 'Nombre del hábito nuevo (si aplica)' },
  ], { submit: 'Ver cambios' });
  if (!r) return;
  const { next, name } = r.values;
  if (next === 'new' && !name) return toast('Escribe el nombre del hábito nuevo.');
  const today = todayStr();
  await propose((s) => {
    const g = s.goals.find((x) => x.id === id);
    g.status = 'done';
    const old = s.habits.filter((h) => h.id === g.habitId).at(-1);
    if (!old) return;
    const [kind, target] = next.split(':');
    if (kind === 'q') {
      const q = s.goals.find((x) => x.id === target);
      Object.assign(q, { status: 'active', habitId: g.habitId });
      editHabit(s, g.habitId, { title: q.name }, today);
      return;
    }
    if (kind === 'new') {
      const habitId = uid();
      s.habits.push({ ...old, id: habitId, title: name, category: 'aprendizaje', from: today, until: null });
      s.goals.push({ id: uid(), name, habitId, status: 'active', steps: [], targetDate: '' });
    } else if (kind === 's') {
      const h = s.habits.filter((x) => x.id === target).at(-1);
      editHabit(s, target, { slots: [...new Set([...h.slots, ...old.slots])].sort((a, b) => a - b) }, today);
    }
    endHabit(s, g.habitId, today, { archived: true });
  });
}

// --- Hábitos (los cambios crean una versión para no alterar el historial) ---
function editHabit(s, id, changes, from) {
  const last = s.habits.filter((h) => h.id === id).at(-1);
  if ((last.from && last.from >= from) || from <= s.settings.startDate) {
    Object.assign(last, changes);
    return;
  }
  const next = { ...last, ...changes, from, until: null };
  if (!last.until || last.until >= from) last.until = addDays(from, -1);
  s.habits.push(next);
}

function endHabit(s, id, from, flags) {
  Object.assign(s.habits.filter((h) => h.id === id).at(-1), { until: addDays(from, -1), ...flags });
}

async function habit({ id }) {
  const h = id ? store.state.habits.filter((x) => x.id === id).at(-1) : null;
  const categories = ['estudio', 'idiomas', 'aprendizaje', 'gym', 'cardio', 'lectura', 'trabajo', 'otro'];
  const r = await form(h ? 'Editar hábito' : 'Nuevo hábito', [
    { name: 'title', label: 'Nombre', required: true, value: h?.title },
    { name: 'category', label: 'Categoría', type: 'select', value: h?.category ?? 'otro', options: categories.map((c) => [c, c]) },
    { name: 'days', label: 'Días', type: 'checks', value: (h?.days ?? [1, 2, 3, 4, 5]).map(String), options: dayOptions },
    { name: 'slots', label: 'Horas preferidas (ej. 08:30, 10:15)', required: true, value: h?.slots.map(toHHMM).join(', ') ?? '17:30' },
    { name: 'duration', label: 'Duración por bloque (min)', type: 'number', min: 5, value: h?.duration ?? 30, required: true },
    { name: 'min', label: 'Duración mínima si falta espacio', type: 'number', min: 5, value: h?.min ?? 15, required: true },
    { name: 'lightMin', label: 'Minutos en día mínimo (0 = se omite)', type: 'number', min: 0, value: h?.lightMin ?? 0 },
    { name: 'rank', label: 'Prioridad (mayor = se protege más)', type: 'number', min: 0, max: 9, value: h?.rank ?? 2, required: true },
    { name: 'weeklyMin', label: 'Mínimo de sesiones por semana (0 = sin mínimo)', type: 'number', min: 0, max: 7, value: h?.weeklyMin ?? 0 },
    { name: 'weeklyTarget', label: 'Meta de sesiones por semana', type: 'number', min: 0, max: 7, value: h?.weeklyTarget ?? 0 },
    { name: 'modes', label: 'En qué modos', type: 'checks', value: h?.modes ?? Object.keys(modeNames(store.state)), options: Object.entries(modeNames(store.state)) },
    { name: 'from', label: 'Aplicar desde', type: 'date', value: todayStr(), min: todayStr(), required: true },
  ], { submit: 'Ver cambios', extra: h ? [['archive', 'Eliminar', 'danger']] : [] });
  if (!r) return undefined;
  const v = r.values;
  if (r.action === 'archive') return propose((s) => endHabit(s, id, v.from || todayStr(), { archived: true }));
  const slots = v.slots.split(',').map((x) => x.trim()).filter(Boolean);
  if (!slots.every((x) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(x))) return toast('Horas inválidas: usa el formato 08:30, 10:15');
  const data = {
    title: v.title, category: v.category, days: v.days.map(Number), slots: slots.map(toMin),
    duration: Number(v.duration), min: Math.min(Number(v.min), Number(v.duration)), lightMin: Number(v.lightMin),
    rank: Number(v.rank), weeklyMin: Number(v.weeklyMin), weeklyTarget: Math.max(Number(v.weeklyTarget), Number(v.weeklyMin)),
    modes: v.modes.length === Object.keys(modeNames(store.state)).length ? null : v.modes,
  };
  return propose((s) => {
    if (h) editHabit(s, id, data, v.from);
    else s.habits.push({ id: uid(), ...data, from: v.from, until: null });
  });
}

const pauseHabit = ({ id }) => propose((s) => endHabit(s, id, todayStr(), { paused: true }));
const resumeHabit = ({ id }) => propose((s) => {
  const last = s.habits.filter((h) => h.id === id).at(-1);
  s.habits.push({ ...last, from: todayStr(), until: null, paused: false, archived: false });
});

// --- Ajustes ---
async function routine({ id }) {
  const item = store.state.routine.find((x) => x.id === id);
  const r = await form(item ? 'Editar bloque fijo' : 'Clase o bloque fijo', [
    { name: 'title', label: 'Nombre', required: true, value: item?.title },
    { name: 'category', label: 'Tipo', type: 'select', value: item?.category ?? 'clases', options: ['clases', 'trabajo', 'comida', 'rutina'].map((c) => [c, c]) },
    { name: 'start', label: 'Hora (incluye traslado)', type: 'time', value: item ? toHHMM(item.start) : '07:00', required: true },
    { name: 'duration', label: 'Duración (min)', type: 'number', min: 5, max: 900, value: item?.duration ?? 120, required: true },
    { name: 'days', label: 'Días', type: 'checks', value: (item?.days ?? [1]).map(String), options: dayOptions },
    { name: 'modes', label: 'En qué modos', type: 'checks', value: item ? item.modes ?? Object.keys(modeNames(store.state)) : ['clases'], options: Object.entries(modeNames(store.state)) },
  ], { submit: 'Ver cambios', extra: item ? [['delete', 'Borrar', 'danger']] : [] });
  if (!r) return;
  const v = r.values;
  await propose((s) => {
    if (r.action === 'delete') { s.routine = s.routine.filter((x) => x.id !== id); return; }
    const data = { title: v.title, category: v.category, start: toMin(v.start), duration: Number(v.duration),
      days: v.days.map(Number), modes: v.modes.length === Object.keys(modeNames(store.state)).length ? null : v.modes,
      shiftable: v.category === 'comida' };
    if (item) Object.assign(s.routine.find((x) => x.id === id), data);
    else s.routine.push({ id: uid(), ...data });
  });
}

async function freeTime() {
  const { protected: zones, taskWindow } = store.state.settings;
  const free = zones.find((p) => !p.days.includes(0));
  const r = await form('Tiempo libre y pendientes', [
    { name: 'day', label: 'Tarde libre', type: 'select', value: free ? String(free.days[0]) : '', options: [['', 'Ninguna'], ...dayOptions.slice(0, 6)] },
    { name: 'from', label: 'Libre desde', type: 'time', value: toHHMM(free?.start ?? 840), required: true },
    { name: 'taskStart', label: 'Pendientes de', type: 'time', value: toHHMM(taskWindow.start), required: true },
    { name: 'taskEnd', label: 'Pendientes hasta', type: 'time', value: toHHMM(taskWindow.end), required: true },
  ], { submit: 'Ver cambios' });
  if (!r) return;
  const v = r.values;
  await propose((s) => {
    s.settings.protected = s.settings.protected.filter((p) => p.days.includes(0));
    if (v.day) s.settings.protected.push({ days: [Number(v.day)], start: toMin(v.from), end: toMin('23:00') });
    Object.assign(s.settings.taskWindow, { start: toMin(v.taskStart), end: toMin(v.taskEnd) });
  });
}

const mode = ({ mode: next }) => propose((s) => {
  const today = todayStr();
  s.settings.modeSchedule = s.settings.modeSchedule.filter((m) => m.from !== today);
  s.settings.modeSchedule.push({ from: today, mode: next });
});

// --- Sincronización, avisos, respaldo ---
let syncing = false;
async function sync(manual) {
  if (!isConfigured()) { if (manual) toast('Primero configura Google Sheets en Más.'); return; }
  if (syncing || document.querySelector('dialog')) return;
  syncing = true;
  try {
    let result = await syncNow();
    if (result === 'conflicto') {
      const r = await form('Hay cambios en dos dispositivos', [], { submit: 'Conservar los de este', extra: [['remote', 'Usar los de Sheets']] });
      result = r ? await syncNow(r.action === 'remote' ? 'remote' : 'local') : 'pendiente';
    }
    if (manual) toast(`Sincronización: ${result}`);
  } catch (error) {
    toast(`No se pudo sincronizar: ${error.message}`);
  } finally {
    syncing = false;
  }
}

async function syncConfig() {
  const r = await form('Conectar Google Sheets', [
    { name: 'url', label: 'URL de la aplicación web (termina en /exec)', type: 'url', value: store.sync.url },
    { name: 'key', label: 'Clave que definiste en el script', type: 'password', value: store.sync.key },
  ], { note: 'Se guardan solo en este dispositivo.' });
  if (!r) return;
  const changed = r.values.url !== store.sync.url;
  store.saveSync({ ...r.values, ...(changed ? { lastSync: null } : {}) });
  render();
  await sync(true);
}

async function calendar() {
  const today = todayStr();
  const to = addDays(today, 13);
  const { days } = buildPlan(store.state, today, to, today);
  const blocks = [];
  for (let d = today; d <= to; d = addDays(d, 1)) {
    for (const b of days[d].blocks) {
      if (b.status === 'missed' || (b.kind === 'rutina' && !['clases', 'trabajo'].includes(b.category))) continue;
      blocks.push({ date: d, start: b.start, duration: b.duration, title: b.detail ? `${b.title}: ${b.detail}` : b.title });
    }
  }
  if (!isConfigured()) return toast('Primero configura Google Sheets en Más.');
  if (!await confirmBox('Avisos en Google Calendar', `<p>Se actualizará el calendario "Planificador" con ${blocks.length} bloques de los próximos 14 días.</p>`, 'Enviar')) return undefined;
  try {
    await sendCalendar(today, to, blocks);
    toast('Calendario actualizado');
  } catch (error) {
    toast(`No se pudo enviar: ${error.message}`);
  }
  return undefined;
}

function exportData() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(store.state, null, 2)], { type: 'application/json' }));
  a.download = `planificador-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function importData() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    try {
      const data = JSON.parse(await input.files[0].text());
      if (data.version !== 1 || !Array.isArray(data.habits)) throw new Error('formato');
      if (await confirmBox('Restaurar copia', '<p>Reemplaza todo lo actual.</p>', 'Restaurar')) store.apply(data);
    } catch {
      toast('Ese archivo no es una copia válida.');
    }
  };
  input.click();
}

// --- Temporizador de foco ---
const bar = document.getElementById('timer');
let beeped = null;

async function focus({ key }) {
  if (store.state.timer) return toast('Ya hay un temporizador activo.');
  const block = ctx.plan.days[todayStr()].blocks.find((b) => b.key === key);
  const r = await form(`Enfocar: ${block.title}`, [
    { name: 'cycle', label: 'Tipo', type: 'select', value: 'block', options: [['block', `Bloque de ${block.duration} min`], ['pomodoro', 'Pomodoro 25/5']] },
  ], { submit: 'Empezar' });
  if (r) store.commit((s) => { s.timer = { date: todayStr(), block: snapshot(block), startedAt: Date.now(), cycle: r.values.cycle }; });
  return undefined;
}

function worked(timer) {
  const min = (Date.now() - timer.startedAt) / 60000;
  return timer.cycle === 'pomodoro' ? Math.floor(min / 30) * 25 + Math.min(min % 30, 25) : min;
}

function beep() {
  try {
    const audio = new AudioContext();
    const osc = audio.createOscillator();
    osc.connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.4);
  } catch { /* sin audio */ }
  navigator.vibrate?.(300);
}

function tick() {
  const timer = store.state.timer;
  bar.hidden = !timer;
  if (!timer) return;
  const elapsed = (Date.now() - timer.startedAt) / 1000;
  const inBreak = timer.cycle === 'pomodoro' && elapsed % 1800 >= 1500;
  const left = Math.max(0, Math.ceil(timer.cycle === 'pomodoro'
    ? (inBreak ? 1800 : 1500) - (elapsed % 1800)
    : timer.block.duration * 60 - elapsed));
  const phase = `${timer.startedAt}:${inBreak}:${Math.floor(elapsed / 1800)}:${left === 0}`;
  if (beeped && beeped !== phase && (timer.cycle === 'pomodoro' || left === 0)) beep();
  beeped = phase;
  bar.querySelector('span').textContent =
    `${inBreak ? 'Descanso' : timer.block.title} · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

function stopTimer(save) {
  const { timer } = store.state;
  const minutes = Math.round(worked(timer));
  store.commit((s) => {
    s.timer = null;
    if (!save || minutes < 1) return;
    const log = (s.log[timer.date] ??= {});
    const prev = log[timer.block.key];
    const total = (isDone(prev ?? {}) ? prev.minutes : 0) + minutes;
    log[timer.block.key] = { ...timer.block, minutes: total, status: total >= timer.block.duration * 0.9 ? 'done' : 'partial' };
  });
  if (save) toast(minutes < 1 ? 'Menos de un minuto: no se registró.' : `Registrados ${minutes} min`);
}

// --- Eventos de la interfaz ---
const actions = {
  shiftDate: ({ days }) => { date = addDays(date, Number(days)); render(); },
  goToday: () => { date = todayStr(); render(); },
  openDay: ({ date: d }) => { date = d; location.hash = '#hoy'; render(); },
  mark, editBlock, focus, shift, late, habit, pauseHabit, resumeHabit, routine, freeTime, mode,
  event: addEvent,
  task: editTask,
  light: () => { const d = date; return propose((s) => { override(s, d).light = !s.overrides[d].light; }); },
  toggleTask: ({ id }) => propose((s) => {
    const t = s.tasks.find((x) => x.id === id);
    const open = taskRemaining(s, t) > 0;
    t.done = open;
    if (!open && taskRemaining(s, t) === 0) t.duration += 30;
  }),
  deleteEvent: ({ id }) => propose((s) => { s.events = s.events.filter((e) => e.id !== id); }),
  step: toggleStep, editStep, goal: editGoal, finishGoal, activateGoal,
  deleteGoal: ({ id }) => store.commit((s) => { s.goals = s.goals.filter((g) => g.id !== id); }),
  syncConfig, calendar,
  syncNow: () => sync(true),
  exportData, importData,
  print: () => window.print(),
  reset: async () => {
    if (await confirmBox('Restablecer todo', '<p>Se borran tus hábitos, pendientes e historial de este dispositivo.</p>', 'Restablecer')) store.reset();
  },
};

app.addEventListener('click', (event) => {
  const el = event.target.closest('[data-do]');
  if (el) actions[el.dataset.do]?.(el.dataset);
});
document.getElementById('undo').addEventListener('click', () => store.undo());
bar.querySelector('[data-timer=save]').addEventListener('click', () => stopTimer(true));
bar.querySelector('[data-timer=cancel]').addEventListener('click', () => stopTimer(false));
window.addEventListener('beforeprint', () => {
  document.getElementById('print').innerHTML = views.printSheet(context());
});
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
window.addEventListener('online', () => sync(false));
window.addEventListener('storage', () => location.reload());

let syncTimer;
store.onChange(() => {
  render();
  tick();
  clearTimeout(syncTimer);
  if (isConfigured() && !syncing) syncTimer = setTimeout(() => sync(false), 4000);
});

let lastToday = todayStr();
setInterval(() => {
  if (document.querySelector('dialog')) return;
  if (todayStr() !== lastToday) {
    if (date === lastToday) date = todayStr();
    lastToday = todayStr();
  }
  if (view() === 'hoy') render();
}, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); sync(false); } });
setInterval(tick, 1000);

render();
tick();
sync(false);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
