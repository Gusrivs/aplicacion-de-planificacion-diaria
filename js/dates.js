// Fechas como 'YYYY-MM-DD' y horas como minutos desde medianoche.
const pad = (n) => String(n).padStart(2, '0');
const toUTC = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
};

export const todayStr = (now = new Date()) =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const nowMin = (now = new Date()) => now.getHours() * 60 + now.getMinutes();
export const addDays = (s, n) => {
  const d = toUTC(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const weekday = (s) => toUTC(s).getUTCDay(); // 0 = domingo
export const weekStart = (s) => addDays(s, -((weekday(s) + 6) % 7)); // lunes
export const dateRange = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
export const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const toHHMM = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
export const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
export const DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
export const formatDate = (s) =>
  toUTC(s).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });
