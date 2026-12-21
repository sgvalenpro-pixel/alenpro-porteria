// ═══════════════════════════════════════════════════════════════
// APu Control de Horas — Motor de cálculo (ALEN+PRO)
// Clasifica las horas trabajadas en conceptos SIESA y arma el NMBATCH.
// Borrador v0.1 — diciembre 2026
// ═══════════════════════════════════════════════════════════════

// Bogotá: UTC-5 todo el año (sin horario de verano)
export const OFFSET_MS = -5 * 60 * 60 * 1000;

// Turnos que registra portería. ini/fin en hora local; si fin <= ini, termina al día siguiente.
export const TURNOS = {
  '6-1':  { ini: '06:00', fin: '13:00', nombre: '6-1 · 06:00–13:00' },
  '1-8':  { ini: '13:00', fin: '20:00', nombre: '1-8 · 13:00–20:00' },
  '8-3':  { ini: '08:00', fin: '15:00', nombre: '8-3 · 08:00–15:00' },
  '10-5': { ini: '22:00', fin: '05:00', nombre: '10-5 · 22:00–05:00' },
  '2-10': { ini: '14:00', fin: '22:00', nombre: '2-10 · 14:00–22:00' },
  '10-6': { ini: '22:00', fin: '06:00', nombre: '10-6 · 22:00–06:00' },
  '6-2':  { ini: '06:00', fin: '14:00', nombre: '6-2 · 06:00–14:00' },
  '8-12': { ini: '08:00', fin: '12:00', nombre: '8-12 · 08:00–12:00 (sábado)' },
  '2-4':  { ini: '14:00', fin: '16:00', nombre: '2-4 · 14:00–16:00 (jornada partida)' },
  // Personal administrativo: un solo registro de entrada y salida; el almuerzo (pausa) no se paga
  'ADM':   { ini: '07:30', fin: '16:30', pausa: ['12:00', '13:30'], nombre: 'ADM · 07:30–12:00 y 13:30–16:30 (administrativo)' },
  'ADM-S': { ini: '07:30', fin: '12:00', nombre: 'ADM-S · 07:30–12:00 (administrativo sábado)' },
};
export const TURNOS_ORDEN = ['6-1', '1-8', '8-3', '10-5', '2-10', '10-6', '6-2', '8-12', '2-4', 'ADM', 'ADM-S'];

// Horarios fijos: el empleado no necesita programación semanal; el turno sale del día.
// Lunes a viernes ADM (7,5 h) + sábado ADM-S (4,5 h) = 42 h semanales.
export const HORARIOS_FIJOS = {
  ADMINISTRATIVO: { nombre: 'Administrativo (L-V 07:30–12:00 y 13:30–16:30 · sáb 07:30–12:00)', habil: 'ADM', sabado: 'ADM-S' },
};
/** Turno que le toca a un empleado de horario fijo en una fecha ('DESC' domingos y festivos), o null */
export function turnoFijo(emp, fecha, festivos = FESTIVOS) {
  const H = emp && HORARIOS_FIJOS[emp.horarioFijo];
  if (!H) return null;
  if (esDominicalOFestivo(fecha, festivos)) return 'DESC';
  const [y, mo, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === 6 ? H.sabado : H.habil;
}

/** Código de turno para un horario: el de la lista si existe ('6-1'), si no 'HH:MM-HH:MM' */
export function codigoTurno(ini, fin) {
  const f = h => { const [a, b] = String(h).split(':'); return `${String(+a).padStart(2, '0')}:${b}`; };
  ini = f(ini); fin = f(fin);
  const k = Object.keys(TURNOS).find(c => TURNOS[c].ini === ini && TURNOS[c].fin === fin);
  return k || `${ini}-${fin}`;
}
/** Definición {ini, fin, nombre} de un código: de la lista o un horario 'HH:MM-HH:MM' */
export function definicionTurno(codigo) {
  if (TURNOS[codigo]) return TURNOS[codigo];
  const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(String(codigo || ''));
  return m ? { ini: m[1], fin: m[2], nombre: `${m[1]}–${m[2]}` } : null;
}
/** Partes de un turno programado: jornada partida 'A+B' → ['A','B'] */
export const partesTurno = codigo => String(codigo || '').split('+').filter(Boolean);
/** Con entrada anticipada autorizada (caldera 6-1 desde 05:00), el horario '05:00-13:00' de la
 *  programación equivale al turno 6-1: la hora de 05:00 a 06:00 se paga como extra autorizada. */
export function equivalenteAutorizado(codigo, aut) {
  if (!aut || !aut.desde || !aut.turno || !TURNOS[aut.turno]) return codigo;
  return codigo === codigoTurno(aut.desde, TURNOS[aut.turno].fin) ? aut.turno : codigo;
}
export const nombreTurno = codigo => partesTurno(codigo).map(c => definicionTurno(c)?.nombre || c).join(' y ');

// Novedades de 12 h: las asigna Talento Humano en la revisión, no el portero.
// ord = tramo ordinario; desde finOrd hasta fin = horas extra (aprobadas por la novedad).
export const NOVEDADES = {
  '12H-D': { ini: '06:00', finOrd: '14:00', fin: '18:00', nombre: 'Novedad 12 h día (06:00–18:00)' },
  '12H-N': { ini: '18:00', finOrd: '02:00', fin: '06:00', nombre: 'Novedad 12 h noche (18:00–06:00)' },
};

// Festivos oficiales (los domingos se detectan aparte)
export const FESTIVOS = new Set([
  // 2026 (18)
  '2026-01-01', '2026-01-12', '2026-03-23', '2026-04-02', '2026-04-03', '2026-05-01',
  '2026-05-18', '2026-06-08', '2026-06-15', '2026-06-29', '2026-07-20', '2026-08-07',
  '2026-08-17', '2026-10-12', '2026-11-02', '2026-11-16', '2026-12-08', '2026-12-25',
  // 2027 (19)
  '2027-01-01', '2027-01-11', '2027-03-22', '2027-03-25', '2027-03-26', '2027-05-01',
  '2027-05-10', '2027-05-31', '2027-06-07', '2027-07-05', '2027-07-12', '2027-07-20',
  '2027-08-07', '2027-08-16', '2027-10-18', '2027-11-01', '2027-11-15', '2027-12-08',
  '2027-12-25',
]);

// Conceptos SIESA en el orden de la hoja HORAS
export const CONCEPTOS = [
  { cod: '001', nombre: 'HORAS ORDINARIO DIURNA' },
  { cod: '002', nombre: 'HORAS ORDINARIO NOCTURNA' },
  { cod: '006', nombre: 'HORA EXTRA DIURNA ORDINARIA' },
  { cod: '007', nombre: 'HORA EXTRA NOCTURNA ORDINARIA' },
  { cod: '010', nombre: 'ORDINARIAS DOMINICALES Y FESTIVAS DIURNAS' },
  { cod: '015', nombre: 'ORDINARIA FESTIVA NOCTURNA' },
  { cod: '013', nombre: 'HORAS RECARGO NOCTURNO' },
  { cod: '008', nombre: 'HORA EXTRA FESTIVA DIURNA' },
  { cod: '009', nombre: 'HORA EXTRA FESTIVA NOCTURNA' },
];
// Conceptos que viajan en el NMBATCH (igual que la macro: columnas E a K de HORAS)
export const CONCEPTOS_NMBATCH = ['006', '007', '010', '015', '013', '008', '009'];

export const CONFIG_DEFECTO = {
  toleranciaMin: 10,          // diferencia frente al turno que no genera tardanza ni extra
  redondeoExtraMin: 15,       // las extras se cuentan en bloques completos de 15 min
  nocturnaDesde: 19,          // 7:00 p. m. (Ley 2466 de 2025)
  nocturnaHasta: 6,           // 6:00 a. m.
  maxExtraDiaMin: 120,        // alerta legal: 2 h extra por día
  // Igual que la hoja LIQ actual: 013 = 002 + 007 + 009
  recargoNocturnoIncluyeExtras: true,
};

// ─── Fechas y horas en hora de Bogotá ─────────────────────────
const MIN = 60 * 1000;

function hm(str) { const [h, m] = str.split(':').map(Number); return h * 60 + m; }

/** Fecha 'YYYY-MM-DD' + 'HH:MM' local → epoch ms (UTC). diasExtra suma días. */
export function localAEpoch(fecha, hora, diasExtra = 0) {
  const [y, mo, d] = fecha.split('-').map(Number);
  const [h, mi] = hora.split(':').map(Number);
  return Date.UTC(y, mo - 1, d + diasExtra, h, mi) - OFFSET_MS;
}

/** Epoch ms → partes en hora local de Bogotá */
export function partesLocales(ms) {
  const d = new Date(ms + OFFSET_MS);
  const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, da = d.getUTCDate();
  return {
    fecha: `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`,
    hora: d.getUTCHours(), minuto: d.getUTCMinutes(), diaSemana: d.getUTCDay(),
    hhmm: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
  };
}

export function fechaLocalHoy(ms = Date.now()) { return partesLocales(ms).fecha; }

export function sumarDias(fecha, n) {
  const [y, mo, d] = fecha.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function esDominicalOFestivo(fecha, festivos = FESTIVOS) {
  if (festivos.has(fecha)) return true;
  const [y, mo, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === 0;
}

/** Ventana [ini, fin] en epoch ms de un turno o novedad iniciado en `fecha` */
export function ventana(fecha, ini, fin) {
  const a = localAEpoch(fecha, ini);
  const b = localAEpoch(fecha, fin, hm(fin) <= hm(ini) ? 1 : 0);
  return [a, b];
}

// ─── Clasificación minuto a minuto ────────────────────────────
function vacio() { const o = {}; CONCEPTOS.forEach(c => (o[c.cod] = 0)); return o; }

function clasificar(desde, hasta, tipo, acc, cfg, festivos) {
  for (let t = desde; t < hasta; t += MIN) {
    const p = partesLocales(t);
    const noc = p.hora >= cfg.nocturnaDesde || p.hora < cfg.nocturnaHasta;
    const fest = esDominicalOFestivo(p.fecha, festivos);
    if (tipo === 'ord') {
      if (!fest && !noc) acc['001']++;
      else if (!fest && noc) { acc['002']++; acc['013']++; }
      else if (fest && !noc) acc['010']++;
      else acc['015']++;
    } else {
      if (!fest && !noc) acc['006']++;
      else if (!fest && noc) { acc['007']++; if (cfg.recargoNocturnoIncluyeExtras) acc['013']++; }
      else if (fest && !noc) acc['008']++;
      else { acc['009']++; if (cfg.recargoNocturnoIncluyeExtras) acc['013']++; }
    }
  }
}

function bloques(min, red) { return red > 0 ? Math.floor(min / red) * red : min; }

/**
 * Calcula un día (una marcación).
 * m = { fecha, turno, entradaTS, salidaTS, novedad?, aprobadoAntes?, aprobadoDespues? }
 * autorizacion = { turno, desde: 'HH:MM' } entrada anticipada permanente del empleado (p. ej. caldera)
 * Devuelve minutos por concepto + datos de control.
 */
export function calcularDia(m, autorizacion = null, cfgIn = {}, festivos = FESTIVOS) {
  const cfg = { ...CONFIG_DEFECTO, ...cfgIn };
  const tol = cfg.toleranciaMin * MIN;
  const r = {
    min: vacio(), alertas: [], tardanzaMin: 0, salidaAnticipadaMin: 0,
    extraAntesMin: 0, extraDespuesMin: 0, pendienteAntesMin: 0, pendienteDespuesMin: 0,
    trabajadoMin: 0,
  };
  if (!m.entradaTS) { r.alertas.push('SIN_ENTRADA'); return r; }
  if (!m.salidaTS) { r.alertas.push('SIN_SALIDA'); return r; }
  if (m.salidaTS <= m.entradaTS) { r.alertas.push('SALIDA_ANTES_DE_ENTRADA'); return r; }

  let e = m.entradaTS, s = m.salidaTS;
  r.trabajadoMin = Math.round((s - e) / MIN);
  const extras = [];   // [desde, hasta]

  if (m.novedad && NOVEDADES[m.novedad]) {
    const N = NOVEDADES[m.novedad];
    const [ini, fin] = ventana(m.fecha, N.ini, N.fin);
    const finOrd = localAEpoch(m.fecha, N.finOrd, hm(N.finOrd) <= hm(N.ini) ? 1 : 0);
    if (Math.abs(e - ini) <= tol) e = ini;
    if (Math.abs(s - fin) <= tol) s = fin;
    if (e > ini) r.tardanzaMin = Math.round((e - ini) / MIN);
    if (s < fin) r.salidaAnticipadaMin = Math.round((fin - s) / MIN);
    const o0 = Math.max(e, ini), o1 = Math.min(s, finOrd);
    if (o1 > o0) clasificar(o0, o1, 'ord', r.min, cfg, festivos);
    const x0 = Math.max(e, finOrd), x1 = Math.min(s, fin);
    if (x1 > x0) {
      const len = bloques(Math.round((x1 - x0) / MIN), cfg.redondeoExtraMin);
      if (len > 0) { extras.push([x0, x0 + len * MIN]); r.extraDespuesMin += len; }
    }
    // Lo que pase de la novedad requiere aprobación
    if (s > fin) {
      const len = bloques(Math.round((s - fin) / MIN), cfg.redondeoExtraMin);
      if (m.aprobadoDespues) { if (len > 0) { extras.push([fin, fin + len * MIN]); r.extraDespuesMin += len; } }
      else r.pendienteDespuesMin = len;
    }
    if (e < ini) {
      const len = bloques(Math.round((ini - e) / MIN), cfg.redondeoExtraMin);
      if (m.aprobadoAntes) { if (len > 0) { extras.push([ini - len * MIN, ini]); r.extraAntesMin += len; } }
      else r.pendienteAntesMin = len;
    }
  } else {
    const T = definicionTurno(m.turno);
    if (!T) { r.alertas.push('TURNO_DESCONOCIDO'); return r; }
    const [ini, fin] = ventana(m.fecha, T.ini, T.fin);
    const [p0, p1] = T.pausa ? ventana(m.fecha, T.pausa[0], T.pausa[1]) : [0, 0];
    const enPausa = (a, b) => Math.max(0, Math.min(b, p1) - Math.max(a, p0));   // ms de [a,b] dentro de la pausa
    if (Math.abs(e - ini) <= tol) e = ini;
    if (Math.abs(s - fin) <= tol) s = fin;
    if (e > ini) r.tardanzaMin = Math.round((e - ini - enPausa(ini, e)) / MIN);
    if (s < fin) r.salidaAnticipadaMin = Math.round((fin - s - enPausa(s, fin)) / MIN);
    if (T.pausa) r.trabajadoMin = Math.round((m.salidaTS - m.entradaTS - enPausa(m.entradaTS, m.salidaTS)) / MIN);

    const o0 = Math.max(e, ini), o1 = Math.min(s, fin);
    if (T.pausa) {
      if (Math.min(o1, p0) > o0) clasificar(o0, Math.min(o1, p0), 'ord', r.min, cfg, festivos);
      if (o1 > Math.max(o0, p1)) clasificar(Math.max(o0, p1), o1, 'ord', r.min, cfg, festivos);
    } else if (o1 > o0) clasificar(o0, o1, 'ord', r.min, cfg, festivos);

    // Antes del turno
    if (e < ini) {
      let desdeAut = null;
      if (autorizacion && autorizacion.desde && (!autorizacion.turno || autorizacion.turno === m.turno)) {
        desdeAut = localAEpoch(m.fecha, autorizacion.desde, hm(autorizacion.desde) > hm(T.ini) ? -1 : 0);
      }
      if (m.aprobadoAntes) {
        const len = bloques(Math.round((ini - e) / MIN), cfg.redondeoExtraMin);
        if (len > 0) { extras.push([ini - len * MIN, ini]); r.extraAntesMin += len; }
      } else if (desdeAut !== null) {
        const inicioPagable = Math.max(e, desdeAut - tol) <= desdeAut ? desdeAut : Math.max(e, desdeAut);
        const len = bloques(Math.round((ini - inicioPagable) / MIN), cfg.redondeoExtraMin);
        if (len > 0) { extras.push([ini - len * MIN, ini]); r.extraAntesMin += len; }
        const sobra = Math.round((desdeAut - e) / MIN);
        if (sobra > cfg.toleranciaMin) r.pendienteAntesMin = bloques(sobra, cfg.redondeoExtraMin);
      } else {
        r.pendienteAntesMin = bloques(Math.round((ini - e) / MIN), cfg.redondeoExtraMin);
      }
    }
    // Después del turno
    if (s > fin) {
      const len = bloques(Math.round((s - fin) / MIN), cfg.redondeoExtraMin);
      if (m.aprobadoDespues) { if (len > 0) { extras.push([fin, fin + len * MIN]); r.extraDespuesMin += len; } }
      else r.pendienteDespuesMin = len;
    }
  }

  for (const [a, b] of extras) clasificar(a, b, 'extra', r.min, cfg, festivos);

  // Tramos de extra para el FOR-TH-018: aprobados (exactos) y pendientes (desde la marcación real)
  r.minPendiente = vacio();
  r.tramosExtra = extras.map(([a, b]) => ({ desde: a, hasta: b, estado: 'aprobada' }));
  if (r.pendienteAntesMin > 0) r.tramosExtra.push({ desde: m.entradaTS, hasta: m.entradaTS + r.pendienteAntesMin * MIN, estado: 'pendiente' });
  if (r.pendienteDespuesMin > 0) r.tramosExtra.push({ desde: m.salidaTS - r.pendienteDespuesMin * MIN, hasta: m.salidaTS, estado: 'pendiente' });
  for (const t of r.tramosExtra) if (t.estado === 'pendiente') clasificar(t.desde, t.hasta, 'extra', r.minPendiente, cfg, festivos);
  r.tramosExtra.sort((x, y) => x.desde - y.desde);

  const extraTotal = r.extraAntesMin + r.extraDespuesMin;
  if (r.tardanzaMin > 0) r.alertas.push('TARDANZA');
  if (r.salidaAnticipadaMin > 0) r.alertas.push('SALIDA_ANTICIPADA');
  if (r.pendienteAntesMin + r.pendienteDespuesMin > 0) r.alertas.push('EXTRA_PENDIENTE');
  if (extraTotal > cfg.maxExtraDiaMin) r.alertas.push('EXTRA_SOBRE_LIMITE');
  return r;
}

export function minutosAHoras(min) {
  const o = {};
  for (const k of Object.keys(min)) o[k] = Math.round((min[k] / 60) * 100) / 100;
  return o;
}

export const TEXTO_ALERTA = {
  SIN_ENTRADA: 'Sin entrada',
  SIN_SALIDA: 'Sin salida registrada',
  SALIDA_ANTES_DE_ENTRADA: 'Salida antes de la entrada',
  TURNO_DESCONOCIDO: 'Turno no reconocido',
  TARDANZA: 'Tardanza',
  SALIDA_ANTICIPADA: 'Salida antes de hora',
  EXTRA_PENDIENTE: 'Extra por aprobar',
  EXTRA_SOBRE_LIMITE: 'Más de 2 h extra en el día',
  NO_PROGRAMADO: 'No estaba programado',
  OTRO_TURNO: 'Turno distinto al programado',
  AUSENTE: 'Programado y no ingresó',
};

/** ¿La fecha cae dentro de la vinculación del empleado? (después del ingreso y hasta el retiro) */
export function vinculadoEn(emp, fecha) {
  if (!emp) return true;
  if (emp.fechaIngreso && fecha < emp.fechaIngreso) return false;
  if (emp.retiro && emp.retiro.fecha && fecha > emp.retiro.fecha) return false;
  return true;
}

// ─── Liquidación de un período ────────────────────────────────
/**
 * marcaciones: [{ key, cedula, nombre, fecha, turno, entradaTS, salidaTS, novedad, aprobadoAntes, aprobadoDespues,
 *                 correccion?: { entradaTS?, salidaTS? } }]
 * empleados: { [cedula]: { nombre, cargo, autorizacion? } }
 * programacion: { [fecha]: { [cedula]: { turno } } }
 */
export function liquidarPeriodo({ marcaciones, empleados, programacion, desde, hasta, cfg = {}, festivos = FESTIVOS }) {
  const filas = [];
  const totales = {};
  const vistos = new Set();
  for (const m0 of marcaciones) {
    if (!m0.cedula || !m0.fecha || m0.fecha < desde || m0.fecha > hasta) continue;
    const m = { ...m0, ...(m0.correccion || {}) };
    const emp = empleados[m.cedula] || {};
    m.turno = equivalenteAutorizado(m.turno, emp.autorizacion);
    const r = calcularDia(m, emp.autorizacion || null, cfg, festivos);
    const prog0 = programacion?.[m.fecha]?.[m.cedula]?.turno || turnoFijo(emp, m.fecha, festivos);
    const prog = prog0 && prog0 !== 'DESC' ? partesTurno(prog0).map(t => equivalenteAutorizado(t, emp.autorizacion)).join('+') : prog0;
    // Las horas se calculan siempre con el turno real (m.turno). Si portería registró la novedad
    // de turno (motivo y quién autorizó), el cambio queda justificado y no es una alerta.
    const distinto = !prog || prog === 'DESC' || !partesTurno(prog).includes(m.turno);
    if (distinto && m.novedadTurno) r.cambioTurno = m.novedadTurno;
    else if (!prog) r.alertas.push('NO_PROGRAMADO');
    else if (prog !== 'DESC' && !partesTurno(prog).includes(m.turno)) r.alertas.push('OTRO_TURNO');
    else if (prog === 'DESC') r.alertas.push('NO_PROGRAMADO');
    vistos.add(m.fecha + '|' + m.cedula);
    filas.push({ tipo: 'marcacion', m: m0, efectiva: m, emp, prog, r, horas: minutosAHoras(r.min) });
    const t = (totales[m.cedula] ||= { cedula: m.cedula, nombre: emp.nombre || m.nombre || '', min: vacio(), pendientes: 0, sinSalida: 0, dias: 0 });
    for (const k in r.min) t.min[k] += r.min[k];
    t.pendientes += r.pendienteAntesMin + r.pendienteDespuesMin;
    if (r.alertas.includes('SIN_SALIDA')) t.sinSalida++;
    t.dias++;
  }
  // Ausencias: programado con turno y sin marcación
  for (const fecha of Object.keys(programacion || {})) {
    if (fecha < desde || fecha > hasta) continue;
    for (const [cedula, p] of Object.entries(programacion[fecha] || {})) {
      if (!p || !p.turno || p.turno === 'DESC') continue;
      if (vistos.has(fecha + '|' + cedula)) continue;
      const emp = empleados[cedula] || {};
      if (!vinculadoEn(emp, fecha)) continue;
      filas.push({ tipo: 'ausencia', m: { cedula, fecha, nombre: emp.nombre || '' }, emp, prog: p.turno,
        r: { alertas: ['AUSENTE'], min: vacio() }, horas: minutosAHoras(vacio()) });
    }
  }
  // Ausencias de horario fijo (administrativos), hasta ayer: el día de hoy aún puede llegar
  const hoy = fechaLocalHoy();
  for (const [cedula, emp] of Object.entries(empleados || {})) {
    if (!emp || !emp.horarioFijo || emp.controlHoras === false || (emp.activo === false && !emp.retiro)) continue;
    for (let f = desde; f <= hasta && f < hoy; f = sumarDias(f, 1)) {
      if (vistos.has(f + '|' + cedula) || programacion?.[f]?.[cedula] || !vinculadoEn(emp, f)) continue;
      const t = turnoFijo(emp, f, festivos);
      if (!t || t === 'DESC') continue;
      filas.push({ tipo: 'ausencia', m: { cedula, fecha: f, nombre: emp.nombre || '' }, emp, prog: t,
        r: { alertas: ['AUSENTE'], min: vacio() }, horas: minutosAHoras(vacio()) });
    }
  }
  filas.sort((a, b) => (a.m.fecha || '').localeCompare(b.m.fecha || '') ||
    (a.emp.nombre || a.m.nombre || '').localeCompare(b.emp.nombre || b.m.nombre || ''));
  const resumen = Object.values(totales)
    .map(t => ({ ...t, horas: minutosAHoras(t.min) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  return { filas, resumen };
}

// ─── NMBATCH (mismo layout de 135 caracteres de la macro actual) ─
export function lineaNMBATCH(cedula, concepto, horas) {
  const ced = (String(cedula).trim() + ' '.repeat(13)).slice(0, 13);
  const cant = String(Math.round(horas * 100)).padStart(6, '0');
  if (cant.length > 6) throw new Error(`Cantidad fuera de rango para ${cedula} ${concepto}: ${horas}`);
  return ced + '  ' + concepto + ' '.repeat(11) + ' '.repeat(43) + cant + '+' +
    '0000000000000+000        0000000000000                  ';
}

export function generarNMBATCH(resumen) {
  const lineas = [];
  for (const t of resumen) {
    for (const c of CONCEPTOS_NMBATCH) {
      const h = t.horas[c];
      if (h > 0) lineas.push(lineaNMBATCH(t.cedula, c, h));
    }
  }
  return lineas.join('\r\n') + (lineas.length ? '\r\n' : '');
}
