// Estado local primero: la app funciona sin internet; Sheets es la copia.
import { defaultState } from './defaults.js';
import { todayStr } from './dates.js';

const KEY = 'planificador.state';
const SYNC_KEY = 'planificador.sync';
const history = [];
const listeners = [];

const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};

if (!read(KEY)) localStorage.setItem(KEY, JSON.stringify(defaultState(todayStr())));

export const store = {
  state: read(KEY) ?? defaultState(todayStr()),
  sync: read(SYNC_KEY) ?? { url: '', key: '', lastSync: null },

  onChange(fn) { listeners.push(fn); },

  persist() {
    localStorage.setItem(KEY, JSON.stringify(this.state));
    for (const fn of listeners) fn();
  },

  commit(mutate) {
    const draft = structuredClone(this.state);
    mutate(draft);
    this.apply(draft);
  },

  apply(draft) {
    history.push(this.state);
    if (history.length > 20) history.shift();
    draft.updatedAt = Date.now();
    this.state = draft;
    this.persist();
  },

  canUndo: () => history.length > 0,

  undo() {
    if (!history.length) return;
    this.state = history.pop();
    this.state.updatedAt = Date.now();
    this.persist();
  },

  // Estado que viene de Sheets o de un respaldo: conserva su fecha de cambio
  replace(state) {
    history.push(this.state);
    this.state = state;
    this.persist();
  },

  saveSync(patch) {
    Object.assign(this.sync, patch);
    localStorage.setItem(SYNC_KEY, JSON.stringify(this.sync));
  },

  reset() { this.commit((s) => Object.assign(s, defaultState(todayStr()))); },
};
