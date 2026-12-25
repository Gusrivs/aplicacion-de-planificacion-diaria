// Rutina de ejemplo. La tuya se carga desde Más → Respaldo → Restaurar copia.
import { toMin } from './dates.js';

const EVERY = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];

const routine = (id, title, category, days, start, duration, extra = {}) => ({
  id, title, category, days, start: toMin(start), duration, modes: null, ...extra,
});

const habit = (id, title, category, days, slots, duration, rank, extra = {}) => ({
  id, title, category, days, slots: slots.map(toMin), duration,
  min: duration, rank, modes: null, from: null, until: null, ...extra,
});

export function defaultState(today) {
  return {
    version: 1,
    updatedAt: 0,
    settings: {
      startDate: today,
      // Ventanas libres: el planificador no reubica nada ahí por su cuenta.
      protected: [{ days: [0], start: toMin('08:00'), end: toMin('23:00') }],
      taskWindow: { days: WEEKDAYS, start: toMin('15:00'), end: toMin('17:00') },
      modeSchedule: [{ from: '2000-01-01', mode: 'normal' }],
    },
    routine: [
      routine('manana', 'Rutina de la mañana', 'rutina', EVERY, '07:00', 60),
      routine('desayuno', 'Desayuno', 'comida', EVERY, '08:00', 30, { shiftable: true }),
      routine('comida', 'Comida', 'comida', EVERY, '14:00', 60, { shiftable: true }),
      routine('cena', 'Cena', 'comida', EVERY, '19:30', 45, { shiftable: true }),
    ],
    habits: [
      habit('estudio', 'Estudio', 'estudio', WEEKDAYS, ['09:00', '10:45'], 90, 5,
        { min: 45, lightMin: 60, modes: ['normal', 'clases', 'trabajo'] }),
      habit('trabajo', 'Trabajo', 'trabajo', WEEKDAYS, ['09:00'], 240, 6,
        { min: 120, modes: ['trabajo'] }),
      habit('gym', 'Gimnasio', 'gym', [1, 3, 5], ['17:30'], 90, 4,
        { min: 60, weeklyMin: 3, weeklyTarget: 4, optionalDay: 4, optionalStart: toMin('18:30') }),
      habit('idiomas', 'Idiomas', 'idiomas', WEEKDAYS, ['13:00'], 45, 3, { min: 20, lightMin: 20 }),
      habit('cardio', 'Cardio', 'cardio', [2, 4], ['17:30'], 30, 2,
        { min: 20, weeklyMin: 2, weeklyTarget: 2, avoid: 'gym' }),
      habit('lectura', 'Lectura', 'lectura', EVERY, ['22:00'], 30, 1, { min: 10, lightMin: 10 }),
    ],
    goals: [
      {
        id: 'g_ejemplo', name: 'Meta de ejemplo', habitId: 'estudio', targetDate: '', status: 'active',
        steps: [
          { id: 's1', title: 'Primer tema', hours: 3, done: false },
          { id: 's2', title: 'Segundo tema', hours: 4, done: false },
        ],
      },
    ],
    tasks: [],
    events: [],
    overrides: {},
    log: {},
    timer: null,
  };
}
