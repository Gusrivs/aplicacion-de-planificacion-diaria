import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/defaults.js';
import { buildPlan, diffPlans, streak, taskRemaining } from '../js/scheduler.js';
import { toMin, addDays, dateRange } from '../js/dates.js';

const MON = '2030-03-04'; // un lunes cualquiera
const make = () => {
  const s = defaultState(MON);
  s.settings.protected.push({ days: [6], start: toMin('14:00'), end: toMin('23:00') });
  return s;
};
const plan = (s, today = MON) => buildPlan(s, MON, addDays(MON, 13), today);
const of = (day, id) => day.blocks.filter((b) => b.habitId === id);
const overlaps = (day) => day.blocks.filter((a, i) => day.blocks.slice(i + 1)
  .some((b) => a.start < b.start + b.duration && b.start < a.start + a.duration));
const gymDays = (p) => dateRange(MON, addDays(MON, 6))
  .filter((d) => of(p.days[d], 'gym').some((b) => !b.optional)).length;

test('semana base: sin solapes, gym 3 y ventanas libres respetadas', () => {
  const p = plan(make());
  for (const d of dateRange(MON, addDays(MON, 6))) assert.deepEqual(overlaps(p.days[d]), [], d);
  assert.equal(gymDays(p), 3);
  for (const d of ['2030-03-09', '2030-03-10']) {
    assert.ok(!p.days[d].blocks.some((b) => ['estudio', 'gym', 'idiomas'].includes(b.habitId)), d);
  }
  assert.deepEqual(p.warnings, []);
});

test('evento reubica hábitos, no mueve comidas ni genera solapes', () => {
  const s = make();
  s.events.push({ id: '1', title: 'Salida', date: MON, start: toMin('16:00'), duration: 180 });
  const day = plan(s).days[MON];
  assert.deepEqual(overlaps(day), []);
  assert.equal(day.blocks.find((b) => b.key === 'e:1').start, toMin('16:00'));
  assert.equal(day.blocks.find((b) => b.key === 'comida').start, toMin('14:00'));
  assert.equal(of(day, 'estudio').length, 2);
  assert.equal(of(day, 'gym').length, 1);
});

test('si no cabe, se sacrifica primero lo de menor prioridad', () => {
  const s = make();
  s.events.push({ id: '1', title: 'Casi todo el día', date: MON, start: toMin('10:45'), duration: 420 });
  const day = plan(s).days[MON];
  assert.deepEqual(overlaps(day), []);
  assert.equal(of(day, 'estudio').length, 2);
  assert.ok(day.dropped.length > 0);
  assert.ok(!day.dropped.some((d) => d.habitId === 'estudio'));
});

test('gym saltado el lunes se repone en la semana', () => {
  const s = make();
  s.overrides[MON] = { skips: ['gym:0'] };
  assert.equal(gymDays(plan(s)), 3);
});

test('turno temprano recorre el desayuno y el estudio', () => {
  const s = make();
  s.overrides[MON] = { shift: { until: toMin('10:00') } };
  const day = plan(s).days[MON];
  assert.deepEqual(overlaps(day), []);
  assert.equal(day.blocks.find((b) => b.key === 'desayuno').start, toMin('10:00'));
  assert.equal(of(day, 'estudio').length, 2);
});

test('voy tarde: nada pendiente queda antes de la nueva hora', () => {
  const s = make();
  s.overrides[MON] = { delay: { from: toMin('09:00'), by: 60 } };
  const day = plan(s).days[MON];
  assert.deepEqual(overlaps(day), []);
  assert.ok(of(day, 'estudio').every((b) => b.start >= toMin('10:00')));
});

test('tareas: se reparten, respetan prioridad y descuentan lo hecho', () => {
  const s = make();
  s.tasks.push({ id: 'b', title: 'Baja', duration: 60, priority: 1 });
  s.tasks.push({ id: 'a', title: 'Alta', duration: 180, priority: 3 });
  const p = plan(s);
  const first = p.days[MON].blocks.find((b) => b.kind === 'tarea');
  assert.equal(first.taskId, 'a');
  const total = Object.values(p.days).flatMap((d) => d.blocks)
    .filter((b) => b.taskId === 'a').reduce((n, b) => n + b.duration, 0);
  assert.equal(total, 180);
  s.log[MON] = { [first.key]: { ...first, status: 'done', minutes: first.duration } };
  assert.equal(taskRemaining(s, s.tasks[1]), 180 - first.duration);
});

test('lo registrado no se mueve aunque cambie el hábito', () => {
  const s = make();
  const block = of(plan(s).days[MON], 'estudio')[0];
  s.log[MON] = { [block.key]: { ...block, status: 'done', minutes: 90 } };
  s.habits.find((h) => h.id === 'estudio').slots = [toMin('18:00')];
  const day = plan(s).days[MON];
  assert.equal(of(day, 'estudio')[0].start, toMin('09:00'));
  assert.equal(streak(s, 'estudio', MON), 1);
});

test('el modo programado entra en su fecha y las clases no se mueven', () => {
  const s = make();
  s.settings.modeSchedule.push({ from: '2030-04-01', mode: 'clases' });
  s.routine.push({ id: 'clase', title: 'Clase', category: 'clases', days: [1],
    start: toMin('08:30'), duration: 360, modes: ['clases'] });
  const day = buildPlan(s, '2030-04-01', '2030-04-07', '2030-04-01').days['2030-04-01'];
  assert.equal(day.mode, 'clases');
  assert.equal(day.blocks.find((b) => b.key === 'clase').start, toMin('08:30'));
});

test('diff describe lo que cambia', () => {
  const s = make();
  const before = plan(s);
  s.events.push({ id: '1', title: 'Cine', date: MON, start: toMin('17:00'), duration: 120 });
  const changes = diffPlans(before, plan(s), MON, MON);
  assert.ok(changes.some((c) => c.type === 'agrega' && c.title === 'Cine'));
  assert.ok(changes.some((c) => c.type === 'mueve' && c.title === 'Gimnasio'));
});

test('cambio a media tarde no reubica bloques en horas ya pasadas', () => {
  const s = make();
  s.events.push({ id: '1', title: 'Salida', date: MON, start: toMin('17:00'), duration: 120 });
  s.overrides[MON] = { now: toMin('16:30') };
  const day = plan(s).days[MON];
  assert.deepEqual(overlaps(day), []);
  assert.ok(of(day, 'gym').every((b) => b.start >= toMin('16:30')));
});
