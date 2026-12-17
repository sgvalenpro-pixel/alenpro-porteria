// ═══════════════════════════════════════════════════════════════
// APu Portería — Lector del Excel de programación de producción
// Lee las hojas tal como las arma producción (bloques EXTRUSIÓN, RECIBO,
// PLANTA…, fila "FECHA=", columnas con horario, nombres abreviados) y
// propone la programación por persona y día para revisar antes de guardar.
// ═══════════════════════════════════════════════════════════════
import { codigoTurno, definicionTurno, partesTurno } from './motor.js';

export const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/\s+/g, ' ').trim();

const MESES = { ENE: 1, ENERO: 1, FEB: 2, FEBRERO: 2, MAR: 3, MARZO: 3, ABR: 4, ABRIL: 4, MAY: 5, MAYO: 5,
  JUN: 6, JUNIO: 6, JUL: 7, JULIO: 7, AGO: 8, AGOSTO: 8, SEP: 9, SEPT: 9, SEPTIEMBRE: 9, SETIEMBRE: 9,
  OCT: 10, OCTUBRE: 10, NOV: 11, NOVIEMBRE: 11, DIC: 12, DICIEMBRE: 12 };
const IGNORAR = ['LOSERCOL', 'CONTRATISTA', 'CONTRATISTAS', 'TEMPORAL'];
const RE_HORA = /(\d{1,2})\s*:\s*(\d{2})/g;
const p2 = n => String(n).padStart(2, '0');

/** Horas escritas en un texto → turno ('6-1', '07:00-14:00' o jornada partida 'A+B') y el texto restante */
export function horasDeTexto(texto) {
  const t = String(texto ?? '');
  const horas = [...t.matchAll(RE_HORA)].map(m => `${p2(+m[1])}:${m[2]}`);
  const resto = norm(t.replace(RE_HORA, ' ').replace(/(^|\s)(A|AL|Y)(?=\s|$)/gi, ' ').replace(/[-–:]/g, ' '));
  let turno = null;
  if (horas.length >= 4) turno = codigoTurno(horas[0], horas[1]) + '+' + codigoTurno(horas[2], horas[3]);
  else if (horas.length >= 2) turno = codigoTurno(horas[0], horas[1]);
  return { turno, resto, nHoras: horas.length };
}

/** "DIC 07-09-10-11/2026", "DIC 14 AL 17/2026", "9 - 13 NOVIEMBRE -2026", "NOV 30 - DIC 1-2" → ['2026-12-07', …] */
export function fechasDeTexto(texto, anioDefecto = new Date().getFullYear()) {
  const t = norm(texto).replace(/^FECHA\s*=?\s*/, '');
  let anio = anioDefecto;
  const toks = [];
  for (const m of t.matchAll(/(\d{4})|(\d{1,2})|([A-Z]+)|(-|\/)/g)) {
    if (m[1]) anio = +m[1];
    else if (m[2]) toks.push({ n: +m[2] });
    else if (m[3]) {
      if (MESES[m[3]]) toks.push({ mes: MESES[m[3]] });
      else if (m[3] === 'AL' || m[3] === 'HASTA') toks.push({ al: true });
    }
  }
  // Mes de cada número: el último mes visto antes; si no hay, el primero que aparezca después
  let mes = null;
  const nums = [];
  toks.forEach((k, i) => {
    if (k.mes) mes = k.mes;
    else if (k.n !== undefined) {
      let mm = mes;
      if (!mm) { const sig = toks.slice(i).find(x => x.mes); mm = sig ? sig.mes : null; }
      const prevAl = toks[i - 1]?.al;
      nums.push({ d: k.n, mes: mm, al: !!prevAl });
    }
  });
  if (!nums.length || nums.some(n => !n.mes || n.d < 1 || n.d > 31)) return [];
  const fechas = [];
  const fmt = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`;
  const anioDe = m => (m < nums[0].mes ? anio + 1 : anio);
  const rango = (a, b) => {
    const ini = Date.UTC(anioDe(a.mes), a.mes - 1, a.d), fin = Date.UTC(anioDe(b.mes), b.mes - 1, b.d);
    for (let x = ini; x <= fin && fechas.length < 40; x += 86400000) fechas.push(new Date(x).toISOString().slice(0, 10));
  };
  const hayAl = nums.some(n => n.al);
  if (hayAl) {
    for (let i = 0; i < nums.length; i++) {
      if (nums[i + 1]?.al) { rango(nums[i], nums[i + 1]); i++; }
      else fechas.push(fmt(anioDe(nums[i].mes), nums[i].mes, nums[i].d));
    }
  } else if (nums.length === 2 && nums[0].mes === nums[1].mes && nums[1].d - nums[0].d > 1) {
    rango(nums[0], nums[1]);    // "5-9", "9 - 13": rango
  } else {
    nums.forEach(n => fechas.push(fmt(anioDe(n.mes), n.mes, n.d)));   // "07-09-10-11", "21-22": lista
  }
  return [...new Set(fechas)].sort();
}

// ─── Nombres ──────────────────────────────────────────────
function lev(a, b) {
  if (a === b) return 0;
  const v = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = v[0]; v[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = v[j];
      v[j] = Math.min(v[j] + 1, v[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return v[b.length];
}
export const claveNombre = s => norm(s).replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Busca un nombre abreviado ("CRISTIAN RIOS", "SANTIAGO HERNADEZ") en la lista maestra */
export function buscarEmpleado(texto, empleados, alias = {}) {
  const clave = claveNombre(texto);
  if (!clave) return { estado: 'vacio' };
  if (alias[clave] && empleados[alias[clave]]) return { estado: 'ok', cedula: alias[clave], via: 'alias' };
  const toks = clave.split(' ').filter(t => t.length > 2);
  if (!toks.length) return { estado: 'sin_match', candidatos: [] };
  const cands = [];
  for (const e of Object.values(empleados)) {
    if (!e || e.activo === false) continue;
    const et = claveNombre(e.nombre).split(' ');
    const usados = new Set(); let score = 0, ok = true;
    for (const t of toks) {
      let mejor = -1, dist = 99;
      et.forEach((x, i) => { if (usados.has(i)) return; const d = lev(t, x); if (d < dist) { dist = d; mejor = i; } });
      const tol = t.length >= 6 ? 2 : t.length >= 4 ? 1 : 0;
      if (mejor < 0 || dist > tol) { ok = false; break; }
      usados.add(mejor); score += dist === 0 ? 3 : 3 - dist;
    }
    if (ok) cands.push({ cedula: String(e.cedula), nombre: e.nombre, score });
  }
  cands.sort((a, b) => b.score - a.score);
  if (!cands.length) return { estado: 'sin_match', candidatos: [] };
  if (cands.length === 1 || cands[0].score > cands[1].score) return { estado: 'ok', cedula: cands[0].cedula, candidatos: cands.slice(0, 4) };
  return { estado: 'ambiguo', candidatos: cands.slice(0, 4) };
}

// ─── Hojas ────────────────────────────────────────────────
const esFecha = v => /^FECHA/.test(norm(v));
const esTituloBloque = fila => fila.some(v => /PROGRAMACION SUJETA|AUTOCUIDADO/.test(norm(v)));

/**
 * filas: matriz de la hoja (sheet_to_json header:1). Devuelve los bloques con sus asignaciones.
 * bloque = { titulo, textoFecha, fechas, asignaciones:[{fila, cargo, texto, turno, estado, cedula?, candidatos?, nota?}] }
 */
export function leerHoja(filas, empleados, alias = {}, anioDefecto) {
  const bloques = [];
  let actual = null, tituloPendiente = '', colEtiqueta = 0, colsTurno = {};
  const fila = r => (filas[r] || []).map(v => (v instanceof Date ? '' : v));
  const ultimoTitulo = (r, c) => {
    for (let k = r - 1; k >= Math.max(0, r - 3); k--) { const v = norm(fila(k)[c]); if (v && !esFecha(v)) return v; }
    return '';
  };
  for (let r = 0; r < filas.length; r++) {
    const f = fila(r);
    const iFecha = f.slice(0, 3).findIndex(esFecha);
    if (iFecha >= 0) {
      colEtiqueta = iFecha;
      colsTurno = {};
      let producto = '';
      for (let c = colEtiqueta + 1; c < f.length; c++) {
        const h = horasDeTexto(f[c]);
        if (h.turno && h.nHoras === 2 && !h.resto) colsTurno[c] = h.turno;
        else if (textoLimpio(f[c]) && textoLimpio(f[c]) !== '*' && !producto) producto = textoLimpio(f[c]);   // p. ej. FSE*50KG SILO 5A
      }
      actual = { titulo: tituloPendiente || ultimoTitulo(r, colEtiqueta), textoFecha: String(f[iFecha]).trim(),
        fechas: fechasDeTexto(f[iFecha], anioDefecto), asignaciones: [], producto, observaciones: [] };
      bloques.push(actual); tituloPendiente = '';
      continue;
    }
    if (!actual && !esTituloBloque(f)) continue;
    const etiqueta = norm(f[colEtiqueta]);
    // Título de un bloque nuevo (EXTRUSION-1 / PROGRAMACION SUJETA A CAMBIOS…)
    if (esTituloBloque(f) && !horasDeTexto(etiqueta).turno) { tituloPendiente = etiqueta; continue; }
    // Bloque sin fila FECHA, p. ej. "RECIBO 8:00 - 12:00 - 14:00 - 17:00": usa las fechas del bloque anterior
    const hEt = horasDeTexto(f[colEtiqueta]);
    if (hEt.turno && actual) {
      const titulo = hEt.resto || tituloPendiente || actual.titulo;
      actual = { titulo, textoFecha: actual.textoFecha, fechas: [...actual.fechas], asignaciones: [], heredaFechas: true, producto: '', observaciones: [] };
      bloques.push(actual); tituloPendiente = '';
      colsTurno = { [colEtiqueta + 1]: hEt.turno, [colEtiqueta + 2]: hEt.turno };
      continue;
    }
    if (!actual) continue;
    // Fila que solo trae un horario en una columna: cambia el horario de esa columna hacia abajo
    if (!etiqueta) {
      let cambio = false;
      for (let c = colEtiqueta + 1; c < f.length; c++) {
        const h = horasDeTexto(f[c]);
        if (h.turno && !h.resto) { colsTurno[c] = h.turno; cambio = true; }
      }
      if (cambio) continue;
    }
    // Observaciones: textos fuera de las columnas de turno ("07:00: iniciar proceso", "18:30: Parar proceso"…)
    const maxTurno = Math.max(...Object.keys(colsTurno).map(Number), colEtiqueta);
    for (let c = maxTurno + 1; c < f.length; c++) {
      const t = textoLimpio(f[c]);
      if (t && t !== '*' && !esTituloBloque([t]) && !actual.observaciones.includes(t)) actual.observaciones.push(t);
    }
    for (const cs of Object.keys(colsTurno)) {
      const c = +cs; const v = f[c];
      if (v === undefined || v === null || String(v).trim() === '') continue;
      const h = horasDeTexto(v);
      const texto = h.resto;
      if (!texto || texto === '*') continue;
      if (/^\d+ HORAS?$/.test(texto)) {      // "12 HORAS": aplica a la persona de la columna anterior
        const prev = actual.asignaciones.filter(a => a.fila === r + 1).pop();
        if (prev) prev.nota = texto;
        continue;
      }
      const a = { fila: r + 1, cargo: etiqueta, texto: String(v).replace(/\s+/g, ' ').trim(), clave: claveNombre(texto), turno: h.turno || colsTurno[c],
        nombre: textoLimpio(String(v).replace(RE_HORA, ' ').replace(/[-–]/g, ' ')) };
      if (IGNORAR.some(x => texto.startsWith(x))) a.estado = 'ignorado';
      else Object.assign(a, buscarEmpleado(texto, empleados, alias));
      actual.asignaciones.push(a);
    }
  }
  return bloques.filter(b => b.asignaciones.length);
}

function textoLimpio(v) { return String(v ?? '').replace(/\s+/g, ' ').trim(); }
const horarioTxt = t => partesTurno(t).map(x => { const d = definicionTurno(x); return d ? `${d.ini}–${d.fin}` : x; }).join(' y ');
const slug = s => norm(s).replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'bloque';

/**
 * Resumen de procesos por día para el calendario del APu (sin cédulas):
 * { 'YYYY-MM-DD': { '<area>': { area, producto, observaciones, hoja, orden, turnos:[{horario, personas:[…]}] } } }
 */
export function armarProcesos(hojas) {
  const out = {};
  for (const h of hojas) h.bloques.forEach((b, i) => {
    const turnos = [];
    for (const a of b.asignaciones) {
      const horario = horarioTxt(a.turno);
      let t = turnos.find(x => x.horario === horario);
      if (!t) turnos.push(t = { horario, personas: [] });
      const n = a.nombre || a.texto;
      if (n && !t.personas.includes(n)) t.personas.push(n);
    }
    for (const f of b.fechas) {
      const dia = (out[f] ||= {});
      let k = slug(b.titulo), j = 2;
      while (dia[k]) k = slug(b.titulo) + '-' + j++;
      dia[k] = { area: b.titulo || '', producto: b.producto || '', observaciones: b.observaciones || [], hoja: h.nombre, orden: i, turnos };
    }
  });
  return out;
}

/**
 * Resumen para el calendario armado desde la programación guardada (cuando no viene del Excel,
 * o cuando se cambió en la grilla). prog = { fecha: { cedula: {turno, area} } }.
 * previos = procesos ya publicados: se conservan producto y observaciones del área.
 */
export function procesosDesdeProgramacion(prog, empleados = {}, previos = {}) {
  const out = {};
  for (const [f, dia] of Object.entries(prog || {})) {
    const porArea = {};
    for (const [ced, p] of Object.entries(dia || {})) {
      if (!p || !p.turno || p.turno === 'DESC') continue;
      const area = p.area || empleados[ced]?.area || 'SIN ÁREA';
      const b = (porArea[area] ||= { area, turnos: [] });
      for (const parte of String(p.turno).split('+')) {
        const horario = horarioTxt(parte);
        let t = b.turnos.find(x => x.horario === horario);
        if (!t) b.turnos.push(t = { horario, personas: [] });
        const n = empleados[ced]?.nombre || ced;
        if (!t.personas.includes(n)) t.personas.push(n);
      }
    }
    const areas = Object.values(porArea).sort((a, b) => a.area.localeCompare(b.area));
    if (!areas.length) continue;
    const ant = Object.values(previos[f] || {});
    out[f] = {};
    areas.forEach((b, i) => {
      b.turnos.sort((x, y) => x.horario.localeCompare(y.horario));
      b.turnos.forEach(t => t.personas.sort());
      const prev = ant.find(x => norm(x.area) === norm(b.area)) || {};
      let k = slug(b.area), j = 2;
      while (out[f][k]) k = slug(b.area) + '-' + j++;
      out[f][k] = { area: b.area, producto: prev.producto || '', observaciones: prev.observaciones || [], hoja: prev.hoja || '', orden: i, turnos: b.turnos, origen: 'programacion' };
    });
  }
  return out;
}

/** Convierte los bloques revisados en escrituras { 'YYYY-MM-DD/cedula': {...} } y lista conflictos */
export function armarProgramacion(hojas, extra = {}) {
  const out = {}, conflictos = [];
  for (const h of hojas) for (const b of h.bloques) for (const a of b.asignaciones) {
    if (a.estado !== 'ok' || !a.cedula) continue;
    for (const f of b.fechas) {
      const k = `${f}/${a.cedula}`;
      if (out[k] && out[k].turno !== a.turno) { conflictos.push({ fecha: f, cedula: a.cedula, turnos: [out[k].turno, a.turno], hojas: [out[k].hoja, h.nombre] }); continue; }
      if (out[k]) continue;
      out[k] = { turno: a.turno, area: b.titulo || '', cargo: a.cargo || '', ...(a.nota ? { nota: a.nota } : {}), origen: 'EXCEL', hoja: h.nombre, ...extra };
    }
  }
  return { escrituras: out, conflictos };
}
