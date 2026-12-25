// API del Planificador sobre tu Google Sheet. Instalación: ver README.md
// La clave se define en Configuración del proyecto → Propiedades del script → CLAVE

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const CALENDARIO = 'Planificador';

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const req = JSON.parse(e.postData.contents);
    const clave = PropertiesService.getScriptProperties().getProperty('CLAVE');
    if (!clave || req.key !== clave) return json({ ok: false, error: 'Clave incorrecta' });
    lock.waitLock(20000);
    if (req.action === 'load') return json({ ok: true, state: load() });
    if (req.action === 'save') return save(req);
    if (req.action === 'calendar') return json({ ok: true, ...calendar(req) });
    return json({ ok: false, error: 'Acción desconocida' });
  } catch (error) {
    return json({ ok: false, error: String(error) });
  } finally {
    lock.releaseLock();
  }
}

const json = (data) => ContentService.createTextOutput(JSON.stringify(data))
  .setMimeType(ContentService.MimeType.JSON);

function sheet(name) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  return book.getSheetByName(name) || book.insertSheet(name);
}

// El estado completo vive en la pestaña "estado", partido en celdas (límite de 50 000 caracteres)
function load() {
  const s = sheet('estado');
  if (!s.getLastRow()) return null;
  return JSON.parse(s.getRange(1, 1, s.getLastRow(), 1).getValues().map((r) => r[0]).join(''));
}

function save(req) {
  const current = load();
  if (current && current.updatedAt !== req.base) {
    return json({ ok: false, error: 'Hubo cambios en otro dispositivo; vuelve a sincronizar' });
  }
  const text = JSON.stringify(req.state);
  const rows = [];
  // El prefijo ' evita que un trozo se interprete como fórmula
  for (let i = 0; i < text.length; i += 45000) rows.push(["'" + text.slice(i, i + 45000)]);
  const s = sheet('estado');
  s.clearContents();
  s.getRange(1, 1, rows.length, 1).setValues(rows);
  mirror(req.state);
  return json({ ok: true });
}

// Pestañas legibles (solo de consulta: editarlas no cambia la app)
function mirror(state) {
  const hora = (m) => Utilities.formatString('%02d:%02d', Math.floor(m / 60), m % 60);
  const dias = (list) => list.map((d) => DIAS[d]).join(' ');
  table('tareas', ['Tarea', 'Minutos', 'Prioridad', 'Límite', 'Completada'],
    state.tasks.map((t) => [t.title, t.duration, t.priority, t.due || '', t.done ? 'Sí' : 'No']));
  table('metas', ['Meta', 'Estado', 'Fecha objetivo', 'Temas listos', 'Temas'],
    state.goals.map((g) => [g.name, g.status, g.targetDate || '', g.steps.filter((x) => x.done).length, g.steps.length]));
  table('habitos', ['Hábito', 'Días', 'Horas', 'Minutos', 'Prioridad', 'Desde', 'Hasta'],
    state.habits.map((h) => [h.title, dias(h.days), h.slots.map(hora).join(', '), h.duration, h.rank, h.from || '', h.until || '']));
  table('plantillas', ['Bloque fijo', 'Días', 'Hora', 'Minutos'],
    state.routine.map((r) => [r.title, dias(r.days), hora(r.start), r.duration]));
  table('eventos', ['Evento', 'Fecha', 'Hora', 'Minutos'],
    state.events.map((e) => [e.title, e.date, hora(e.start), e.duration]));
  table('registro', ['Fecha', 'Actividad', 'Estado', 'Minutos', 'Motivo'],
    Object.keys(state.log).sort().reduce((rows, d) => rows.concat(Object.values(state.log[d])
      .map((b) => [d, b.title, b.status, b.minutes, b.reason || ''])), []));
}

function table(name, header, rows) {
  const safe = (v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v);
  const data = [header].concat(rows.map((r) => r.map(safe)));
  const s = sheet(name);
  s.clearContents();
  s.getRange(1, 1, data.length, header.length).setNumberFormat('@').setValues(data);
}

// Sincroniza el calendario propio "Planificador" para tener avisos en el celular
function calendar(req) {
  const cal = CalendarApp.getCalendarsByName(CALENDARIO)[0] || CalendarApp.createCalendar(CALENDARIO);
  const at = (date, min) => {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d, Math.floor(min / 60), min % 60);
  };
  const id = (title, start, end) => [title, start.getTime(), end.getTime()].join('|');
  const wanted = new Map(req.blocks.map((b) => {
    const start = at(b.date, b.start);
    const end = at(b.date, b.start + b.duration);
    return [id(b.title, start, end), { title: b.title, start, end }];
  }));
  let removed = 0;
  for (const event of cal.getEvents(at(req.from, 0), at(req.to, 24 * 60))) {
    const key = id(event.getTitle(), event.getStartTime(), event.getEndTime());
    if (wanted.has(key)) wanted.delete(key);
    else { event.deleteEvent(); removed++; }
  }
  for (const b of wanted.values()) {
    cal.createEvent(b.title, b.start, b.end).addPopupReminder(5);
    Utilities.sleep(150);
  }
  return { created: wanted.size, removed };
}
