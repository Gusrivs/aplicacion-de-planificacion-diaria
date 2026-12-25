// Motor de planificación: funciones puras (estado -> agenda). No toca DOM ni red.
import { addDays, weekday, weekStart, dateRange, toMin } from './dates.js';

const DAY_END = toMin('23:00');
const MOVE_FROM = toMin('08:00'); // límites para reubicar
const MOVE_TO = toMin('22:30');
const EVENING = [toMin('17:30'), toMin('22:00')];
const STEP = 5;
const MAX_CHUNK = 90;
const MIN_CHUNK = 25;

export const isDone = (b) => b.status === 'done' || b.status === 'partial';
const end = (b) => b.start + b.duration;
const hits = (blocks, start, duration) =>
  blocks.filter((b) => b.status !== 'missed' && start < end(b) && b.start < start + duration);

export function modeFor(state, date) {
  let mode = 'normal';
  let best = '';
  for (const m of state.settings.modeSchedule) {
    if (m.from <= date && m.from >= best) { best = m.from; mode = m.mode; }
  }
  return mode;
}

const inMode = (item, mode) => !item.modes || item.modes.includes(mode);
export const habitActive = (h, date, mode) =>
  (!h.from || h.from <= date) && (!h.until || h.until >= date) && inMode(h, mode);

function isProtected(state, date, start, duration) {
  const wd = weekday(date);
  return state.settings.protected.some(
    (p) => p.days.includes(wd) && start < p.end && p.start < start + duration);
}

// Hueco libre más cercano a la hora preferida (mejor más tarde que más temprano).
function findGap(state, date, blocks, preferred, duration, { lo = MOVE_FROM, allow } = {}) {
  let best = null;
  let bestScore = Infinity;
  for (let s = lo; s + duration <= MOVE_TO; s += STEP) {
    if (isProtected(state, date, s, duration)) continue;
    const over = hits(blocks, s, duration);
    if (allow ? !over.every(allow) : over.length) continue;
    const score = s >= preferred ? s - preferred : (preferred - s) * 2;
    if (score < bestScore) { best = s; bestScore = score; }
  }
  return best;
}

function nextStep(state, habitId) {
  const goal = state.goals.find((g) => g.habitId === habitId && g.status === 'active');
  return goal?.steps.find((s) => !s.done)?.title ?? '';
}

function habitBlock(state, h, key, start, duration, extra = {}) {
  return {
    key, kind: 'habito', title: h.title, detail: nextStep(state, h.id), category: h.category,
    habitId: h.id, rank: h.rank, start, duration, ...extra,
  };
}

export function buildDay(state, date) {
  const ov = state.overrides[date] ?? {};
  const mode = modeFor(state, date);
  const wd = weekday(date);
  const skips = new Set(ov.skips ?? []);
  const moves = ov.moves ?? {};
  const blocks = Object.values(state.log[date] ?? {}).map((b) => ({ ...b }));
  const logged = new Set(blocks.map((b) => b.key));
  const conflicts = [];
  const dropped = [];

  const addFixed = (b) => {
    const clash = hits(blocks, b.start, b.duration)[0];
    if (clash) conflicts.push(`"${b.title}" se empalma con "${clash.title}"`);
    blocks.push(b);
  };

  // 1. Eventos y bloques movidos a mano desde otro día
  for (const e of state.events) {
    const key = `e:${e.id}`;
    if (e.date !== date || logged.has(key) || skips.has(key)) continue;
    addFixed({
      key, kind: 'evento', title: e.title, category: 'evento', eventId: e.id,
      start: e.start, duration: e.duration, ...moves[key],
    });
  }
  for (const x of ov.extra ?? []) {
    if (!logged.has(x.key) && !skips.has(x.key)) addFixed({ ...x, ...moves[x.key] });
  }

  // 2. Rutina (fija primero; comidas y revisión pueden recorrerse)
  const delayed = (start) => (ov.delay && start >= ov.delay.from ? start + ov.delay.by : start);
  const routine = state.routine
    .filter((r) => r.days.includes(wd) && inMode(r, mode) && !logged.has(r.id) && !skips.has(r.id))
    .sort((a, b) => Number(!!a.shiftable) - Number(!!b.shiftable) || a.start - b.start);
  for (const r of routine) {
    const b = {
      key: r.id, kind: 'rutina', title: r.title, category: r.category,
      start: r.start, duration: r.duration,
    };
    if (ov.shift && r.id.startsWith('manana')) {
      b.title = state.settings.labels?.shiftTitle ?? 'Turno temprano';
      b.duration = Math.max(ov.shift.until - r.start, r.duration);
    }
    if (moves[r.id]) {
      addFixed({ ...b, ...moves[r.id] });
    } else if (r.shiftable) {
      let s = delayed(b.start);
      while (hits(blocks, s, b.duration).length && s + b.duration < DAY_END) s += STEP;
      if (hits(blocks, s, b.duration).length) addFixed(b);
      else blocks.push({ ...b, start: s });
    } else {
      addFixed(b);
    }
  }

  // 3. Hábitos: primero a su hora; los desplazados se reubican por prioridad
  const items = [];
  for (const h of state.habits) {
    if (!habitActive(h, date, mode)) continue;
    const scheduled = h.days.includes(wd);
    const optional = !scheduled && h.optionalDay === wd;
    if (!scheduled && !optional) continue;
    if (ov.light && (optional || !h.lightMin)) continue;
    const slots = scheduled ? h.slots : [h.optionalStart ?? h.slots[0]];
    slots.slice(0, ov.light ? 1 : slots.length).forEach((slot, i) => {
      const key = `${h.id}:${i}`;
      if (logged.has(key) || skips.has(key)) return;
      const duration = ov.light ? Math.min(h.lightMin, h.duration) : h.duration;
      if (moves[key]) {
        addFixed(habitBlock(state, h, key, moves[key].start, moves[key].duration, { optional }));
        return;
      }
      items.push({
        h, key, optional, duration, min: Math.min(h.min, duration), rank: h.rank,
        preferred: delayed(slot),
        // ov.now: un cambio hecho durante el día no manda bloques futuros al pasado
        lo: Math.max(MOVE_FROM, ov.now <= slot ? ov.now : 0,
          ov.delay && slot >= ov.delay.from ? ov.delay.from + ov.delay.by : 0),
      });
    });
  }

  const byPriority = (a, b) => Number(a.optional) - Number(b.optional) || b.rank - a.rank;
  const place = (it, start, duration) =>
    blocks.push(habitBlock(state, it.h, it.key, start, duration, { optional: it.optional, item: it }));

  const queue = [];
  for (const it of items.sort(byPriority)) {
    if (it.preferred + it.duration <= DAY_END && !hits(blocks, it.preferred, it.duration).length) {
      place(it, it.preferred, it.duration);
    } else queue.push(it);
  }

  while (queue.length) {
    queue.sort(byPriority);
    const it = queue.shift();
    let placed = false;
    // a) margen libre, completo o recortado hasta el mínimo
    for (let d = it.duration; d >= it.min && !placed; d -= STEP) {
      const s = findGap(state, date, blocks, it.preferred, d, { lo: it.lo });
      if (s !== null) { place(it, s, d); placed = true; }
    }
    // b) desplazar hábitos de menor prioridad
    if (!placed && !it.optional) {
      const lower = (b) => b.item && b.item.rank < it.rank;
      const s = findGap(state, date, blocks, it.preferred, it.duration, { lo: it.lo, allow: lower });
      if (s !== null) {
        for (const out of hits(blocks, s, it.duration)) {
          blocks.splice(blocks.indexOf(out), 1);
          queue.push(out.item);
        }
        place(it, s, it.duration);
        placed = true;
      }
    }
    if (!placed && !it.optional) dropped.push({ key: it.key, title: it.h.title, habitId: it.h.id });
  }

  for (const b of blocks) delete b.item;
  blocks.sort((a, b) => a.start - b.start);
  return { date, mode, light: !!ov.light, blocks, dropped, conflicts };
}

// Si no se llega al mínimo semanal, agrega la sesión en otro día.
function catchUp(state, days, monday, today, warnings) {
  const week = dateRange(monday, addDays(monday, 6));
  for (const id of new Set(state.habits.map((h) => h.id))) {
    // Un hábito puede tener varias versiones (cambios con fecha)
    const versions = state.habits.filter((v) => v.id === id);
    const on = (d) => versions.find((v) => habitActive(v, d, days[d].mode));
    const h = week.filter((d) => d >= today).map(on).filter(Boolean).at(-1);
    if (!h?.weeklyMin) continue;
    const mine = (d) => days[d].blocks.filter((b) => b.habitId === h.id);
    let count = week.filter((d) => mine(d).some((b) => isDone(b) || (!b.status && !b.optional))).length;
    const clashes = (d) => Number(days[d].blocks.some((b) => b.habitId === h.avoid));
    const candidates = week
      .filter((d) => d >= today && weekday(d) !== 0 && !days[d].light
        && on(d)
        && !mine(d).some((b) => !b.optional)
        && !(state.overrides[d]?.skips ?? []).some((k) => k.startsWith(`${h.id}:`)))
      .sort((a, b) => clashes(a) - clashes(b)
        || Number(weekday(b) === h.optionalDay) - Number(weekday(a) === h.optionalDay)
        || a.localeCompare(b));
    for (const d of candidates) {
      if (count >= h.weeklyMin) break;
      const day = days[d];
      const optional = mine(d).find((b) => b.optional);
      if (optional) {
        optional.optional = false;
        count++;
        continue;
      }
      const preferred = weekday(d) === h.optionalDay ? h.optionalStart ?? h.slots[0] : h.slots[0];
      const now = state.overrides[d]?.now ?? 0;
      const s = findGap(state, d, day.blocks, preferred, h.duration, { lo: Math.max(MOVE_FROM, now) });
      if (s === null) continue;
      day.blocks.push(habitBlock(state, h, `${h.id}:extra`, s, h.duration, { extra: true }));
      day.blocks.sort((a, b) => a.start - b.start);
      count++;
    }
    if (count < h.weeklyMin) {
      warnings.push({ type: 'semana', week: monday, text: `${h.title}: ${count}/${h.weeklyMin} la semana del ${monday}` });
    }
  }
}

export function taskRemaining(state, task) {
  if (task.done) return 0;
  let used = 0;
  for (const day of Object.values(state.log)) {
    for (const b of Object.values(day)) {
      if (b.taskId === task.id && isDone(b)) used += b.minutes;
    }
  }
  return Math.max(task.duration - used, 0);
}

function scheduleTasks(state, days, dates, today, warnings) {
  const pending = state.tasks
    .map((t) => ({ t, left: taskRemaining(state, t), last: null }))
    .filter((p) => p.left > 0);
  // Lo que ya se colocó a mano no se vuelve a colocar
  for (const p of pending) {
    for (const d of dates) {
      for (const b of days[d].blocks) {
        if (b.taskId === p.t.id && !b.status) { p.left -= b.duration; p.last = d; }
      }
    }
  }

  for (const date of dates) {
    if (date < today) continue;
    const day = days[date];
    const ov = state.overrides[date] ?? {};
    const urgent = (p) => !!p.t.due && p.t.due <= addDays(date, 1);
    const order = [...pending].sort((a, b) => Number(urgent(b)) - Number(urgent(a))
      || b.t.priority - a.t.priority
      || (a.t.due || '9999').localeCompare(b.t.due || '9999')
      || a.t.id.localeCompare(b.t.id));
    const blocked = (p) => (ov.skips ?? []).some((k) => k.startsWith(`t:${p.t.id}:`))
      || day.blocks.some((b) => b.taskId === p.t.id && b.status === 'missed');

    const windows = [];
    const tw = state.settings.taskWindow;
    if (tw.days.includes(weekday(date))) windows.push({ from: tw.start, to: tw.end, onlyUrgent: false });
    windows.push({ from: EVENING[0], to: EVENING[1], onlyUrgent: true });

    for (const w of windows) {
      for (const p of order) {
        if (p.left <= 0 || blocked(p) || ((w.onlyUrgent || day.light) && !urgent(p))) continue;
        let s = w.from;
        if (p.t.created?.date === date) s = Math.max(s, Math.ceil(p.t.created.min / STEP) * STEP);
        while (p.left > 0 && s < w.to) {
          let free = 0;
          while (s + free + STEP <= w.to && free < Math.min(p.left, MAX_CHUNK)
            && !hits(day.blocks, s, free + STEP).length
            && !isProtected(state, date, s, free + STEP)) free += STEP;
          const chunk = Math.min(free, p.left);
          if (chunk >= Math.min(MIN_CHUNK, p.left)) {
            day.blocks.push({
              key: `t:${p.t.id}:${s}`, kind: 'tarea', title: p.t.title, category: 'tarea',
              taskId: p.t.id, priority: p.t.priority, start: s, duration: chunk,
            });
            p.left -= chunk;
            p.last = date;
            s += chunk;
          } else s += Math.max(free, STEP);
        }
      }
    }
    day.blocks.sort((a, b) => a.start - b.start);
  }

  for (const p of pending) {
    if (p.left > 0) {
      warnings.push({ type: 'tarea', taskId: p.t.id, text: `"${p.t.title}": ${p.left} min sin espacio` });
    } else if (p.t.due && p.last > p.t.due) {
      warnings.push({ type: 'tarea', taskId: p.t.id, text: `"${p.t.title}" no cabe antes del ${p.t.due}` });
    }
  }
}

export function freeMinutes(day, from = MOVE_FROM, to = EVENING[1]) {
  let free = 0;
  for (let s = from; s < to; s += STEP) {
    if (!hits(day.blocks, s, STEP).length) free += STEP;
  }
  return free;
}

export function buildPlan(state, from, to, today) {
  const start = weekStart(from < today ? from : today);
  const horizon = addDays(weekStart(addDays(today, 27)), 6);
  const toWeek = addDays(weekStart(to), 6);
  const dates = dateRange(start, toWeek > horizon ? toWeek : horizon);
  const days = Object.fromEntries(dates.map((d) => [d, buildDay(state, d)]));
  const warnings = [];
  for (let m = weekStart(today); m <= dates.at(-1); m = addDays(m, 7)) {
    catchUp(state, days, m, today, warnings);
  }
  scheduleTasks(state, days, dates, today, warnings);
  return { days, warnings };
}

// Cambios entre dos agendas, para pedir confirmación antes de aplicar.
export function diffPlans(before, after, from, to) {
  const changes = [];
  const index = (day) => {
    const seen = {};
    return new Map((day?.blocks ?? []).map((b) => {
      const base = b.kind === 'tarea' ? `t:${b.taskId}` : b.key;
      seen[base] = (seen[base] ?? 0) + 1;
      return [`${base}#${seen[base]}`, b];
    }));
  };
  for (const date of dateRange(from, to)) {
    const a = index(before.days[date]);
    const b = index(after.days[date]);
    for (const [k, x] of a) {
      const y = b.get(k);
      if (!y) changes.push({ date, type: 'quita', title: x.title, before: x });
      else if (x.start !== y.start || x.duration !== y.duration) {
        changes.push({ date, type: 'mueve', title: y.title, before: x, after: y });
      } else if (x.title !== y.title) {
        changes.push({ date, type: 'renombra', title: y.title, before: x, after: y });
      }
    }
    for (const [k, y] of b) {
      if (!a.has(k)) changes.push({ date, type: 'agrega', title: y.title, after: y });
    }
  }
  return changes;
}

export function goalForecast(state, goal, plan, today) {
  const remaining = goal.steps.filter((s) => !s.done).reduce((n, s) => n + s.hours, 0);
  const total = goal.steps.reduce((n, s) => n + s.hours, 0);
  let minutes = 0;
  for (const [date, day] of Object.entries(plan.days)) {
    if (date < today || date > goal.targetDate) continue;
    for (const b of day.blocks) {
      if (b.habitId === goal.habitId && !b.status) minutes += b.duration;
    }
  }
  return { total, remaining, planned: minutes / 60, ok: minutes / 60 >= remaining };
}

export function streak(state, habitId, today) {
  let count = 0;
  for (let d = today; d >= state.settings.startDate; d = addDays(d, -1)) {
    const mine = buildDay(state, d).blocks.filter((b) => b.habitId === habitId && !b.optional);
    if (!mine.length) continue;
    if (mine.some(isDone)) count++;
    else if (d !== today || mine.some((b) => b.status === 'missed')) break;
  }
  return count;
}
