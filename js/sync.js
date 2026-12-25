// Comunicación con el Apps Script (ver apps-script/Code.gs).
import { store } from './store.js';

async function call(action, payload = {}) {
  const { url, key } = store.sync;
  if (!url || !key) throw new Error('Configura la URL y la clave en Más → Google');
  // Cuerpo como texto plano: evita el preflight CORS que Apps Script no atiende
  const res = await fetch(url, { method: 'POST', body: JSON.stringify({ key, action, ...payload }) });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Error en el script');
  return data;
}

export const isConfigured = () => !!(store.sync.url && store.sync.key);

async function push(remoteStamp) {
  const stamp = store.state.updatedAt || Date.now();
  store.state.updatedAt = stamp;
  store.persist();
  await call('save', { state: { ...store.state, timer: null }, base: remoteStamp });
  store.saveSync({ lastSync: stamp });
  return 'subido';
}

function pull(remote) {
  store.saveSync({ lastSync: remote.updatedAt });
  store.replace({ ...remote, timer: store.state.timer });
  return 'descargado';
}

// prefer: 'local' | 'remote' resuelve un conflicto
export async function syncNow(prefer) {
  const before = store.state.updatedAt;
  const { state: remote } = await call('load');
  // Si editaste mientras respondía Google, no pisar ese cambio
  if (store.state.updatedAt !== before) return 'pendiente';
  const { lastSync } = store.sync;
  const localChanged = store.state.updatedAt > 0 && store.state.updatedAt !== lastSync;
  if (!remote) return push(null);
  const remoteChanged = remote.updatedAt !== lastSync;
  if (prefer === 'local') return push(remote.updatedAt);
  if (prefer === 'remote' || (remoteChanged && !localChanged)) return pull(remote);
  if (localChanged && !remoteChanged) return push(remote.updatedAt);
  return localChanged ? 'conflicto' : 'al día';
}

export const sendCalendar = (from, to, blocks) => call('calendar', { from, to, blocks });
