// ═══════════════════════════════════════════════════════════════
// APu Portería — Módulo Control de Horas (Talento Humano y Contabilidad)
// Empleados, programación de turnos, revisión de marcaciones y liquidación
// SIESA (hoja HORAS, NMBATCH.DAT y registro de horas extra).
// Lo carga index.html al entrar al módulo. Piloto v0.1 — diciembre 2026.
// ═══════════════════════════════════════════════════════════════
import { ref, get, set, update, push, query, orderByKey, startAt, endAt } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import * as M from './motor.js';

let db = null;   // la entrega Portería al montar el módulo

// Rutas en Firebase
const P_EMP = 'porteria/ControlHoras/empleados';
const P_PROG = 'porteria/ControlHoras/programacion';
const P_MARC = 'porteria/PersonalA+P';   // lo escribe la app de Portería

// Acceso del borrador. Cambiar el PIN antes de producción y proteger las rutas con reglas de Firebase.
const PIN_ACCESO = '2026';
const AREAS = ['PRODUCCIÓN','LABORATORIO','RECIBO','LOGÍSTICA','MANTENIMIENTO','PORTERÍA','SERVICIOS GENERALES','ADMINISTRACIÓN'];

const S = { usuario: sessionStorage.getItem('apu_horas_user') || '', tab: 'revision',
  empleados: {}, desde: '', hasta: '', marcaciones: [], programacion: {}, liq: null,
  semana: '', area: '', soloAlertas: true, buscar: '' };

// ─── utilidades ────────────────────────────────────────────
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function toast(msg, ms=2600){ const t=$('toast'); t.textContent=msg; t.classList.add('show'); setTimeout(()=>t.classList.remove('show'), ms); }
const hoy = () => M.fechaLocalHoy();
const hhmm = ts => ts ? M.partesLocales(ts).hhmm : '—';
const fechaCorta = f => { if(!f) return ''; const [y,m,d]=f.split('-'); return `${d}/${m}`; };
const DIAS = ['dom','lun','mar','mié','jue','vie','sáb'];
const diaSem = f => { const [y,m,d]=f.split('-').map(Number); return DIAS[new Date(Date.UTC(y,m-1,d)).getUTCDay()]; };
const num = v => v ? String(Math.round(v*100)/100).replace('.',',') : '';
function rangoFechas(a,b){ const out=[]; for(let f=a; f<=b; f=M.sumarDias(f,1)) out.push(f); return out; }
function lunesDe(f){ const [y,m,d]=f.split('-').map(Number); const dow=new Date(Date.UTC(y,m-1,d)).getUTCDay(); return M.sumarDias(f, dow===0?-6:1-dow); }
function quincenaPorDefecto(){ const h=hoy(); return { desde: M.sumarDias(h,-15), hasta: M.sumarDias(h,-1) }; }
function edad(fn){ if(!fn) return ''; const [y,m,d]=fn.split('-').map(Number); const [Y,Mo,D]=hoy().split('-').map(Number); return Y-y-((Mo<m||(Mo===m&&D<d))?1:0); }
const alertaBadge = a => {
  const err = ['SIN_SALIDA','AUSENTE','SALIDA_ANTES_DE_ENTRADA','TURNO_DESCONOCIDO','EXTRA_SOBRE_LIMITE'];
  return `<span class="badge ${err.includes(a)?'b-err':'b-warn'}">${esc(M.TEXTO_ALERTA[a]||a)}</span>`;
};

// ─── acceso ────────────────────────────────────────────────
function renderLogin(){
  $('ch-content').innerHTML = `
    <div class="card" style="max-width:420px;margin:40px auto">
      <div class="card-title">Ingreso — Talento Humano y Contabilidad</div>
      <div class="field"><label>Tu nombre</label><input id="lg-nombre" placeholder="Nombre y apellido"></div>
      <div class="field"><label>PIN</label><input id="lg-pin" type="password" inputmode="numeric"></div>
      <button class="btn btn-primary" style="width:100%" onclick="CH.ingresar()">Ingresar</button>
    </div>`;
}
function ingresar(){
  const n = $('lg-nombre').value.trim(), p = $('lg-pin').value.trim();
  if(!n){ toast('Escribe tu nombre'); return; }
  if(p !== PIN_ACCESO){ toast('PIN incorrecto'); return; }
  S.usuario = n.toUpperCase(); sessionStorage.setItem('apu_horas_user', S.usuario); iniciar();
}
async function iniciar(){
  $('ch-usuario').textContent = S.usuario; $('ch-tabs').style.display = 'flex';
  const q = quincenaPorDefecto(); S.desde = S.desde || q.desde; S.hasta = S.hasta || q.hasta;
  S.semana = S.semana || lunesDe(hoy());
  await cargarEmpleados();
  irA(S.tab);
}
async function cargarEmpleados(){
  try{ S.empleados = (await get(ref(db, P_EMP))).val() || {}; }
  catch(e){ console.error(e); toast('✗ No se pudo leer la lista de empleados', 3500); }
}
function irA(tab){
  S.tab = tab;
  document.querySelectorAll('.ch-tab').forEach(b=>b.classList.toggle('active', b.dataset.tab===tab));
  ({ revision: renderRevision, liquidacion: renderLiquidacion, programacion: renderProgramacion, empleados: renderEmpleados })[tab]();
}

// ═══ EMPLEADOS ═════════════════════════════════════════════
function renderEmpleados(){
  const lista = Object.values(S.empleados).sort((a,b)=>(a.nombre||'').localeCompare(b.nombre||''));
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Lista maestra de empleados</strong>
      La cédula es la llave de todo: es la que viaja en el NMBATCH a SIESA. Portería solo puede registrar a quien esté aquí.</div>
    <div class="toolbar">
      <button class="btn btn-primary" onclick="CH.formEmpleado()">+ Agregar empleado</button>
      <label class="btn">Importar Excel<input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="CH.importarEmpleados(this)"></label>
      <span class="muted">Columnas reconocidas: CEDULA, NOMBRE, CARGO, AREA, TIPO, EMPRESA, SEXO, FECHA_NACIMIENTO, CONTROL_HORAS, AUT_TURNO, AUT_DESDE</span>
    </div>
    ${lista.length ? `<div class="table-wrap"><table class="t"><thead><tr>
      <th>Cédula</th><th>Nombre</th><th>Cargo</th><th>Área</th><th>Tipo</th><th>Sexo</th><th>Edad</th><th>Control de horas</th><th>Entrada anticipada</th><th>Estado</th><th></th></tr></thead><tbody>
      ${lista.map(e=>`<tr>
        <td>${esc(e.cedula)}</td><td>${esc(e.nombre)}</td><td>${esc(e.cargo)}</td><td>${esc(e.area)}</td><td>${esc(e.tipo)}${e.empresa?' · '+esc(e.empresa):''}</td>
        <td>${esc(e.sexo)}</td><td>${esc(edad(e.fechaNacimiento))}</td>
        <td>${e.controlHoras===false?'<span class="badge b-warn">No aplica</span>':'Sí'}</td>
        <td>${e.autorizacion?.desde?esc((e.autorizacion.turno||'')+' desde '+e.autorizacion.desde):''}</td>
        <td>${e.activo===false?'<span class="badge b-err">Inactivo</span>':'<span class="badge b-ok">Activo</span>'}</td>
        <td><button class="btn btn-sm" onclick="CH.formEmpleado('${esc(e.cedula)}')">Editar</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="loading">Aún no hay empleados. Importa el Excel con la lista o agrégalos uno por uno.</div>'}`;
}
function formEmpleado(ced){
  const e = ced ? S.empleados[ced] : {activo:true, controlHoras:true, tipo:'NÓMINA'};
  const sel = (id, ops, v) => `<select id="${id}">${ops.map(o=>`<option ${o===v?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="card-title">${ced?'Editar':'Nuevo'} empleado</div>
    <div class="grid">
      <div class="field"><label>Cédula</label><input id="em-ced" inputmode="numeric" value="${esc(e.cedula)}" ${ced?'disabled':''}></div>
      <div class="field" style="grid-column:span 2"><label>Nombre completo</label><input id="em-nom" value="${esc(e.nombre)}" style="text-transform:uppercase"></div>
      <div class="field"><label>Cargo / actividad</label><input id="em-car" value="${esc(e.cargo)}" style="text-transform:uppercase"></div>
      <div class="field"><label>Área</label>${sel('em-area', ['',...AREAS], e.area||'')}</div>
      <div class="field"><label>Tipo</label>${sel('em-tipo', ['NÓMINA','TEMPORAL'], e.tipo||'NÓMINA')}</div>
      <div class="field"><label>Empresa (temporales)</label><input id="em-emp" value="${esc(e.empresa)}" placeholder="LOSERCOL" style="text-transform:uppercase"></div>
      <div class="field"><label>Sexo</label>${sel('em-sexo', ['','F','M'], e.sexo||'')}</div>
      <div class="field"><label>Fecha de nacimiento</label><input id="em-fn" type="date" value="${esc(e.fechaNacimiento)}"></div>
      <div class="field"><label>Entrada anticipada: turno</label>${sel('em-aut-t', ['',...M.TURNOS_ORDEN], e.autorizacion?.turno||'')}</div>
      <div class="field"><label>Entrada anticipada: desde</label><input id="em-aut-h" type="time" value="${esc(e.autorizacion?.desde)}"></div>
    </div>
    <label class="chk"><input type="checkbox" id="em-ctrl" ${e.controlHoras!==false?'checked':''}> Controla horas en portería</label>
    <label class="chk" style="margin-top:6px"><input type="checkbox" id="em-act" ${e.activo!==false?'checked':''}> Activo</label>
    <p class="muted" style="margin-top:8px">Sexo y edad son obligatorios en el registro de horas extra (art. 162 CST). La entrada anticipada se paga como extra sin aprobación diaria (p. ej. caldera 6-1 desde 05:00).</p>
    <div class="toolbar" style="margin-top:12px;justify-content:flex-end">
      <button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.guardarEmpleado(${ced?`'${esc(ced)}'`:''})">Guardar</button></div>
  </div></div>`;
}
const cerrarModal = () => { $('ch-modal').innerHTML=''; };
async function guardarEmpleado(cedEdit){
  const cedula = (cedEdit || $('em-ced').value).replace(/\D/g,'');
  const nombre = $('em-nom').value.trim().toUpperCase();
  if(!cedula || !nombre){ toast('Cédula y nombre son obligatorios'); return; }
  if(!cedEdit && S.empleados[cedula]){ toast('Esa cédula ya existe'); return; }
  const autT = $('em-aut-t').value, autH = $('em-aut-h').value;
  const e = { cedula, nombre, cargo: $('em-car').value.trim().toUpperCase(), area: $('em-area').value,
    tipo: $('em-tipo').value, empresa: $('em-emp').value.trim().toUpperCase(), sexo: $('em-sexo').value,
    fechaNacimiento: $('em-fn').value, controlHoras: $('em-ctrl').checked, activo: $('em-act').checked,
    autorizacion: autH ? { turno: autT, desde: autH } : null,
    _editado: new Date().toISOString(), _editadoPor: S.usuario };
  try{ await set(ref(db, `${P_EMP}/${cedula}`), e); S.empleados[cedula]=e; cerrarModal(); toast('✓ Empleado guardado'); renderEmpleados(); }
  catch(err){ console.error(err); toast('✗ Error al guardar', 3500); }
}
async function importarEmpleados(input){
  const f = input.files[0]; if(!f) return;
  try{
    const wb = XLSX.read(await f.arrayBuffer(), {type:'array', cellDates:true});
    const filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {defval:''});
    const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/[^A-Z]/g,'');
    const upd = {}; let n = 0;
    for(const row of filas){
      const r = {}; for(const [k,v] of Object.entries(row)) r[norm(k)] = v;
      const cedula = String(r.CEDULA||r.CC||r.DOCUMENTO||'').replace(/\D/g,'');
      const nombre = String(r.NOMBRE||r.NOMBRECOMPLETO||'').trim().toUpperCase();
      if(!cedula || !nombre) continue;
      const prev = S.empleados[cedula] || {};
      let fn = r.FECHANACIMIENTO || prev.fechaNacimiento || '';
      if(fn instanceof Date) fn = fn.toISOString().slice(0,10);
      const ctrl = String(r.CONTROLHORAS||'').toUpperCase();
      upd[cedula] = { ...prev, cedula, nombre,
        cargo: String(r.CARGO||prev.cargo||'').toUpperCase(), area: String(r.AREA||prev.area||'').toUpperCase(),
        tipo: String(r.TIPO||prev.tipo||'NÓMINA').toUpperCase(), empresa: String(r.EMPRESA||prev.empresa||'').toUpperCase(),
        sexo: String(r.SEXO||prev.sexo||'').toUpperCase().slice(0,1), fechaNacimiento: String(fn).slice(0,10),
        controlHoras: ctrl ? !['NO','N','FALSE','0'].includes(ctrl) : (prev.controlHoras!==false),
        autorizacion: r.AUTDESDE ? { turno: String(r.AUTTURNO||''), desde: String(r.AUTDESDE).slice(0,5) } : (prev.autorizacion||null),
        activo: prev.activo!==false, _editado: new Date().toISOString(), _editadoPor: S.usuario };
      n++;
    }
    if(!n){ toast('No encontré filas con CEDULA y NOMBRE', 3500); return; }
    if(!confirm(`Se van a crear o actualizar ${n} empleados. ¿Continuar?`)) return;
    await update(ref(db, P_EMP), upd);
    Object.assign(S.empleados, upd); toast(`✓ ${n} empleados importados`); renderEmpleados();
  }catch(e){ console.error(e); toast('✗ No se pudo leer el archivo', 3500); }
  input.value = '';
}

// ═══ PROGRAMACIÓN ══════════════════════════════════════════
let progEdit = {};   // { fecha: { cedula: turno } } en pantalla
async function renderProgramacion(){
  $('ch-content').innerHTML = '<div class="loading">Cargando programación...</div>';
  const dias = rangoFechas(S.semana, M.sumarDias(S.semana, 6));
  let prog = {};
  try{ prog = (await get(query(ref(db, P_PROG), orderByKey(), startAt(dias[0]), endAt(dias[6])))).val() || {}; }
  catch(e){ console.error(e); toast('✗ Error al cargar la programación', 3500); }
  for(const k of Object.keys(progEdit)) delete progEdit[k]; dias.forEach(f=>{ progEdit[f] = {}; for(const [c,p] of Object.entries(prog[f]||{})) progEdit[f][c] = p.turno; });
  dibujarProgramacion(dias);
}
function dibujarProgramacion(dias){
  const emps = Object.values(S.empleados).filter(e=>e.activo!==false && e.controlHoras!==false && (!S.area || e.area===S.area))
    .sort((a,b)=>(a.area||'').localeCompare(b.area||'') || (a.nombre||'').localeCompare(b.nombre||''));
  const opciones = v => ['', 'DESC', ...M.TURNOS_ORDEN].map(t=>`<option value="${t}" ${t===v?'selected':''}>${t===''?'—':t==='DESC'?'Desc.':t}</option>`).join('');
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Programación de turnos</strong>
      Lo que se cargue aquí es contra lo que portería compara cada ingreso. Turnos de 12 h: programa el turno base; la novedad de 12 h la marca TH en la revisión.</div>
    <div class="toolbar">
      <div class="field"><label>Semana desde (lunes)</label><input type="date" id="pg-sem" value="${S.semana}" onchange="CH.cambiarSemana(this.value)"></div>
      <div class="field"><label>Área</label><select id="pg-area" onchange="CH.S.area=this.value;CH.dibujarProgramacion(${JSON.stringify(dias).replace(/"/g,'&quot;')})">
        <option value="">Todas</option>${AREAS.map(a=>`<option ${a===S.area?'selected':''}>${a}</option>`).join('')}</select></div>
      <button class="btn" onclick="CH.cambiarSemana('${M.sumarDias(S.semana,-7)}')">← Semana anterior</button>
      <button class="btn" onclick="CH.cambiarSemana('${M.sumarDias(S.semana,7)}')">Semana siguiente →</button>
      <button class="btn" onclick="CH.copiarSemanaAnterior()">Copiar semana anterior</button>
      <button class="btn btn-primary" onclick="CH.guardarProgramacion()">Guardar programación</button>
    </div>
    ${emps.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Empleado</th><th>Área</th>
      ${dias.map(f=>`<th>${diaSem(f)} ${fechaCorta(f)}${M.esDominicalOFestivo(f)?' ★':''}</th>`).join('')}</tr></thead><tbody>
      ${emps.map(e=>`<tr><td>${esc(e.nombre)}<div class="muted">${esc(e.cargo)}</div></td><td class="muted">${esc(e.area)}</td>
        ${dias.map(f=>`<td><select data-f="${f}" data-c="${esc(e.cedula)}" onchange="CH.progEdit[this.dataset.f][this.dataset.c]=this.value">${opciones(progEdit[f]?.[e.cedula]||'')}</select></td>`).join('')}
      </tr>`).join('')}</tbody></table></div>
      <p class="muted" style="margin-top:6px">★ domingo o festivo</p>` : '<div class="loading">No hay empleados activos con control de horas en esta área.</div>'}`;
}
function cambiarSemana(f){ if(!f) return; S.semana = lunesDe(f); renderProgramacion(); }
async function copiarSemanaAnterior(){
  const ant = M.sumarDias(S.semana,-7);
  const prog = (await get(query(ref(db, P_PROG), orderByKey(), startAt(ant), endAt(M.sumarDias(ant,6))))).val() || {};
  const dias = rangoFechas(S.semana, M.sumarDias(S.semana, 6));
  dias.forEach((f,i)=>{ const fa = M.sumarDias(ant,i); progEdit[f] = {}; for(const [c,p] of Object.entries(prog[fa]||{})) progEdit[f][c]=p.turno; });
  dibujarProgramacion(dias); toast('Semana anterior copiada — revisa y guarda');
}
async function guardarProgramacion(){
  const upd = {};
  for(const [f, porCed] of Object.entries(progEdit)){
    for(const [c, t] of Object.entries(porCed)){
      upd[`${f}/${c}`] = t ? { turno: t, area: S.empleados[c]?.area || '', _por: S.usuario, _ts: Date.now() } : null;
    }
  }
  try{ await update(ref(db, P_PROG), upd); toast('✓ Programación guardada'); }
  catch(e){ console.error(e); toast('✗ Error al guardar', 3500); }
}

// ═══ REVISIÓN ══════════════════════════════════════════════
async function cargarPeriodo(){
  $('ch-content').innerHTML = '<div class="loading">Cargando marcaciones...</div>';
  try{
    const [m, p] = await Promise.all([
      get(ref(db, P_MARC)),
      get(query(ref(db, P_PROG), orderByKey(), startAt(S.desde), endAt(S.hasta)))
    ]);
    S.marcaciones = Object.entries(m.val()||{}).map(([key,v])=>({key,...v})).filter(r=>r.cedula && r.entradaTS);
    S.programacion = p.val() || {};
  }catch(e){ console.error(e); toast('✗ Error al cargar datos', 3500); }
  recalcular();
}
function recalcular(){
  S.liq = M.liquidarPeriodo({ marcaciones: S.marcaciones, empleados: S.empleados, programacion: S.programacion, desde: S.desde, hasta: S.hasta });
}
function barraPeriodo(onCambio){
  return `<div class="field"><label>Desde</label><input type="date" id="pd-d" value="${S.desde}"></div>
    <div class="field"><label>Hasta</label><input type="date" id="pd-h" value="${S.hasta}"></div>
    <button class="btn btn-primary" onclick="CH.cambiarPeriodo('${onCambio}')">Cargar período</button>`;
}
async function cambiarPeriodo(destino){
  const d = $('pd-d').value, h = $('pd-h').value;
  if(!d || !h || d > h){ toast('Revisa las fechas del período'); return; }
  S.desde = d; S.hasta = h; await cargarPeriodo(); irA(destino);
}
async function renderRevision(){
  if(!S.liq) await cargarPeriodo();
  const filas = S.liq.filas.filter(f=>{
    const nombre = (f.emp.nombre || f.m.nombre || '').toUpperCase();
    if(S.buscar && !nombre.includes(S.buscar.toUpperCase()) && !String(f.m.cedula).includes(S.buscar)) return false;
    return !S.soloAlertas || f.r.alertas.length;
  });
  const conAlerta = S.liq.filas.filter(f=>f.r.alertas.length).length;
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Revisión de marcaciones</strong>
      ${S.liq.filas.length} registros del ${fechaCorta(S.desde)} al ${fechaCorta(S.hasta)} · ${conAlerta} con alertas. Aprueba extras, marca novedades de 12 h y corrige marcaciones; cada cambio queda con tu nombre.</div>
    <div class="toolbar">${barraPeriodo('revision')}
      <div class="field"><label>Buscar</label><input id="rv-b" value="${esc(S.buscar)}" placeholder="Nombre o cédula" onchange="CH.S.buscar=this.value;CH.renderRevision()"></div>
      <label class="chk"><input type="checkbox" ${S.soloAlertas?'checked':''} onchange="CH.S.soloAlertas=this.checked;CH.renderRevision()"> Solo con alertas</label>
      <button class="btn" onclick="CH.formMarcacionManual()">+ Marcación manual</button>
    </div>
    ${filas.length ? `<div class="table-wrap"><table class="t"><thead><tr>
      <th>Fecha</th><th>Empleado</th><th>Prog.</th><th>Turno</th><th>Entrada</th><th>Salida</th>
      <th>Ord.</th><th>Extra</th><th>Por aprobar</th><th>Alertas</th><th>Acciones</th></tr></thead><tbody>
      ${filas.map(filaRevision).join('')}</tbody></table></div>`
      : `<div class="loading">${S.soloAlertas?'No hay registros con alertas en el período.':'No hay registros en el período.'}</div>`}`;
}
function filaRevision(f){
  const m = f.m, ef = f.efectiva || m, r = f.r, h = f.horas;
  const ord = (h['001']||0)+(h['002']||0)+(h['010']||0)+(h['015']||0);
  const ext = (h['006']||0)+(h['007']||0)+(h['008']||0)+(h['009']||0);
  const pend = (r.pendienteAntesMin||0)+(r.pendienteDespuesMin||0);
  const corr = m.correccion ? ' <span class="badge b-warn" title="'+esc(m.correccion.motivo||'')+'">corregida</span>' : '';
  if(f.tipo==='ausencia') return `<tr><td>${diaSem(m.fecha)} ${fechaCorta(m.fecha)}</td><td>${esc(f.emp.nombre||m.cedula)}<div class="muted">${esc(m.cedula)}</div></td>
    <td>${esc(f.prog)}</td><td colspan="7">${r.alertas.map(alertaBadge).join('')}</td><td></td></tr>`;
  return `<tr>
    <td>${diaSem(m.fecha)} ${fechaCorta(m.fecha)}${M.esDominicalOFestivo(m.fecha)?' ★':''}</td>
    <td>${esc(f.emp.nombre||m.nombre)}<div class="muted">${esc(m.cedula)}</div></td>
    <td>${esc(f.prog||'—')}</td>
    <td>${esc(m.turno)}${m.novedad?`<div><span class="badge b-warn">${esc(m.novedad)}</span></div>`:''}</td>
    <td>${hhmm(ef.entradaTS)}${corr}</td>
    <td>${hhmm(ef.salidaTS)}${ef.salidaTS && M.partesLocales(ef.salidaTS).fecha!==m.fecha?' <span class="muted">+1</span>':''}</td>
    <td class="n">${num(ord)}</td><td class="n">${num(ext)}</td>
    <td>${r.pendienteAntesMin?`<label class="chk"><input type="checkbox" onchange="CH.aprobar('${m.key}','aprobadoAntes',this.checked)"> ${r.pendienteAntesMin} min antes</label>`:''}
        ${r.pendienteDespuesMin?`<label class="chk"><input type="checkbox" onchange="CH.aprobar('${m.key}','aprobadoDespues',this.checked)"> ${r.pendienteDespuesMin} min después</label>`:''}
        ${m.aprobadoAntes?`<label class="chk"><input type="checkbox" checked onchange="CH.aprobar('${m.key}','aprobadoAntes',this.checked)"> antes aprobada</label>`:''}
        ${m.aprobadoDespues?`<label class="chk"><input type="checkbox" checked onchange="CH.aprobar('${m.key}','aprobadoDespues',this.checked)"> después aprobada</label>`:''}
        ${!pend && !m.aprobadoAntes && !m.aprobadoDespues ? '<span class="muted">—</span>':''}</td>
    <td>${r.alertas.filter(a=>a!=='EXTRA_PENDIENTE').map(alertaBadge).join('')}${pend && !m.novedad && pend>=180 ? '<span class="badge b-warn">¿Novedad 12 h?</span>' : ''}${!r.alertas.length ? '<span class="badge b-ok">OK</span>' : ''}</td>
    <td style="white-space:nowrap">
      <select onchange="CH.marcarNovedad('${m.key}', this.value)" title="Novedad de 12 h">
        <option value="">Sin novedad</option>${Object.entries(M.NOVEDADES).map(([k,v])=>`<option value="${k}" ${m.novedad===k?'selected':''}>${esc(v.nombre)}</option>`).join('')}
      </select>
      <button class="btn btn-sm" onclick="CH.formCorreccion('${m.key}')">Corregir</button></td>
  </tr>`;
}
async function guardarEnMarcacion(key, cambios, msg){
  try{
    const firma = { _revisadoPor: S.usuario, _revisadoTS: Date.now() };
    await update(ref(db, `${P_MARC}/${key}`), { ...cambios, ...firma });
    const m = S.marcaciones.find(x=>x.key===key); Object.assign(m, cambios, firma);
    recalcular(); toast(msg); renderRevision();
  }catch(e){ console.error(e); toast('✗ No se pudo guardar', 3500); }
}
function aprobar(key, campo, valor){ guardarEnMarcacion(key, { [campo]: valor, [campo+'Por']: valor ? S.usuario : null }, valor ? '✓ Extra aprobada' : 'Aprobación retirada'); }
function marcarNovedad(key, nov){ guardarEnMarcacion(key, { novedad: nov || null }, nov ? '✓ Novedad registrada' : 'Novedad retirada'); }
const aInputLocal = ts => { if(!ts) return ''; const p = M.partesLocales(ts); return `${p.fecha}T${p.hhmm}`; };
const deInputLocal = v => v ? M.localAEpoch(v.slice(0,10), v.slice(11,16)) : null;
function formCorreccion(key){
  const m = S.marcaciones.find(x=>x.key===key); const ef = { ...m, ...(m.correccion||{}) };
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="card-title">Corregir marcación — ${esc(m.nombre)}</div>
    <p class="muted" style="margin-bottom:10px">Portería registró: entrada ${hhmm(m.entradaTS)} · salida ${hhmm(m.salidaTS)}. La marcación original se conserva; la corrección queda aparte con tu nombre y el motivo.</p>
    <div class="grid">
      <div class="field"><label>Turno</label><select id="co-t">${M.TURNOS_ORDEN.map(t=>`<option ${t===m.turno?'selected':''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>Entrada</label><input type="datetime-local" id="co-e" value="${aInputLocal(ef.entradaTS)}"></div>
      <div class="field"><label>Salida</label><input type="datetime-local" id="co-s" value="${aInputLocal(ef.salidaTS)}"></div>
    </div>
    <div class="field"><label>Motivo (obligatorio)</label><input id="co-m" value="${esc(m.correccion?.motivo)}" placeholder="Ej.: olvidó marcar salida, confirmado por supervisor"></div>
    <div class="toolbar" style="justify-content:flex-end">
      ${m.correccion?`<button class="btn" onclick="CH.quitarCorreccion('${key}')">Quitar corrección</button>`:''}
      <button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.guardarCorreccion('${key}')">Guardar</button></div>
  </div></div>`;
}
function guardarCorreccion(key){
  const motivo = $('co-m').value.trim(); if(!motivo){ toast('Escribe el motivo'); return; }
  const e = deInputLocal($('co-e').value), s = deInputLocal($('co-s').value);
  if(!e){ toast('Falta la entrada'); return; }
  if(s && s <= e){ toast('La salida debe ser después de la entrada'); return; }
  cerrarModal();
  guardarEnMarcacion(key, { turno: $('co-t').value, correccion: { entradaTS: e, salidaTS: s, motivo, por: S.usuario, ts: Date.now() } }, '✓ Corrección guardada');
}
function quitarCorreccion(key){ cerrarModal(); guardarEnMarcacion(key, { correccion: null }, 'Corrección retirada'); }
function formMarcacionManual(){
  const emps = Object.values(S.empleados).filter(e=>e.activo!==false).sort((a,b)=>(a.nombre||'').localeCompare(b.nombre||''));
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="card-title">Marcación manual (sin registro de portería)</div>
    <div class="field"><label>Empleado</label><select id="mm-c">${emps.map(e=>`<option value="${esc(e.cedula)}">${esc(e.nombre)} · ${esc(e.cedula)}</option>`).join('')}</select></div>
    <div class="grid">
      <div class="field"><label>Fecha del turno</label><input type="date" id="mm-f" value="${S.hasta}"></div>
      <div class="field"><label>Turno</label><select id="mm-t">${M.TURNOS_ORDEN.map(t=>`<option>${t}</option>`).join('')}</select></div>
      <div class="field"><label>Entrada</label><input type="datetime-local" id="mm-e"></div>
      <div class="field"><label>Salida</label><input type="datetime-local" id="mm-s"></div>
    </div>
    <div class="field"><label>Motivo (obligatorio)</label><input id="mm-m"></div>
    <div class="toolbar" style="justify-content:flex-end"><button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.guardarMarcacionManual()">Guardar</button></div>
  </div></div>`;
}
async function guardarMarcacionManual(){
  const ced = $('mm-c').value, e = deInputLocal($('mm-e').value), s = deInputLocal($('mm-s').value), motivo = $('mm-m').value.trim();
  if(!e || !s || s<=e){ toast('Revisa entrada y salida'); return; }
  if(!motivo){ toast('Escribe el motivo'); return; }
  const emp = S.empleados[ced];
  const reg = { fecha: $('mm-f').value, estado:'cerrado', cedula: ced, nombre: emp.nombre, cargo: emp.cargo||'', turno: $('mm-t').value,
    horaEntrada: M.partesLocales(e).hhmm, horaSalida: M.partesLocales(s).hhmm, entradaTS: e, salidaTS: s,
    origen: 'MANUAL_TH', motivoManual: motivo, portero1: '', portero2: '', _creado: new Date().toISOString(), _portero: S.usuario };
  try{ const r = push(ref(db, P_MARC)); await set(r, reg); S.marcaciones.push({ key: r.key, ...reg }); recalcular(); cerrarModal(); toast('✓ Marcación agregada'); renderRevision(); }
  catch(err){ console.error(err); toast('✗ No se pudo guardar', 3500); }
}

// ═══ LIQUIDACIÓN ═══════════════════════════════════════════
async function renderLiquidacion(){
  if(!S.liq) await cargarPeriodo();
  const res = S.liq.resumen;
  const pendientes = S.liq.filas.filter(f=>(f.r.pendienteAntesMin||0)+(f.r.pendienteDespuesMin||0)>0).length;
  const sinSalida = S.liq.filas.filter(f=>f.r.alertas.includes('SIN_SALIDA')).length;
  const ausencias = S.liq.filas.filter(f=>f.tipo==='ausencia').length;
  const sinCedulaMaestra = res.filter(t=>!S.empleados[t.cedula]).length;
  const avisos = [
    pendientes && `${pendientes} registros con extras sin aprobar (no se incluyen)`,
    sinSalida && `${sinSalida} registros sin salida (no suman horas)`,
    ausencias && `${ausencias} ausencias frente a la programación`,
    sinCedulaMaestra && `${sinCedulaMaestra} cédulas que no están en la lista maestra`,
  ].filter(Boolean);
  const tot = {}; M.CONCEPTOS.forEach(c=>tot[c.cod]=res.reduce((s,t)=>s+(t.horas[c.cod]||0),0));
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Liquidación para SIESA</strong>
      Horas por concepto del ${fechaCorta(S.desde)} al ${fechaCorta(S.hasta)}. El NMBATCH lleva 006, 007, 010, 015, 013, 008 y 009, con el mismo formato de la macro actual.</div>
    <div class="toolbar">${barraPeriodo('liquidacion')}
      <button class="btn" onclick="CH.descargarHoras()">Excel hoja HORAS</button>
      <button class="btn btn-primary" onclick="CH.descargarNMBATCH()">Generar NMBATCH.DAT</button>
      <button class="btn" onclick="CH.descargarRegistroExtras()">Registro de horas extra</button>
    </div>
    ${avisos.length ? `<div class="card" style="border-left:4px solid var(--amarillo)"><div class="card-title">Antes de generar</div>
      ${avisos.map(a=>`<div style="font-size:13px;padding:2px 0">• ${esc(a)}</div>`).join('')}
      <div class="muted" style="margin-top:6px">Puedes resolverlos en Revisión. Si generas igual, quedan por fuera.</div></div>` : ''}
    ${res.length ? `<div class="table-wrap"><table class="t"><thead>
      <tr><th></th><th></th>${M.CONCEPTOS.map(c=>`<th style="text-align:right">${c.cod}</th>`).join('')}<th>Días</th></tr>
      <tr><th>Cédula</th><th>Nombre</th>${M.CONCEPTOS.map(c=>`<th style="font-weight:500;font-size:10px;white-space:normal;min-width:70px">${esc(c.nombre)}</th>`).join('')}<th></th></tr></thead><tbody>
      ${res.map(t=>`<tr><td>${esc(t.cedula)}${S.empleados[t.cedula]?'':' <span class="badge b-err">no está en lista</span>'}</td><td>${esc(t.nombre)}</td>
        ${M.CONCEPTOS.map(c=>`<td class="n">${num(t.horas[c.cod])}</td>`).join('')}<td class="n">${t.dias}</td></tr>`).join('')}
      <tr><td></td><td><strong>Total</strong></td>${M.CONCEPTOS.map(c=>`<td class="n"><strong>${num(tot[c.cod])}</strong></td>`).join('')}<td></td></tr>
      </tbody></table></div>` : '<div class="loading">No hay horas en el período.</div>'}`;
}
const tituloPeriodo = () => `HORAS Y RECARGOS ${fechaCorta(S.desde)} AL ${fechaCorta(S.hasta)} ${S.hasta.slice(0,4)}`;
function estiloEncabezado(ws, filas, cols){
  for(const r of filas) for(let c=0;c<cols;c++){ const a = XLSX.utils.encode_cell({r,c}); if(ws[a]) ws[a].s = { fill:{fgColor:{rgb:'F5C200'}}, font:{bold:true,color:{rgb:'111111'}}, alignment:{wrapText:true,vertical:'center'} }; }
}
function descargarHoras(){
  const res = S.liq.resumen;
  const aoa = [
    ['CONCEPTO SIESA', '', ...M.CONCEPTOS.map(c=>c.cod)],
    ['EMPLEADO', 'NOMBRE', ...M.CONCEPTOS.map(c=>c.nombre)],
    [tituloPeriodo()],
    ...res.map(t=>[t.cedula, t.nombre, ...M.CONCEPTOS.map(c=>t.horas[c.cod]||0)])
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Los códigos de concepto como texto para conservar los ceros
  M.CONCEPTOS.forEach((c,i)=>{ ws[XLSX.utils.encode_cell({r:0,c:i+2})] = { t:'s', v:c.cod }; });
  res.forEach((t,i)=>{ ws[XLSX.utils.encode_cell({r:i+3,c:0})] = { t:'s', v:String(t.cedula) }; });
  estiloEncabezado(ws, [0,1], M.CONCEPTOS.length+2);
  ws['!cols'] = [{wch:14},{wch:34},...M.CONCEPTOS.map(()=>({wch:14}))];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'HORAS');
  XLSX.writeFile(wb, `HORAS_${S.desde}_a_${S.hasta}.xlsx`);
}
function descargarNMBATCH(){
  const res = S.liq.resumen.filter(t=>CONCEPTOS_CON_VALOR(t));
  if(!res.length){ toast('No hay horas para exportar'); return; }
  const faltan = res.filter(t=>!S.empleados[t.cedula]);
  if(faltan.length && !confirm(`${faltan.length} cédulas no están en la lista maestra (${faltan.map(t=>t.cedula).join(', ')}). ¿Generar igual?`)) return;
  const txt = M.generarNMBATCH(res);
  const blob = new Blob([txt], {type:'text/plain'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'NMBATCH.DAT'; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
  set(push(ref(db, 'porteria/ControlHoras/liquidaciones')), { desde:S.desde, hasta:S.hasta, generadoPor:S.usuario, ts:Date.now(), lineas: txt.trim().split('\r\n').length,
    resumen: Object.fromEntries(res.map(t=>[t.cedula, t.horas])) }).catch(console.error);
  toast(`✓ NMBATCH.DAT generado (${txt.trim().split('\r\n').length} líneas)`);
}
const CONCEPTOS_CON_VALOR = t => M.CONCEPTOS_NMBATCH.some(c=>t.horas[c]>0);
function descargarRegistroExtras(){
  const filas = S.liq.filas.filter(f=>f.tipo==='marcacion' && ['006','007','008','009'].some(c=>f.horas[c]>0));
  const aoa = [
    ['REGISTRO DE TRABAJO SUPLEMENTARIO — ALIMENTO ENERGÉTICO PROTEICO S.A.S. (art. 162 CST)'],
    [`Período ${S.desde} a ${S.hasta}`],
    ['Fecha','Nombre','Cédula','Edad','Sexo','Actividad / cargo','Turno','Novedad','Entrada','Salida',
     'HE diurnas (006)','HE nocturnas (007)','HE festivas diurnas (008)','HE festivas nocturnas (009)','Aprobó'],
    ...filas.map(f=>{ const e=f.emp, m=f.efectiva; return [m.fecha, e.nombre||m.nombre, m.cedula, edad(e.fechaNacimiento), e.sexo||'', e.cargo||m.cargo||'',
      m.turno, m.novedad||'', hhmm(m.entradaTS), hhmm(m.salidaTS),
      f.horas['006']||0, f.horas['007']||0, f.horas['008']||0, f.horas['009']||0,
      [m.aprobadoAntesPor, m.aprobadoDespuesPor, m._revisadoPor].filter(Boolean)[0] || (e.autorizacion?'Autorización permanente':'') ]; })
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa); estiloEncabezado(ws, [2], 15);
  ws['!cols'] = [{wch:11},{wch:34},{wch:13},{wch:6},{wch:6},{wch:26},{wch:7},{wch:8},{wch:8},{wch:8},{wch:11},{wch:11},{wch:11},{wch:11},{wch:20}];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Registro extras');
  XLSX.writeFile(wb, `Registro_horas_extra_${S.desde}_a_${S.hasta}.xlsx`);
}

window.CH = { ingresar, irA, formEmpleado, cerrarModal, guardarEmpleado, importarEmpleados,
  cambiarSemana, copiarSemanaAnterior, guardarProgramacion, dibujarProgramacion, progEdit,
  cambiarPeriodo, renderRevision, aprobar, marcarNovedad, formCorreccion, guardarCorreccion, quitarCorreccion,
  formMarcacionManual, guardarMarcacionManual, descargarHoras, descargarNMBATCH, descargarRegistroExtras, S };


const CSS = `
.ch .ch-tabs{display:flex;overflow-x:auto;border-bottom:1px solid var(--gris2);margin:-4px 0 12px}
.ch .ch-tab{flex:0 0 auto;padding:10px 14px;border:none;background:transparent;font-size:13px;color:var(--gris3);cursor:pointer;border-bottom:3px solid transparent;font-family:inherit;font-weight:600}
.ch .ch-tab.active{color:var(--negro);border-bottom-color:var(--amarillo)}
.ch .card-dark{background:var(--negro);border-color:var(--negro);color:#ccc;font-size:13px}
.ch .card-dark strong{color:var(--amarillo);font-size:15px;display:block;margin-bottom:2px}
.ch .grid,.ch-modal .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
.ch .toolbar,.ch-modal .toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-bottom:12px}
.ch .toolbar .field{margin-bottom:0;min-width:150px}
.ch .btn,.ch-modal .btn{padding:9px 14px;font-size:13px;font-weight:600;white-space:nowrap}
.ch .btn-sm{padding:4px 9px;font-size:12px}
.ch .table-wrap{overflow:auto;max-height:70vh;border:1px solid var(--gris2);border-radius:8px}
.ch table.t{border-collapse:collapse;width:100%;font-size:12px}
.ch table.t th{background:var(--negro);color:var(--amarillo);padding:7px 9px;text-align:left;position:sticky;top:0;z-index:2;white-space:nowrap}
.ch table.t td{padding:6px 9px;border-bottom:1px solid var(--gris2);vertical-align:top}
.ch table.t tr:nth-child(even) td{background:var(--gris)}
.ch table.t td.n{text-align:right;font-variant-numeric:tabular-nums}
.ch table.t select{padding:4px;font-size:12px;border:1px solid var(--gris2);border-radius:6px;font-family:inherit}
.ch .badge,.ch-modal .badge{margin:1px 2px 1px 0;white-space:nowrap}
.b-ok{background:var(--verde-bg);color:var(--verde)} .b-warn{background:#fff3cd;color:#856404} .b-err{background:var(--rojo-bg);color:var(--rojo)}
.ch .muted,.ch-modal .muted{color:var(--gris3);font-size:12px}
.ch-modal .modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:100;padding:16px}
.ch-modal .modal{background:#fff;border-radius:12px;padding:18px;width:100%;max-width:560px;max-height:90vh;overflow:auto}
.ch .chk,.ch-modal .chk{display:flex;align-items:center;gap:6px;font-size:13px}
.ch .chk input,.ch-modal .chk input{width:auto}`;

/** Monta el módulo dentro de Portería. el = contenedor, dbPorteria = instancia de Firebase de Portería */
export function montar(el, dbPorteria){
  db = dbPorteria;
  if(!document.getElementById('ch-css')){ const s=document.createElement('style'); s.id='ch-css'; s.textContent=CSS; document.head.appendChild(s); }
  if(!document.getElementById('ch-modal')){ const m=document.createElement('div'); m.id='ch-modal'; m.className='ch-modal'; document.body.appendChild(m); }
  el.innerHTML = `<div class="ch">
    <div class="card" style="background:var(--negro);border-color:var(--negro);display:flex;justify-content:space-between;align-items:center">
      <div style="color:var(--amarillo);font-weight:700;font-size:15px">⏱ Control de Horas <span style="color:#aaa;font-weight:400;font-size:12px">· piloto</span></div>
      <div style="color:#aaa;font-size:12px">TH: <strong id="ch-usuario" style="color:var(--amarillo)">—</strong></div></div>
    <div class="ch-tabs" id="ch-tabs" style="display:none">
      <button class="ch-tab" data-tab="revision" onclick="CH.irA('revision')">Revisión</button>
      <button class="ch-tab" data-tab="liquidacion" onclick="CH.irA('liquidacion')">Liquidación SIESA</button>
      <button class="ch-tab" data-tab="programacion" onclick="CH.irA('programacion')">Programación</button>
      <button class="ch-tab" data-tab="empleados" onclick="CH.irA('empleados')">Empleados</button>
    </div>
    <div id="ch-content"></div></div>`;
  S.liq = null;   // recarga datos al volver al módulo
  if(S.usuario) iniciar(); else renderLogin();
}
