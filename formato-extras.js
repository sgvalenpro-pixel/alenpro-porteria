// Formato FOR-TH-018 (personal operativo, una hoja por día) y FOR-TH-019 (porteros, una hoja por persona)
// Arma las filas desde la liquidación, la vista para imprimir y el Excel con las firmas digitales.
import * as M from './motor.js';

const esc = v => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const hhmm = ts => ts ? M.partesLocales(ts).hhmm : '';
const num = v => v ? String(Math.round(v*100)/100).replace('.',',') : '';
const DIAS = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
export function fechaLarga(f){
  const [y,m,d] = f.split('-').map(Number);
  return `${DIAS[new Date(Date.UTC(y,m-1,d)).getUTCDay()]} ${d} de ${MESES[m-1]} de ${y}`;
}
const fechaNum = f => { const [y,m,d] = f.split('-'); return `${d}/${m}/${y}`; };

export const esPortero = e => /PORTER/i.test(`${e?.area||''} ${e?.cargo||''}`);

function jornadaTxt(ef){
  if (ef.novedad === '12H-D') return 'Novedad 12 h día 06:00–18:00';
  if (ef.novedad === '12H-N') return 'Novedad 12 h noche 18:00–06:00';
  const partes = String(ef.turno||'').split('+');
  return partes.map(t => { const T = M.definicionTurno(t);
    if (!T) return t;
    return T.pausa ? `${T.ini}–${T.pausa[0]} y ${T.pausa[1]}–${T.fin}` : `${T.ini}–${T.fin}`; }).join(' y ');
}

/** Filas del formato: una por persona y día con horas extra (aprobadas o pendientes) */
export function filasFormato(liq, empleados = {}) {
  const out = [];
  for (const f of liq.filas) {
    if (f.tipo !== 'marcacion') continue;
    const tr = f.r.tramosExtra || [];
    if (!tr.length) continue;
    const ef = f.efectiva || f.m, e = f.emp || empleados[f.m.cedula] || {};
    const a = f.horas, p = M.minutosAHoras(f.r.minPendiente || {});
    const hed = (a['006']||0) + (a['008']||0) + (p['006']||0) + (p['008']||0);
    const hen = (a['007']||0) + (a['009']||0) + (p['007']||0) + (p['009']||0);
    const aprob = ['006','007','008','009'].reduce((s,c)=>s+(a[c]||0),0);
    const pend = ['006','007','008','009'].reduce((s,c)=>s+(p[c]||0),0);
    if (hed + hen <= 0) continue;
    // Tipo de recargo
    const domingo = tr.some(t => { const d = M.partesLocales(t.desde).fecha; const [y,mo,da] = d.split('-').map(Number); return new Date(Date.UTC(y,mo-1,da)).getUTCDay()===0; });
    const esp = domingo ? 'dominical' : 'festivo';
    const tipos = [];
    if ((a['006']||0)+(p['006']||0) > 0) tipos.push('Diurno');
    if ((a['007']||0)+(p['007']||0) > 0) tipos.push('Nocturno');
    if ((a['008']||0)+(p['008']||0) > 0) tipos.push(`Diurno ${esp}`);
    if ((a['009']||0)+(p['009']||0) > 0) tipos.push(`Nocturno ${esp}`);
    const autorizadas = pend <= 0 ? 'SI' : aprob <= 0 ? 'NO' : 'PARCIAL';
    const aprobo = [ef.aprobadoAntesPor, ef.aprobadoDespuesPor].filter(Boolean);
    const obs = [];
    if (ef.novedad) obs.push(ef.novedad === '12H-N' ? 'Turno de 12 h noche' : 'Turno de 12 h día');
    if (f.r.cambioTurno) obs.push(`Cambio de turno: ${f.r.cambioTurno.motivo}, autorizó ${f.r.cambioTurno.autorizo}`);
    if (e.autorizacion && !aprobo.length && pend <= 0) obs.push('Entrada anticipada autorizada');
    if (aprobo.length) obs.push('Aprobó: ' + [...new Set(aprobo)].join(', '));
    if (pend > 0) obs.push(`Pendiente de aprobar: ${num(pend)} h`);
    if (f.m.correccion?.motivo) obs.push('Corrección: ' + f.m.correccion.motivo);
    if (f.r.alertas.includes('EXTRA_SOBRE_LIMITE')) obs.push('Más de 2 h extra en el día');
    const ini = tr.map(t=>hhmm(t.desde)).join(' / '), fin = tr.map(t=>hhmm(t.hasta)).join(' / ');
    out.push({
      fecha: f.m.fecha, cedula: f.m.cedula, nombre: e.nombre || f.m.nombre || '', cargo: e.cargo || ef.cargo || '',
      portero: esPortero(e), jornada: jornadaTxt(ef), ini, fin,
      hed: Math.round(hed*100)/100, hen: Math.round(hen*100)/100, total: Math.round((hed+hen)*100)/100,
      recargo: tipos.join(', '), autorizadas, obs: obs.join('. '),
      huella: [num(hed), num(hen), ini, fin, autorizadas].join('|'),
    });
  }
  return out.sort((x,y)=> x.fecha.localeCompare(y.fecha) || x.nombre.localeCompare(y.nombre));
}

/** Agrupa: FOR-TH-018 por día (operativos) y FOR-TH-019 por portero */
export function paginas(filas) {
  const dias = {}, porteros = {};
  for (const r of filas) {
    if (r.portero) (porteros[r.cedula] ||= { cedula: r.cedula, nombre: r.nombre, cargo: r.cargo, filas: [] }).filas.push(r);
    else (dias[r.fecha] ||= { fecha: r.fecha, filas: [] }).filas.push(r);
  }
  return { dias: Object.values(dias).sort((a,b)=>a.fecha.localeCompare(b.fecha)),
           porteros: Object.values(porteros).sort((a,b)=>a.nombre.localeCompare(b.nombre)) };
}

/** Estado de una firma frente a los datos actuales */
export function estadoFirma(fi, fila){ return !fi ? null : (fi.huella === fila.huella ? 'ok' : 'cambio'); }

// ─── Vista para imprimir (una hoja carta horizontal por día / por portero) ───
export function htmlImpresion({ dias, porteros, firmas, logo, generadoPor, desde, hasta }) {
  const firmaHtml = (fi, fila) => {
    if (!fi) return '';
    const est = estadoFirma(fi, fila);
    return `<img src="${fi.img}" alt="firma"><div class="fd">Firmado digitalmente ${esc(fechaNum(M.partesLocales(fi.ts).fecha))} ${esc(hhmm(fi.ts))}${fi.nombre && fi.rol==='director' ? ' · '+esc(fi.nombre) : ''}${est==='cambio' ? '<br><b>Datos cambiaron después de firmar</b>' : ''}</div>`;
  };
  const cab = (codigo) => `
    <table class="cab"><tr>
      <td rowspan="4" class="logo"><img src="${logo}" alt="ALEN+PRO"></td>
      <td colspan="2" class="c b">ALIMENTO ENERGETICO PROTEICO S.A.S.</td></tr>
      <tr><td colspan="2" class="c b">FORMATO CONTROL DE HORAS EXTRAS</td></tr>
      <tr><td class="c"><b>Codigo:</b> ${codigo}</td><td class="c"><b>Version:</b> 00</td></tr>
      <tr><td class="c"><b>Fecha de aprobacion:</b> 10-2025</td><td class="c"><b>Pagina</b> 1 de 1</td></tr></table>`;
  const pie = `<div class="pie"><img src="${logo}" alt=""><div>Alimento Energético Proteico S.A.S<br>Corregimiento Puerto Caldas – Paraje La Marina – Planta ALEN+PRO<br>Pereira – Risaralda | Tel. 311 521 45 88 | www.alenpro.co</div></div>`;
  const celdas = (r, primera) => `${primera}
      <td>${esc(r.jornada)}</td><td class="c">${esc(r.ini)}</td><td class="c">${esc(r.fin)}</td>
      <td class="c">${num(r.hed)}</td><td class="c">${num(r.hen)}</td><td class="c b">${num(r.total)}</td>
      <td>${esc(r.recargo)}</td><td class="c">${r.autorizadas}</td><td class="obs">${esc(r.obs)}</td>
      <td class="firma">${firmaHtml(firmas?.[r.fecha]?.[r.cedula]?.trabajador, r)}</td>
      <td class="firma">${firmaHtml(firmas?.[r.fecha]?.[r.cedula]?.director, r)}</td>`;
  const encCols = `<th>Jornada ordinaria</th><th>Hora de inicio extra</th><th>Hora de fin extra</th><th>Horas extras diurnas</th><th>Horas extras nocturna</th><th>Total horas extras</th><th>Recargo aplicado / tipo (diurno, nocturno, festivo, dominical)</th><th>Autori-zadas SI/NO</th><th>Observaciones / justificación</th><th>Firma del trabajador</th><th>Firma del Director</th>`;
  const pagDia = d => `<section class="hoja">${cab('FOR-TH-018')}
    <table class="det"><tr><td class="b">FECHA: ${esc(fechaLarga(d.fecha))}</td></tr></table>
    <table class="grid op"><thead><tr><th>Nombre del trabajador</th><th>Cargo</th>${encCols}</tr></thead><tbody>
    ${d.filas.map(r=>`<tr>${celdas(r, `<td>${esc(r.nombre)}</td><td>${esc(r.cargo)}</td>`)}</tr>`).join('')}
    ${Array.from({length: Math.max(0, 3 - d.filas.length)}, ()=>`<tr class="vacia">${'<td></td>'.repeat(13)}</tr>`).join('')}
    </tbody></table>${pie}</section>`;
  const pagPortero = p => `<section class="hoja">${cab('FOR-TH-019')}
    <table class="det"><tr><td colspan="2"><b>NOMBRE:</b> ${esc(p.nombre)} · CC ${esc(p.cedula)}</td></tr>
      <tr><td><b>CARGO:</b> ${esc(p.cargo)}</td><td><b>JEFE INMEDIATO:</b></td></tr></table>
    <table class="grid po"><thead><tr><th>FECHA</th>${encCols}</tr></thead><tbody>
    ${p.filas.map(r=>`<tr>${celdas(r, `<td class="c">${esc(fechaNum(r.fecha))}</td>`)}</tr>`).join('')}
    </tbody></table>${pie}</section>`;
  const vacio = !dias.length && !porteros.length;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>FOR-TH-018 Control de horas extras ${desde} a ${hasta}</title>
<style>
@page{size:letter landscape;margin:9mm}
*{box-sizing:border-box}
body{font-family:Arial,Helvetica,sans-serif;color:#000;margin:0;background:#eee}
.barra{position:sticky;top:0;background:#000;color:#FFD100;padding:10px 16px;display:flex;gap:12px;align-items:center;font-size:14px;z-index:5}
.barra button{background:#FFD100;color:#000;border:0;border-radius:6px;padding:8px 14px;font-weight:700;cursor:pointer;font-size:14px}
.barra span{color:#ccc}
.hoja{background:#fff;width:259mm;min-height:190mm;margin:12px auto;padding:6mm;display:flex;flex-direction:column;page-break-after:always;break-after:page}
.hoja:last-child{page-break-after:auto;break-after:auto}
table{border-collapse:collapse;width:100%}
td,th{border:1px solid #000;padding:3px 4px;font-size:10.5px;vertical-align:middle}
.cab td{font-size:11px;height:6.5mm}
.cab .logo{width:62mm;text-align:center}
.cab .logo img{max-width:52mm;max-height:16mm}
.c{text-align:center}.b{font-weight:700}
.det td{font-size:11px;height:6.5mm;border-top:0}
.grid th{font-size:9.5px;font-weight:700;text-align:center;background:#fff;height:16mm}
.grid td{height:13mm}
.grid.op th:nth-child(1){width:42mm}.grid.op th:nth-child(2){width:20mm}
.grid.po th:nth-child(1){width:18mm}
.grid th:nth-last-child(1),.grid th:nth-last-child(2){width:28mm}
.grid td.obs{font-size:9px}
.firma{text-align:center;padding:1px}
.firma img{max-width:27mm;max-height:9mm;display:block;margin:0 auto}
.firma .fd{font-size:7px;line-height:1.15}
.pie{margin-top:auto;padding-top:5mm;display:flex;align-items:center;gap:14mm;font-size:9.5px;text-align:center;border-left:2px solid #000;padding-left:4mm}
.pie img{height:10mm}
.pie div{flex:1}
.vacio{background:#fff;max-width:600px;margin:40px auto;padding:24px;border-radius:8px;font-size:15px}
@media print{body{background:#fff}.barra{display:none}.hoja{margin:0;width:auto;min-height:0;height:197mm;padding:0}}
</style></head><body>
<div class="barra"><button onclick="window.print()">🖨️ Imprimir o guardar PDF</button>
<span>FOR-TH-018 / FOR-TH-019 · ${esc(fechaNum(desde))} a ${esc(fechaNum(hasta))} · ${dias.length} día(s) operativo(s) · ${porteros.length} portero(s) · Generado por ${esc(generadoPor||'')}</span></div>
${vacio ? '<div class="vacio">No hay horas extra en el período elegido.</div>' : dias.map(pagDia).join('') + porteros.map(pagPortero).join('')}
</body></html>`;
}

// ─── Excel con el mismo formato (ExcelJS: admite logo y firmas como imagen) ───
export async function excelFormato(ExcelJS, { dias, porteros, firmas, logoBase64 }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'APu ALEN+PRO';
  const logoId = logoBase64 ? wb.addImage({ base64: logoBase64, extension: 'png' }) : null;
  const borde = { top:{style:'thin'}, left:{style:'thin'}, bottom:{style:'thin'}, right:{style:'thin'} };
  const fuente = (b=false, size=10) => ({ name:'Arial', size, bold:b });
  const encCols = ['Jornada ordinaria','Hora de inicio extra','Hora de fin extra','Horas extras diurnas','Horas extras nocturna','Total horas extras','Recargo aplicado / tipo (diurno, nocturno, festivo, dominical)','Autori-zadas SI/NO','Observaciones / justificación','Firma del trabajador','Firma del Director'];
  const nombresUsados = new Set();
  const nombreHoja = base => { let n = base.replace(/[\\/?*[\]:]/g,' ').slice(0,31), i = 2; while (nombresUsados.has(n)) n = (base.slice(0,27)+' ('+i++ +')'); nombresUsados.add(n); return n; };
  const firmaTxt = fi => fi ? `Firmado digitalmente ${fechaNum(M.partesLocales(fi.ts).fecha)} ${hhmm(fi.ts)}${fi.rol==='director' && fi.nombre ? ' · '+fi.nombre : ''}` : '';

  function hoja(nombre, codigo, primerasCols, anchosPrimeras, datos, filaEnc) {
    const ws = wb.addWorksheet(nombreHoja(nombre), { pageSetup: { orientation:'landscape', paperSize:1, fitToPage:true, fitToWidth:1, fitToHeight:0,
      margins:{ left:0.3, right:0.3, top:0.4, bottom:0.4, header:0.2, footer:0.2 } } });
    const nCols = primerasCols.length + encCols.length;
    const ult = ws.getColumn(nCols).letter;
    ws.columns = [...anchosPrimeras, 13, 9, 9, 9, 9, 9, 14, 8, 24, 20, 20].map(w=>({ width:w }));
    // Cabecera (filas 1–5)
    const c0 = primerasCols.length === 2 ? 'C' : 'C';
    ws.mergeCells(`A1:B5`); ws.mergeCells(`${c0}1:${ult}1`); ws.mergeCells(`${c0}2:${ult}3`);
    const mid = ws.getColumn(nCols - 4).letter, mid2 = ws.getColumn(nCols - 3).letter;
    ws.mergeCells(`${c0}4:${mid}4`); ws.mergeCells(`${mid2}4:${ult}4`); ws.mergeCells(`${c0}5:${mid}5`); ws.mergeCells(`${mid2}5:${ult}5`);
    const set = (ref, v, opt={}) => { const c = ws.getCell(ref); c.value = v; c.font = fuente(opt.b, opt.size||10); c.alignment = { horizontal: opt.h||'center', vertical:'middle', wrapText:true }; return c; };
    set(`${c0}1`, 'ALIMENTO ENERGETICO PROTEICO S.A.S.', { b:true });
    set(`${c0}2`, 'FORMATO CONTROL DE HORAS EXTRAS', { b:true });
    set(`${c0}4`, `Codigo: ${codigo}`); set(`${mid2}4`, 'Version: 00'); set(`${c0}5`, 'Fecha de aprobacion: 10-2025'); set(`${mid2}5`, 'Pagina 1 de 1');
    for (let r=1;r<=5;r++){ ws.getRow(r).height = 16; for (let c=1;c<=nCols;c++) ws.getCell(r,c).border = borde; }
    if (logoId !== null) ws.addImage(logoId, { tl:{ col:0.4, row:0.6 }, ext:{ width:190, height:60 } });
    // Datos del encabezado (fila 6 / 6-7)
    let r = 6;
    for (const linea of filaEnc) {
      ws.mergeCells(r, 1, r, nCols); set(`A${r}`, linea, { b:true, h:'left' }); ws.getRow(r).height = 18;
      for (let c=1;c<=nCols;c++) ws.getCell(r,c).border = borde; r++;
    }
    // Encabezados de columna
    const enc = [...primerasCols, ...encCols];
    enc.forEach((t,i)=>{ const c = ws.getCell(r, i+1); c.value = t; c.font = fuente(true, 9); c.alignment = { horizontal:'center', vertical:'middle', wrapText:true }; c.border = borde; });
    ws.getRow(r).height = 62; r++;
    // Filas
    for (const d of datos) {
      const fi = firmas?.[d.fila.fecha]?.[d.fila.cedula] || {};
      const vals = [...d.primeras, d.fila.jornada, d.fila.ini, d.fila.fin, d.fila.hed || null, d.fila.hen || null, d.fila.total || null,
        d.fila.recargo, d.fila.autorizadas, d.fila.obs, firmaTxt(fi.trabajador), firmaTxt(fi.director)];
      vals.forEach((v,i)=>{ const c = ws.getCell(r, i+1); c.value = v; c.border = borde;
        c.font = fuente(i === primerasCols.length + 5, i >= enc.length - 2 ? 7 : 9);
        c.alignment = { horizontal: (i < primerasCols.length && primerasCols[i] !== 'FECHA') || i === enc.length-3 || i === primerasCols.length+6 || i === primerasCols.length ? 'left' : 'center', vertical: i >= enc.length-2 ? 'bottom' : 'middle', wrapText:true };
        if (typeof v === 'number') c.numFmt = '0.##'; });
      ws.getRow(r).height = 46;
      for (const [k, col] of [['trabajador', enc.length-2], ['director', enc.length-1]]) {
        const f = fi[k];
        if (f?.img) { const id = wb.addImage({ base64: f.img, extension:'png' }); ws.addImage(id, { tl:{ col: col + 0.1, row: r - 1 + 0.05 }, ext:{ width:120, height:34 } }); }
      }
      r++;
    }
    // Pie
    r++; ws.mergeCells(r, 3, r, nCols);
    set(`C${r}`, 'Alimento Energético Proteico S.A.S\nCorregimiento Puerto Caldas – Paraje La Marina – Planta ALEN+PRO\nPereira – Risaralda | Tel. 311 521 45 88 | www.alenpro.co', { size:9 });
    ws.getRow(r).height = 40;
    if (logoId !== null) ws.addImage(logoId, { tl:{ col:0.3, row:r-1+0.1 }, ext:{ width:120, height:38 } });
    return ws;
  }
  for (const d of dias) {
    const [y,m,dd] = d.fecha.split('-');
    hoja(`Operativo ${dd}-${m}-${y}`, 'FOR-TH-018', ['Nombre del trabajador','Cargo'], [32, 16],
      d.filas.map(f=>({ fila:f, primeras:[f.nombre, f.cargo] })), [`FECHA: ${fechaLarga(d.fecha)}`]);
  }
  for (const p of porteros) {
    hoja(`Portero ${p.nombre.split(' ').slice(0,2).join(' ')}`, 'FOR-TH-019', ['FECHA'], [13],
      p.filas.map(f=>({ fila:f, primeras:[fechaNum(f.fecha)] })), [`NOMBRE: ${p.nombre} · CC ${p.cedula}`, `CARGO: ${p.cargo}          JEFE INMEDIATO:`]);
  }
  if (!dias.length && !porteros.length) { const ws = wb.addWorksheet('Sin extras'); ws.getCell('A1').value = 'No hay horas extra en el período.'; }
  return wb.xlsx.writeBuffer();
}
