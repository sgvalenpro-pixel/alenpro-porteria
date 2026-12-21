// ═══════════════════════════════════════════════════════════════
// APu Portería — Módulo Control de Horas (Talento Humano y Contabilidad)
// Empleados, programación de turnos, revisión de marcaciones y liquidación
// SIESA (hoja HORAS, NMBATCH.DAT y registro de horas extra).
// Lo carga index.html al entrar al módulo. Piloto v0.1 — diciembre 2026.
// ═══════════════════════════════════════════════════════════════
import { ref, get, set, update, push, query, orderByKey, startAt, endAt } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import * as M from './motor.js';
import * as PX from './programacion-excel.js';
import * as FX from './formato-extras.js';

let db = null;   // la entrega Portería al montar el módulo
let firebaseConfig = null;   // para crear las cuentas internas de los porteros

// Rutas en Firebase
const P_EMP = 'porteria/ControlHoras/empleados';
const P_PROG = 'porteria/ControlHoras/programacion';
const P_ALIAS = 'porteria/ControlHoras/alias';         // nombre como lo escribe producción → cédula
const P_PAPELERA = 'porteria/ControlHoras/papelera';   // registros borrados (copia con motivo)
const P_PROCESOS = 'porteria/ControlHoras/procesos';   // resumen por día que muestra el calendario del APu
const P_PORTEROS = 'porteria/ControlHoras/porteros';   // PIN de cada portero (salt + SHA-256), lo asigna TH
const P_MARC = 'porteria/PersonalA+P';
const P_FIRMAS = 'porteria/ControlHoras/firmas';       // firmas digitales del FOR-TH-018 { fecha: { cedula: { trabajador, director } } }   // lo escribe la app de Portería

// Acceso: solo con la sesión del APu (hub) de Talento Humano, Contabilidad, Administración o SST
const ROLES = ['talento','contabilidad','admin','sst','samuel','produccion'];
// Producción solo ve y edita la Programación (sube el Excel de producción); no ve horas, liquidación ni empleados
const SOLO_PROGRAMACION = ['produccion'];
// Quién puede recoger firmas en el FOR-TH-018 (la del trabajador se toma en su presencia; la del director es la de quien aprueba)
const FIRMAN = ['talento','admin','samuel','produccion'];
// Quién sube y modifica la programación: Producción (responsable) y Talento Humano (respaldo si Producción no puede).
// Los demás roles la consultan.
const EDITA_PROGRAMACION = ['produccion','talento','samuel'];
const puedeProgramar = () => EDITA_PROGRAMACION.includes(S.rol);
// Quiénes administran el PIN de los porteros: Talento Humano y COMERCIAL (dirección)
const ADMIN_PIN = ['talento','samuel'];
const AREAS = ['PRODUCCIÓN','LABORATORIO','CALIDAD','RECIBO','LOGÍSTICA','MANTENIMIENTO','CALDERA','PORTERÍA','SERVICIOS GENERALES',
  'ADMINISTRACIÓN','COMERCIAL','CONTABILIDAD','TALENTO HUMANO','SST','COMPRAS'];
// Solo Talento Humano (y Samuel) crea o modifica empleados: cargo, área, horario. Los demás roles los consultan.
const EDITA_EMPLEADOS = ADMIN_PIN;
const faltaCargoArea = e => !String(e.cargo||'').trim() || !String(e.area||'').trim();

const S = { usuario: '', rol: '', tab: 'revision',
  empleados: {}, desde: '', hasta: '', marcaciones: [], programacion: {}, liq: null,
  semana: '', area: '', soloAlertas: false, buscar: '' };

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
// Por defecto: los últimos 15 días incluyendo hoy
function quincenaPorDefecto(){ const h=hoy(); return { desde: M.sumarDias(h,-14), hasta: h }; }
function edad(fn){ if(!fn) return ''; const [y,m,d]=fn.split('-').map(Number); const [Y,Mo,D]=hoy().split('-').map(Number); return Y-y-((Mo<m||(Mo===m&&D<d))?1:0); }
const alertaBadge = a => {
  const err = ['SIN_SALIDA','AUSENTE','SALIDA_ANTES_DE_ENTRADA','TURNO_DESCONOCIDO','EXTRA_SOBRE_LIMITE'];
  return `<span class="badge ${err.includes(a)?'b-err':'b-warn'}">${esc(M.TEXTO_ALERTA[a]||a)}</span>`;
};

// ─── acceso ────────────────────────────────────────────────
function renderSinAcceso(){
  $('ch-content').innerHTML = `
    <div class="card" style="max-width:460px;margin:40px auto;text-align:center">
      <div class="card-title">Acceso restringido</div>
      <p style="font-size:14px;line-height:1.6;margin-bottom:12px">Control de Horas es para Talento Humano, Contabilidad, Administración, SST y Producción (programación).
        Ingresa al APu con tu usuario y entra a Portería desde allí.</p>
      <a class="btn btn-primary" href="https://sgvalenpro-pixel.github.io/alenpro-hub/">Ir al APu</a>
    </div>`;
}
async function iniciar(){
  $('ch-usuario').textContent = S.usuario; $('ch-tabs').style.display = 'flex';
  document.querySelectorAll('.ch-tab[data-tab=porteros]').forEach(b=>b.style.display = ADMIN_PIN.includes(S.rol) ? '' : 'none');
  if(SOLO_PROGRAMACION.includes(S.rol)){
    document.querySelectorAll('.ch-tab').forEach(b=>b.style.display = ['programacion','formato'].includes(b.dataset.tab) ? '' : 'none');
    S.tab = 'programacion';
    $('ch-titulo').textContent = '📅 Programación de turnos';
  }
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
  if(tab==='porteros' && !ADMIN_PIN.includes(S.rol)){ tab = S.tab = 'revision'; }
  if(SOLO_PROGRAMACION.includes(S.rol) && !['programacion','formato'].includes(tab)){ tab = S.tab = 'programacion'; }
  document.querySelectorAll('.ch-tab').forEach(b=>b.classList.toggle('active', b.dataset.tab===tab));
  ({ revision: renderRevision, liquidacion: renderLiquidacion, programacion: renderProgramacion, empleados: renderEmpleados, porteros: renderPorteros, formato: renderFormato })[tab]();
}

// ═══ EMPLEADOS ═════════════════════════════════════════════
function renderEmpleados(){
  const puede = EDITA_EMPLEADOS.includes(S.rol);
  const todos = Object.values(S.empleados);
  const nFaltan = todos.filter(e=>e.activo!==false && faltaCargoArea(e)).length;
  const ver = S.verEmp || 'activos';
  const nAct = todos.filter(e=>e.activo!==false).length, nRet = todos.length - nAct;
  const lista = todos.filter(e=> ver==='todos' || (ver==='activos') === (e.activo!==false))
    .filter(e=>!S.soloSinCargo || (e.activo!==false && faltaCargoArea(e)))
    .sort((a,b)=>(a.nombre||'').localeCompare(b.nombre||''));
  const falta = '<span class="badge b-warn">Falta</span>';
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Lista maestra de empleados</strong>
      La cédula es la llave de todo: es la que viaja en el NMBATCH a SIESA. Portería solo puede registrar a quien esté aquí.
      ${puede ? '' : '<br>Solo Talento Humano modifica esta lista; aquí puedes consultarla.'}</div>
    <div class="toolbar">
      <div class="field"><label>Ver</label><select onchange="CH.S.verEmp=this.value;CH.renderEmpleados()">
        <option value="activos" ${ver==='activos'?'selected':''}>Activos (${nAct})</option>
        <option value="retirados" ${ver==='retirados'?'selected':''}>Retirados (${nRet})</option>
        <option value="todos" ${ver==='todos'?'selected':''}>Todos (${todos.length})</option></select></div>
      ${puede ? `<button class="btn btn-primary" onclick="CH.formEmpleado()">+ Contratación (agregar empleado)</button>
      <label class="btn">Importar Excel<input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="CH.importarEmpleados(this)"></label>` : ''}
      <label class="chk"><input type="checkbox" ${S.soloSinCargo?'checked':''} onchange="CH.S.soloSinCargo=this.checked;CH.renderEmpleados()"> Solo sin cargo o área (${nFaltan})</label>
      ${puede ? '<span class="muted">Columnas reconocidas: CEDULA, NOMBRE, CARGO, AREA, TIPO, EMPRESA, SEXO, FECHA_NACIMIENTO, CONTROL_HORAS, HORARIO (ADMINISTRATIVO), AUT_TURNO, AUT_DESDE</span>' : ''}
    </div>
    ${lista.length ? `<div class="table-wrap"><table class="t"><thead><tr>
      <th>Cédula</th><th>Nombre</th><th>Cargo</th><th>Área</th><th>Horario</th><th>Tipo</th><th>Sexo</th><th>Edad</th><th>Control de horas</th><th>Entrada anticipada</th><th>Estado</th><th></th></tr></thead><tbody>
      ${lista.map(e=>`<tr>
        <td>${esc(e.cedula)}</td><td>${esc(e.nombre)}</td><td>${e.cargo?esc(e.cargo):falta}</td><td>${e.area?esc(e.area):falta}</td>
        <td>${e.horarioFijo?'<span class="badge b-ok">'+esc(e.horarioFijo==='ADMINISTRATIVO'?'Administrativo':e.horarioFijo)+'</span>':'<span class="muted">Por programación</span>'}</td>
        <td>${esc(e.tipo)}${e.empresa?' · '+esc(e.empresa):''}</td>
        <td>${esc(e.sexo)}</td><td>${esc(edad(e.fechaNacimiento))}</td>
        <td>${e.controlHoras===false?'<span class="badge b-warn">No aplica</span>':'Sí'}</td>
        <td>${e.autorizacion?.desde?esc((e.autorizacion.turno||'')+' desde '+e.autorizacion.desde):''}</td>
        <td>${e.activo===false
          ? `<span class="badge b-err">Retirado</span>${e.retiro?`<div class="muted">${esc(fechaCorta(e.retiro.fecha))}/${esc((e.retiro.fecha||'').slice(2,4))} · ${esc(e.retiro.motivo)}</div>`:''}`
          : `<span class="badge b-ok">Activo</span>${e.fechaIngreso?`<div class="muted">desde ${esc(fechaCorta(e.fechaIngreso))}/${esc(e.fechaIngreso.slice(2,4))}</div>`:''}`}</td>
        <td style="white-space:nowrap">${!puede ? '' : e.activo===false
          ? `<button class="btn btn-sm" onclick="CH.reintegrar('${esc(e.cedula)}')">Reintegrar</button> <button class="btn btn-sm" onclick="CH.formEliminarEmpleado('${esc(e.cedula)}')">🗑️</button>`
          : `<button class="btn btn-sm" onclick="CH.formEmpleado('${esc(e.cedula)}')">Editar</button> <button class="btn btn-sm" onclick="CH.formRetiro('${esc(e.cedula)}')">Retirar</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="loading">${S.soloSinCargo ? 'Todos los empleados activos tienen cargo y área.' : ver==='retirados' ? 'No hay empleados retirados.' : 'Aún no hay empleados. Importa el Excel con la lista o agrégalos uno por uno.'}</div>`}
    ${puede ? '<p class="muted" style="margin-top:8px">Despidos, renuncias y fin de contrato se registran con «Retirar»: la persona sale de portería y de la programación, y su historial de horas se conserva (el registro de horas extra es obligatorio, art. 162 CST). 🗑️ Eliminar es solo para un empleado creado por error.</p>' : ''}`;
}

// ─── Retiro (despido, renuncia, fin de contrato) y reintegro ──────
const MOTIVOS_RETIRO = ['Despido','Renuncia','Terminación de contrato','Fin de contrato temporal','Pensión','Otro'];
function formRetiro(ced){
  if(!EDITA_EMPLEADOS.includes(S.rol)){ toast('Solo Talento Humano modifica empleados'); return; }
  const e = S.empleados[ced]; if(!e) return;
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="card-title">Retirar empleado</div>
    <p style="margin-bottom:10px"><strong>${esc(e.nombre)}</strong> · CC ${esc(e.cedula)}${e.cargo?' · '+esc(e.cargo):''}</p>
    <div class="grid">
      <div class="field"><label>Último día laborado</label><input id="rt-f" type="date" value="${hoy()}"></div>
      <div class="field"><label>Motivo</label><select id="rt-m">${MOTIVOS_RETIRO.map(m=>`<option>${m}</option>`).join('')}</select></div>
      <div class="field" style="grid-column:1/-1"><label>Observación (opcional)</label><input id="rt-o"></div>
    </div>
    <p class="muted" style="margin-top:8px">Deja de aparecer en portería y en la programación, y se quitan sus turnos programados después de esa fecha. Sus registros de horas se conservan para la liquidación y el registro de extras.</p>
    <div class="toolbar" style="margin-top:12px;justify-content:flex-end">
      <button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.retirar('${esc(ced)}')">Retirar</button></div>
  </div></div>`;
}
async function retirar(ced){
  if(!EDITA_EMPLEADOS.includes(S.rol)) return;
  const e = S.empleados[ced]; const fecha = $('rt-f').value;
  if(!e || !fecha){ toast('Indica el último día laborado'); return; }
  const retiro = { fecha, motivo: $('rt-m').value, obs: $('rt-o').value.trim(), por: S.usuario, ts: Date.now() };
  const historial = [...Object.values(e.historial||{}), { tipo:'retiro', ...retiro }];
  try{
    const upd = { [`${P_EMP}/${ced}/activo`]: false, [`${P_EMP}/${ced}/retiro`]: retiro, [`${P_EMP}/${ced}/historial`]: historial };
    // Turnos programados después del retiro
    const prog = (await get(query(ref(db, P_PROG), orderByKey(), startAt(M.sumarDias(fecha, 1))))).val() || {};
    let nQ = 0;
    for(const [f, dia] of Object.entries(prog)) if(dia && dia[ced]){ upd[`${P_PROG}/${f}/${ced}`] = null; nQ++; }
    await update(ref(db), upd);
    const fq = Object.keys(upd).filter(k=>k.startsWith(P_PROG+'/')).map(k=>k.slice(P_PROG.length+1, P_PROG.length+11));
    if(fq.length) await sincronizarProcesos(fq, false).catch(err=>console.warn('procesos', err));
    const sinAcceso = await revocarPortero(ced).catch(err=>{ console.warn('portero', err); return false; });
    Object.assign(e, { activo:false, retiro, historial });
    cerrarModal(); toast(`✓ ${e.nombre} retirado${nQ?` · ${nQ} turnos futuros quitados`:''}${sinAcceso?' · acceso de portería quitado':''}`, 3500); renderEmpleados();
  }catch(err){ console.error(err); toast('✗ No se pudo registrar el retiro', 3500); }
}
async function reintegrar(ced){
  if(!EDITA_EMPLEADOS.includes(S.rol)) return;
  const e = S.empleados[ced]; if(!e) return;
  if(!confirm(`¿Reintegrar a ${e.nombre}? Vuelve a aparecer en portería y en la programación desde hoy.`)) return;
  const historial = [...Object.values(e.historial||{}), { tipo:'reintegro', fecha: hoy(), por: S.usuario, ts: Date.now() }];
  try{
    await update(ref(db, `${P_EMP}/${ced}`), { activo: true, retiro: null, fechaIngreso: hoy(), historial });
    Object.assign(e, { activo:true, fechaIngreso: hoy(), historial }); delete e.retiro;
    toast(`✓ ${e.nombre} reintegrado`); renderEmpleados();
  }catch(err){ console.error(err); toast('✗ No se pudo reintegrar', 3500); }
}
// Eliminar: solo para un empleado creado por error. Queda copia en la papelera.
function formEliminarEmpleado(ced){
  if(!EDITA_EMPLEADOS.includes(S.rol)) return;
  const e = S.empleados[ced]; if(!e) return;
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="card-title">🗑️ Eliminar empleado</div>
    <p style="margin-bottom:10px"><strong>${esc(e.nombre)}</strong> · CC ${esc(e.cedula)}</p>
    <p class="muted" style="margin-bottom:10px">Úsalo solo si se creó por error (cédula o persona equivocada). Para un despido o una renuncia usa «Retirar». Sus registros de portería no se borran; queda una copia del empleado en la papelera.</p>
    <div class="field"><label>Motivo (obligatorio)</label><input id="ee-m" placeholder="Ej.: cédula mal digitada, se creó de nuevo"></div>
    <div class="toolbar" style="margin-top:12px;justify-content:flex-end">
      <button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.eliminarEmpleado('${esc(ced)}')">Eliminar</button></div>
  </div></div>`;
}
async function eliminarEmpleado(ced){
  if(!EDITA_EMPLEADOS.includes(S.rol)) return;
  const e = S.empleados[ced]; const motivo = $('ee-m').value.trim();
  if(!e) return; if(!motivo){ toast('Escribe el motivo'); return; }
  try{
    await update(ref(db), {
      [`${P_PAPELERA}/empleado_${ced}_${Date.now()}`]: { ...e, _origen: P_EMP, _borradoPor: S.usuario, _borradoTS: Date.now(), _motivoBorrado: motivo },
      [`${P_EMP}/${ced}`]: null });
    delete S.empleados[ced]; cerrarModal(); toast('✓ Empleado eliminado (copia en la papelera)'); renderEmpleados();
  }catch(err){ console.error(err); toast('✗ No se pudo eliminar', 3500); }
}
function formEmpleado(ced){
  if(!EDITA_EMPLEADOS.includes(S.rol)){ toast('Solo Talento Humano modifica empleados'); return; }
  const e = ced ? S.empleados[ced] : {activo:true, controlHoras:true, tipo:'NÓMINA'};
  // Conserva un valor que no esté en la lista (p. ej. un área importada) para no borrarlo al guardar
  const sel = (id, ops, v, etq = o => o) => { if(v && !ops.includes(v)) ops = [...ops, v];
    return `<select id="${id}">${ops.map(o=>`<option value="${esc(o)}" ${o===v?'selected':''}>${esc(etq(o))}</option>`).join('')}</select>`; };
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="card-title">${ced?'Editar empleado':'Contratación: nuevo empleado'}</div>
    <div class="grid">
      <div class="field"><label>Cédula</label><input id="em-ced" inputmode="numeric" value="${esc(e.cedula)}" ${ced?'disabled':''}></div>
      <div class="field" style="grid-column:span 2"><label>Nombre completo</label><input id="em-nom" value="${esc(e.nombre)}" style="text-transform:uppercase"></div>
      <div class="field"><label>Cargo / actividad</label><input id="em-car" value="${esc(e.cargo)}" style="text-transform:uppercase"></div>
      <div class="field"><label>Área</label>${sel('em-area', ['',...AREAS], e.area||'')}</div>
      <div class="field"><label>Horario</label>${sel('em-hor', ['', ...Object.keys(M.HORARIOS_FIJOS)], e.horarioFijo||'', o => o ? M.HORARIOS_FIJOS[o]?.nombre || o : 'Según programación (turnos)')}</div>
      <div class="field"><label>Tipo</label>${sel('em-tipo', ['NÓMINA','TEMPORAL'], e.tipo||'NÓMINA')}</div>
      <div class="field"><label>Empresa (temporales)</label><input id="em-emp" value="${esc(e.empresa)}" placeholder="LOSERCOL" style="text-transform:uppercase"></div>
      <div class="field"><label>Sexo</label>${sel('em-sexo', ['','F','M'], e.sexo||'')}</div>
      <div class="field"><label>Fecha de nacimiento</label><input id="em-fn" type="date" value="${esc(e.fechaNacimiento)}"></div>
      <div class="field"><label>Fecha de ingreso</label><input id="em-fi" type="date" value="${esc(e.fechaIngreso || (ced ? '' : hoy()))}"></div>
      <div class="field"><label>Entrada anticipada: turno</label>${sel('em-aut-t', ['',...M.TURNOS_ORDEN], e.autorizacion?.turno||'')}</div>
      <div class="field"><label>Entrada anticipada: desde</label><input id="em-aut-h" type="time" value="${esc(e.autorizacion?.desde)}"></div>
    </div>
    <label class="chk"><input type="checkbox" id="em-ctrl" ${e.controlHoras!==false?'checked':''}> Controla horas en portería</label>
    <p class="muted" style="margin-top:8px">Sexo y edad son obligatorios en el registro de horas extra (art. 162 CST). La entrada anticipada se paga como extra sin aprobación diaria (p. ej. caldera 6-1 desde 05:00).</p>
    <div class="toolbar" style="margin-top:12px;justify-content:flex-end">
      <button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.guardarEmpleado(${ced?`'${esc(ced)}'`:''})">Guardar</button></div>
  </div></div>`;
}
const cerrarModal = () => { $('ch-modal').innerHTML=''; };
async function guardarEmpleado(cedEdit){
  if(!EDITA_EMPLEADOS.includes(S.rol)){ toast('Solo Talento Humano modifica empleados'); return; }
  const cedula = (cedEdit || $('em-ced').value).replace(/\D/g,'');
  const nombre = $('em-nom').value.trim().toUpperCase();
  if(!cedula || !nombre){ toast('Cédula y nombre son obligatorios'); return; }
  if(!cedEdit && S.empleados[cedula]){ toast(S.empleados[cedula].activo===false ? 'Esa cédula está en Retirados: usa «Reintegrar»' : 'Esa cédula ya existe', 4000); return; }
  const prev = S.empleados[cedula] || {};
  const autT = $('em-aut-t').value, autH = $('em-aut-h').value;
  const e = { ...prev, cedula, nombre, cargo: $('em-car').value.trim().toUpperCase(), area: $('em-area').value,
    tipo: $('em-tipo').value, empresa: $('em-emp').value.trim().toUpperCase(), sexo: $('em-sexo').value,
    fechaNacimiento: $('em-fn').value, fechaIngreso: $('em-fi').value || null, controlHoras: $('em-ctrl').checked,
    activo: prev.activo !== false,
    horarioFijo: $('em-hor').value || null,
    autorizacion: autH ? { turno: autT, desde: autH } : null,
    _editado: new Date().toISOString(), _editadoPor: S.usuario };
  if(!cedEdit) e.historial = [{ tipo:'ingreso', fecha: e.fechaIngreso || hoy(), por: S.usuario, ts: Date.now() }];
  try{ await set(ref(db, `${P_EMP}/${cedula}`), e); S.empleados[cedula]=e; cerrarModal(); toast('✓ Empleado guardado'); renderEmpleados(); }
  catch(err){ console.error(err); toast('✗ Error al guardar', 3500); }
}
async function importarEmpleados(input){
  const f = input.files[0]; if(!f) return;
  if(!EDITA_EMPLEADOS.includes(S.rol)){ toast('Solo Talento Humano modifica empleados'); input.value=''; return; }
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
        horarioFijo: /ADMIN/.test(String(r.HORARIO||'').toUpperCase()) ? 'ADMINISTRATIVO' : (String(r.HORARIO??'').trim()==='' ? (prev.horarioFijo||null) : null),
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

// ═══ PORTEROS (solo Talento Humano) ═══════════════════════
// Cada portero tiene una cuenta interna de Firebase (portero.<id>.<versión>@apu.alenpro.co) cuya contraseña
// sale de su PIN. Asignar un PIN nuevo crea la versión siguiente y retira el rol de la anterior.
// El portero se identifica por su cédula: el nombre puede cambiar y las personas se reemplazan.
const correoPortero = (id, v) => `portero.${id}.${v}@apu.alenpro.co`;
const claveDePin = pin => `APu-${pin}-alenpro`;
async function renderPorteros(){
  $('ch-content').innerHTML = '<div class="loading">Cargando porteros...</div>';
  let regs = {};
  try{ regs = (await get(ref(db, P_PORTEROS))).val() || {}; }catch(e){ console.error(e); toast('✗ No se pudo leer la lista de porteros', 3500); }
  const fecha = ts => ts ? new Date(ts - 5*3600*1000).toISOString().slice(0,16).replace('T',' ') : '';
  // Porteros = empleados activos con área o cargo de portería; más quien aún tenga acceso aunque ya no lo sea
  const activos = Object.values(S.empleados).filter(e=>e.activo!==false && FX.esPortero(e));
  const conAcceso = Object.entries(regs).filter(([ced,r])=>r && r.uid && !activos.some(e=>e.cedula===ced))
    .map(([ced,r])=>({ cedula: ced, nombre: S.empleados[ced]?.nombre || r.nombre, sobra: true }));
  const lista = [...activos, ...conAcceso].sort((a,b)=>(a.nombre||'').localeCompare(b.nombre||''));
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>PIN de los porteros</strong>
      Aquí aparecen los empleados activos con área o cargo de portería. Para un portero nuevo, regístralo en Empleados con «+ Contratación» y área PORTERÍA, y asígnale aquí su PIN.
      Cada portero entra a Portería con su nombre y este PIN de 4 dígitos; nadie puede leerlo. Si alguien lo olvida, asígnale uno nuevo.</div>
    ${lista.length ? `<div class="table-wrap" style="max-height:none"><table class="t"><thead><tr><th>Portero</th><th>Estado</th><th>Nuevo PIN</th><th>Confirmar</th><th></th></tr></thead><tbody>
    ${lista.map(e=>{ const id = e.cedula, r = regs[id]; const activo = r && r.uid;
      return `<tr><td><strong>${esc(e.nombre)}</strong><div class="muted">CC ${esc(id)}${e.sobra?' · ya no figura como portero activo':''}</div></td>
        <td>${activo ? `<span class="badge b-ok">PIN asignado</span><div class="muted">${esc(r.asignadoPor||'')} · ${esc(fecha(r.ts))}</div>` : '<span class="badge b-err">Sin PIN — no puede ingresar</span>'}</td>
        <td>${e.sobra?'':`<input id="pin1-${esc(id)}" type="password" inputmode="numeric" maxlength="4" style="width:90px;padding:6px;border:1px solid var(--gris2);border-radius:6px;letter-spacing:4px">`}</td>
        <td>${e.sobra?'':`<input id="pin2-${esc(id)}" type="password" inputmode="numeric" maxlength="4" style="width:90px;padding:6px;border:1px solid var(--gris2);border-radius:6px;letter-spacing:4px">`}</td>
        <td style="white-space:nowrap">${e.sobra?'':`<button class="btn btn-sm btn-primary" id="btn-pin-${esc(id)}" onclick="CH.asignarPin('${esc(id)}')">${activo?'Cambiar PIN':'Asignar PIN'}</button>`}
          ${activo?` <button class="btn btn-sm" onclick="CH.quitarAccesoPortero('${esc(id)}')">Quitar acceso</button>`:''}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="loading">No hay empleados activos con área o cargo de portería. Regístralos en Empleados.</div>'}
    <p class="muted" style="margin-top:8px">Entrégale el PIN a cada portero en persona. Al retirar a un portero en Empleados, su acceso se quita solo. Tras 5 intentos fallidos, Portería bloquea el ingreso por 5 minutos en ese equipo.</p>`;
}
async function asignarPin(ced){
  if(!ADMIN_PIN.includes(S.rol)){ toast('Solo Talento Humano asigna PIN'); return; }
  if(!firebaseConfig){ toast('Falta la configuración de Firebase'); return; }
  const emp = S.empleados[ced]; if(!emp){ toast('Ese empleado no está en la lista'); return; }
  const id = ced, nombre = emp.nombre;
  const a = $('pin1-'+id).value.trim(), b = $('pin2-'+id).value.trim();
  if(!/^\d{4}$/.test(a)){ toast('El PIN debe tener 4 dígitos'); return; }
  if(a!==b){ toast('Los dos PIN no coinciden'); return; }
  if(/^(\d)\1{3}$/.test(a) || ['1234','4321','0123','9876'].includes(a)){ toast('Ese PIN es muy fácil de adivinar; usa otro'); return; }
  const btn = $('btn-pin-'+id); if(btn) btn.disabled = true;
  let app2 = null;
  try{
    const prev = (await get(ref(db, `${P_PORTEROS}/${id}`))).val() || {};
    const v = (Number(prev.v) || 0) + 1;
    // Cuenta nueva en una app aparte, para no cerrar la sesión de quien está asignando
    app2 = initializeApp(firebaseConfig, 'alta-portero-' + Date.now());
    const auth2 = initializeAuth(app2, { persistence: inMemoryPersistence });
    const cred = await createUserWithEmailAndPassword(auth2, correoPortero(id, v), claveDePin(a));
    const uid = cred.user.uid;
    await signOut(auth2);
    const cambios = {
      [`porteros/${id}`]: { nombre, v, uid, asignadoPor: S.usuario, ts: Date.now() },
      [`porterosPublico/${id}`]: { v, nombre },
      [`roles/${uid}`]: { rol: 'portero', nombre },
    };
    if(prev.uid && prev.uid !== uid) cambios[`roles/${prev.uid}`] = null;   // el PIN anterior deja de servir
    await update(ref(db, 'porteria/ControlHoras'), cambios);
    toast(`✓ PIN de ${nombre} guardado`); renderPorteros();
  }catch(e){
    console.error(e);
    toast(e && e.code==='auth/operation-not-allowed' ? 'Firebase aún no tiene activado el ingreso con correo' : '✗ No se pudo guardar el PIN', 4000);
  }finally{
    if(app2) deleteApp(app2).catch(()=>{});
    if(btn) btn.disabled = false;
  }
}
/** Quita el acceso de un portero: deja de salir en el ingreso y su cuenta pierde el rol */
async function revocarPortero(ced){
  const r = (await get(ref(db, `${P_PORTEROS}/${ced}`))).val();
  if(!r || !r.uid) return false;
  await update(ref(db, 'porteria/ControlHoras'), {
    [`porterosPublico/${ced}`]: null, [`roles/${r.uid}`]: null,
    [`porteros/${ced}/uid`]: null, [`porteros/${ced}/retiradoPor`]: S.usuario, [`porteros/${ced}/retiradoTS`]: Date.now() });
  return true;
}
async function quitarAccesoPortero(ced){
  if(!ADMIN_PIN.includes(S.rol)) return;
  const nombre = S.empleados[ced]?.nombre || ced;
  if(!confirm(`¿Quitar el acceso a Portería de ${nombre}? Su PIN deja de servir.`)) return;
  try{ await revocarPortero(ced); toast('Acceso quitado'); renderPorteros(); }
  catch(e){ console.error(e); toast('✗ No se pudo quitar el acceso', 3500); }
}

// ═══ PROGRAMACIÓN ══════════════════════════════════════════
let progEdit = {};   // { fecha: { cedula: turno } } en pantalla
let progOrig = {};   // lo que había en Firebase al cargar (para guardar solo cambios)
// ─── Calendario del APu: resumen de procesos por día ───
// fechas = días a revisar; soloFaltantes = publicar solo los días que aún no tienen resumen
// (p. ej. programación importada antes de existir el calendario). Con soloFaltantes=false se
// rearma el día desde la programación guardada, conservando producto y observaciones del Excel.
async function sincronizarProcesos(fechas, soloFaltantes){
  fechas = [...new Set(fechas)].sort(); if(!fechas.length) return 0;
  const desde = fechas[0], hasta = fechas[fechas.length-1];
  const [pg, pc] = await Promise.all([
    get(query(ref(db, P_PROG), orderByKey(), startAt(desde), endAt(hasta))),
    get(query(ref(db, P_PROCESOS), orderByKey(), startAt(desde), endAt(hasta))) ]);
  const prog = pg.val() || {}, previos = pc.val() || {};
  const objetivo = {}; for(const f of fechas) if(prog[f] && !(soloFaltantes && previos[f])) objetivo[f] = prog[f];
  const nuevos = PX.procesosDesdeProgramacion(objetivo, S.empleados, previos);
  const upd = {};
  for(const f of fechas){
    if(soloFaltantes && previos[f]) continue;
    if(nuevos[f]) upd[f] = Object.fromEntries(Object.entries(nuevos[f]).map(([k,v])=>[k,{...v, publicadoPor:S.usuario, publicadoTS:Date.now()}]));
    else if(!soloFaltantes && previos[f]) upd[f] = null;   // el día quedó sin turnos
  }
  if(Object.keys(upd).length) await update(ref(db, P_PROCESOS), upd);
  return Object.keys(upd).length;
}

async function renderProgramacion(){
  $('ch-content').innerHTML = '<div class="loading">Cargando programación...</div>';
  const dias = rangoFechas(S.semana, M.sumarDias(S.semana, 6));
  let prog = {};
  try{ prog = (await get(query(ref(db, P_PROG), orderByKey(), startAt(dias[0]), endAt(dias[6])))).val() || {}; }
  catch(e){ console.error(e); toast('✗ Error al cargar la programación', 3500); }
  for(const k of Object.keys(progEdit)) delete progEdit[k];
  progOrig = {};
  dias.forEach(f=>{ progEdit[f] = {}; progOrig[f] = {}; for(const [c,p] of Object.entries(prog[f]||{})){ progEdit[f][c] = p.turno; progOrig[f][c] = p; } });
  dibujarProgramacion(dias);
  if(!S._procesosRevisados){
    S._procesosRevisados = true;
    sincronizarProcesos(rangoFechas(M.sumarDias(hoy(),-1), M.sumarDias(hoy(),45)), true)
      .then(n=>{ if(n) toast(`📅 ${n} días publicados en el calendario del APu`, 3500); })
      .catch(e=>console.warn('procesos', e));
  }
}
function dibujarProgramacion(dias){
  // El personal administrativo (horario fijo) no lleva programación como producción: no sale en la grilla
  const base = Object.values(S.empleados).filter(e=>e.activo!==false && e.controlHoras!==false && (!S.area || e.area===S.area));
  const nFijos = base.filter(e=>e.horarioFijo).length;
  const emps = base.filter(e=>!e.horarioFijo || S.verFijos)
    .sort((a,b)=>(a.area||'').localeCompare(b.area||'') || (a.nombre||'').localeCompare(b.nombre||''));
  const usados = new Set(); Object.values(progEdit).forEach(d=>Object.values(d).forEach(t=>{ if(t && t!=='DESC' && !M.TURNOS[t]) usados.add(t); }));
  const lista = ['', 'DESC', ...M.TURNOS_ORDEN, ...[...usados].sort()];
  const opciones = (v, fijo) => lista.map(t=>`<option value="${esc(t)}" ${t===v?'selected':''}>${t===''?(fijo?(fijo==='DESC'?'Fijo: desc.':'Fijo: '+fijo):'—'):t==='DESC'?'Desc.':esc(M.TURNOS[t]?t:M.nombreTurno(t))}</option>`).join('');
  const edita = puedeProgramar();
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Programación de turnos</strong>
      ${edita ? 'Producción sube la programación (producción y portería); Talento Humano también puede hacerlo si Producción no puede.' : 'Solo consulta: la programación la sube Producción, y Talento Humano como respaldo.'}
      Lo que se cargue aquí es contra lo que portería compara cada ingreso. Turnos de 12 h: programa el turno base; la novedad de 12 h la marca TH en la revisión. El personal administrativo no se programa: su horario es fijo y portería lo coteja solo.</div>
    ${nFijos ? `<p class="muted" style="margin:0 0 8px">${nFijos} ${nFijos===1?'persona':'personas'} con horario administrativo fijo no aparecen en la grilla.
      <label class="chk" style="display:inline-flex;margin-left:6px"><input type="checkbox" ${S.verFijos?'checked':''} onchange="CH.S.verFijos=this.checked;CH.dibujarProgramacion(${JSON.stringify(dias).replace(/"/g,'&quot;')})"> Mostrarlas para una excepción (p. ej. un día que trabajen distinto)</label></p>` : ''}
    <div class="toolbar">
      <div class="field"><label>Semana desde (lunes)</label><input type="date" id="pg-sem" value="${S.semana}" onchange="CH.cambiarSemana(this.value)"></div>
      <div class="field"><label>Área</label><select id="pg-area" onchange="CH.S.area=this.value;CH.dibujarProgramacion(${JSON.stringify(dias).replace(/"/g,'&quot;')})">
        <option value="">Todas</option>${AREAS.map(a=>`<option ${a===S.area?'selected':''}>${a}</option>`).join('')}</select></div>
      <button class="btn" onclick="CH.cambiarSemana('${M.sumarDias(S.semana,-7)}')">← Semana anterior</button>
      <button class="btn" onclick="CH.cambiarSemana('${M.sumarDias(S.semana,7)}')">Semana siguiente →</button>
      ${edita ? `<label class="btn btn-primary">⬆ Importar Excel (producción o portería)<input type="file" accept=".xlsx,.xls" style="display:none" onchange="CH.abrirImportador(this)"></label>
      <button class="btn" onclick="CH.copiarSemanaAnterior()">Copiar semana anterior</button>
      <button class="btn" onclick="CH.guardarProgramacion()">Guardar cambios</button>` : ''}
    </div>
    ${emps.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Empleado</th><th>Área</th>
      ${dias.map(f=>`<th>${diaSem(f)} ${fechaCorta(f)}${M.esDominicalOFestivo(f)?' ★':''}</th>`).join('')}</tr></thead><tbody>
      ${emps.map(e=>`<tr><td>${esc(e.nombre)}<div class="muted">${esc(e.cargo)}</div></td><td class="muted">${esc(e.area)}</td>
        ${dias.map(f=>{ const o = progOrig[f]?.[e.cedula]; const tit = o ? [o.area, o.cargo, o.nota, o.hoja?'Excel: '+o.hoja:''].filter(Boolean).join(' · ') : '';
          return `<td title="${esc(tit)}"><select data-f="${f}" data-c="${esc(e.cedula)}" ${edita?'':'disabled'} onchange="CH.progEdit[this.dataset.f][this.dataset.c]=this.value">${opciones(progEdit[f]?.[e.cedula]||'', M.turnoFijo(e, f))}</select>${o?.nota?'<div class="muted">'+esc(o.nota)+'</div>':''}</td>`; }).join('')}
      </tr>`).join('')}</tbody></table></div>
      <p class="muted" style="margin-top:6px">★ domingo o festivo</p>` : '<div class="loading">No hay empleados activos con control de horas en esta área.</div>'}`;
}
function cambiarSemana(f){ if(!f) return; S.semana = lunesDe(f); renderProgramacion(); }
async function copiarSemanaAnterior(){
  if(!puedeProgramar()){ toast('La programación la sube Producción o Talento Humano'); return; }
  const ant = M.sumarDias(S.semana,-7);
  const prog = (await get(query(ref(db, P_PROG), orderByKey(), startAt(ant), endAt(M.sumarDias(ant,6))))).val() || {};
  const dias = rangoFechas(S.semana, M.sumarDias(S.semana, 6));
  dias.forEach((f,i)=>{ const fa = M.sumarDias(ant,i); progEdit[f] = {}; for(const [c,p] of Object.entries(prog[fa]||{})) progEdit[f][c]=p.turno; });
  dibujarProgramacion(dias); toast('Semana anterior copiada — revisa y guarda');
}
async function guardarProgramacion(){
  if(!puedeProgramar()){ toast('La programación la sube Producción o Talento Humano'); return; }
  // Solo las casillas que cambiaron; conserva área, cargo y nota de lo importado
  const upd = {}; let n = 0;
  for(const [f, porCed] of Object.entries(progEdit)){
    for(const [c, t] of Object.entries(porCed)){
      const o = progOrig[f]?.[c];
      if((o?.turno||'') === (t||'')) continue;
      upd[`${f}/${c}`] = t ? { ...(o||{}), turno: t, area: o?.area || S.empleados[c]?.area || '', _por: S.usuario, _ts: Date.now() } : null;
      n++;
    }
  }
  if(!n){ toast('No hay cambios por guardar'); return; }
  try{
    await update(ref(db, P_PROG), upd);
    const fechas = Object.keys(upd).map(k=>k.slice(0,10));
    await sincronizarProcesos(fechas, false).catch(e=>{ console.error('procesos', e); toast('Se guardó, pero no se pudo actualizar el calendario', 4000); });
    toast(`✓ ${n} cambios guardados y publicados en el calendario`); renderProgramacion();
  }
  catch(e){ console.error(e); toast('✗ Error al guardar', 3500); }
}
function horarioLibre(v){
  const t = String(v||'').trim(); if(!t) return '';
  const h = PX.horasDeTexto(t);
  return h.turno && !h.resto ? h.turno : '';
}

// ─── Importar el Excel de programación de producción ──────
let IMP = null;   // { archivo, hojas:[{nombre, incluir, bloques}], alias }
async function abrirImportador(input){
  if(!puedeProgramar()){ toast('La programación la sube Producción o Talento Humano'); return; }
  const f = input.files[0]; input.value = ''; if(!f) return;
  $('ch-content').innerHTML = '<div class="loading">Leyendo el archivo...</div>';
  try{
    let alias = {};
    try{ alias = (await get(ref(db, P_ALIAS))).val() || {}; }catch(e){ console.warn('sin alias', e); }
    const wb = XLSX.read(await f.arrayBuffer(), {type:'array'});
    const anio = Number(hoy().slice(0,4)), desdeHoy = hoy();
    const hojas = wb.SheetNames.map(nombre=>{
      const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], {header:1, defval:'', raw:false});
      // Dos formatos: el de producción (bloques con "FECHA=") y el de portería (semanas con turnos por fila)
      const bloques = PX.esHojaPorteria(filas) ? PX.leerHojaPorteria(filas, S.empleados, alias, hoy()) : PX.leerHoja(filas, S.empleados, alias, anio);
      const fechas = bloques.flatMap(b=>b.fechas);
      return { nombre, bloques, incluir: fechas.some(x=>x >= desdeHoy) };
    }).filter(h=>h.bloques.length);
    if(!hojas.length){ toast('No reconocí el archivo: debe ser la programación de producción (bloques con "FECHA=") o la de portería (semanas con turnos 06 A 14, 14 A 22, 22 A 06)', 6000); renderProgramacion(); return; }
    IMP = { archivo: f.name, hojas, alias };
    renderImportador();
  }catch(e){ console.error(e); toast('✗ No se pudo leer el archivo', 3500); renderProgramacion(); }
}
const fechasATexto = fs => fs.map(f=>`${+f.slice(8,10)}/${+f.slice(5,7)}`).join(', ');
function textoAFechas(txt, ref){
  const anio = Number((ref||hoy()).slice(0,4));
  const out = [];
  for(const m of String(txt).matchAll(/(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?/g)){
    let y = m[3] ? Number(m[3].length===2 ? '20'+m[3] : m[3]) : anio;
    out.push(`${y}-${String(+m[2]).padStart(2,'0')}-${String(+m[1]).padStart(2,'0')}`);
  }
  return [...new Set(out)].sort();
}
function renderImportador(){
  const emps = Object.values(S.empleados).filter(e=>e.activo!==false).sort((a,b)=>(a.nombre||'').localeCompare(b.nombre||''));
  const incl = IMP.hojas.filter(h=>h.incluir);
  const todas = incl.flatMap(h=>h.bloques.flatMap(b=>b.asignaciones));
  const ok = todas.filter(a=>a.estado==='ok').length;
  const porResolver = todas.filter(a=>a.estado==='sin_match' || a.estado==='ambiguo').length;
  const sinFechas = incl.flatMap(h=>h.bloques).filter(b=>!b.fechas.length).length;
  const badge = a => a.estado==='ok' ? '<span class="badge b-ok">OK</span>'
    : a.estado==='ignorado' ? '<span class="badge b-warn">Se omite</span>'
    : `<span class="badge b-err">${a.estado==='ambiguo'?'Varios posibles':'No identificado'}</span>`;
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Importar programación — ${esc(IMP.archivo)}</strong>
      Revisa las fechas de cada bloque y los nombres que no se identificaron. Lo que elijas a mano queda aprendido para la próxima vez.</div>
    <div class="card" style="border-left:4px solid var(--amarillo)">
      <div style="font-size:13px;line-height:1.7">Hojas incluidas: <strong>${incl.length}</strong> de ${IMP.hojas.length} ·
        Asignaciones listas: <strong>${ok}</strong> · Por resolver: <strong>${porResolver}</strong>${sinFechas?` · <span style="color:var(--rojo)">${sinFechas} bloques sin fechas</span>`:''}</div>
      <div class="muted">Por defecto se incluyen las hojas con fechas de hoy en adelante. LOSERCOL y contratistas se omiten. Al guardar, los procesos de cada día también se publican en el calendario del APu.</div>
      <div class="toolbar" style="margin:10px 0 0">
        <button class="btn" onclick="CH.cancelarImportacion()">Cancelar</button>
        <button class="btn btn-primary" onclick="CH.guardarImportacion()">Guardar programación (${ok})</button>
      </div>
    </div>
    ${IMP.hojas.map((h,hi)=>!h.incluir ? '' : `
      <div class="card">
        <label class="chk" style="font-weight:700;font-size:14px"><input type="checkbox" ${h.incluir?'checked':''} onchange="CH.impHoja(${hi}, this.checked)"> Hoja "${esc(h.nombre)}"
          <span class="muted" style="font-weight:400">· ${esc(fechasATexto([...new Set(h.bloques.flatMap(b=>b.fechas))].sort()))}</span></label>
        ${h.incluir ? h.bloques.map((b,bi)=>`
          <div style="margin-top:12px">
            <div class="toolbar" style="margin-bottom:6px">
              <div style="font-weight:700;font-size:13px;min-width:160px">${esc(b.titulo||'Bloque')}<div class="muted" style="font-weight:400">${esc(b.textoFecha)}${b.heredaFechas?' (mismas fechas del bloque anterior)':''}</div></div>
              <div class="field" style="flex:1"><label>Días (día/mes, separados por coma)</label>
                <input value="${esc(fechasATexto(b.fechas))}" onchange="CH.impFechas(${hi},${bi},this.value)" style="${b.fechas.length?'':'border-color:var(--rojo)'}"></div>
            </div>
            <div class="table-wrap" style="max-height:none"><table class="t"><thead><tr><th>Cargo</th><th>En el Excel</th><th>Horario</th><th>Empleado</th><th></th></tr></thead><tbody>
            ${b.asignaciones.map((a,ai)=>`<tr>
              <td class="muted">${esc(a.cargo)}</td><td>${esc(a.texto)}${a.nota?` <span class="badge b-warn">${esc(a.nota)}</span>`:''}</td>
              <td><input value="${esc(a.turno)}" style="width:150px;padding:4px;font-size:12px;border:1px solid var(--gris2);border-radius:6px" onchange="CH.impTurno(${hi},${bi},${ai},this.value)"></td>
              <td>${a.estado==='ignorado' ? '<span class="muted">—</span>' : `<select style="max-width:none;min-width:260px" onchange="CH.impSel(${hi},${bi},${ai},this.value)">
                <option value="">— Sin asignar —</option>
                ${(a.candidatos||[]).length && a.estado!=='ok' ? `<optgroup label="Posibles">${a.candidatos.map(c=>`<option value="${esc(c.cedula)}">${esc(c.nombre)}</option>`).join('')}</optgroup>` : ''}
                ${emps.map(e=>`<option value="${esc(e.cedula)}" ${String(e.cedula)===String(a.cedula||'')?'selected':''}>${esc(e.nombre)}</option>`).join('')}
              </select>`}</td>
              <td>${badge(a)}</td></tr>`).join('')}
            </tbody></table></div>
          </div>`).join('') : ''}
      </div>`).join('')}
    ${IMP.hojas.some(h=>!h.incluir) ? `<div class="card"><div class="card-title">Otras hojas del archivo (no incluidas)</div><div class="imp-otras">
      ${IMP.hojas.map((h,hi)=>h.incluir ? '' : `<label class="chk"><input type="checkbox" onchange="CH.impHoja(${hi}, this.checked)"> ${esc(h.nombre)} <span class="muted">${esc(fechasATexto([...new Set(h.bloques.flatMap(b=>b.fechas))].sort()).split(', ').slice(0,1).concat('…').join(' '))}</span></label>`).join('')}
    </div></div>` : ''}`;
}
function impHoja(hi, v){ IMP.hojas[hi].incluir = v; renderImportador(); }
function impFechas(hi, bi, txt){
  const b = IMP.hojas[hi].bloques[bi];
  const f = textoAFechas(txt, b.fechas[0]);
  if(!f.length && String(txt).trim()){ toast('Escribe los días como 14/12, 15/12'); }
  b.fechas = f; renderImportador();
}
function impTurno(hi, bi, ai, v){
  const t = horarioLibre(v) || (M.TURNOS[String(v).trim()] ? String(v).trim() : '');
  if(!t){ toast('Horario no válido: usa 6-1 o 07:00-14:00'); renderImportador(); return; }
  IMP.hojas[hi].bloques[bi].asignaciones[ai].turno = t; renderImportador();
}
function impSel(hi, bi, ai, ced){
  const a = IMP.hojas[hi].bloques[bi].asignaciones[ai];
  a.cedula = ced || null; a.estado = ced ? 'ok' : 'sin_match'; a.manual = !!ced;
  // El mismo nombre en otros bloques del archivo queda resuelto igual
  if(ced) IMP.hojas.forEach(h=>h.bloques.forEach(b=>b.asignaciones.forEach(x=>{
    if(x!==a && x.clave===a.clave && x.estado!=='ok' && x.estado!=='ignorado'){ x.cedula = ced; x.estado='ok'; x.manual = true; }
  })));
  renderImportador();
}
function cancelarImportacion(){ IMP = null; renderProgramacion(); }
async function guardarImportacion(){
  if(!puedeProgramar()){ toast('La programación la sube Producción o Talento Humano'); return; }
  const hojas = IMP.hojas.filter(h=>h.incluir);
  if(hojas.some(h=>h.bloques.some(b=>!b.fechas.length && b.asignaciones.some(a=>a.estado==='ok')))){ toast('Hay bloques sin fechas: escríbelas o desmarca la hoja', 4000); return; }
  const { escrituras, conflictos } = PX.armarProgramacion(hojas, { _por: S.usuario, _ts: Date.now() });
  // Si el Excel de producción nombra a alguien con horario administrativo fijo, no se le programa
  let nFijos = 0;
  for(const k of Object.keys(escrituras)) if(S.empleados[k.split('/')[1]]?.horarioFijo){ delete escrituras[k]; nFijos++; }
  const n = Object.keys(escrituras).length;
  if(!n){ toast('No hay asignaciones para guardar'); return; }
  const pend = hojas.flatMap(h=>h.bloques.flatMap(b=>b.asignaciones)).filter(a=>a.estado==='sin_match'||a.estado==='ambiguo');
  let msg = `Se guardarán ${n} turnos (persona por día).`;
  if(pend.length) msg += `\n${pend.length} nombres quedan sin asignar y no se programan.`;
  if(nFijos) msg += `\n${nFijos} casillas de personal administrativo se omiten (tienen horario fijo).`;
  if(conflictos.length) msg += `\n${conflictos.length} personas aparecen dos veces el mismo día con horario distinto; se deja el primero.`;
  if(!confirm(msg + '\n¿Continuar?')) return;
  const alias = {};
  hojas.forEach(h=>h.bloques.forEach(b=>b.asignaciones.forEach(a=>{ if(a.manual && a.cedula && a.clave) alias[a.clave] = a.cedula; })));
  try{
    await update(ref(db, P_PROG), escrituras);
    // Procesos del día para el calendario del APu: cada fecha importada se reemplaza completa
    const procesos = PX.armarProcesos(hojas);
    for(const dia of Object.values(procesos)) for(const b of Object.values(dia)) Object.assign(b, { archivo: IMP.archivo, publicadoPor: S.usuario, publicadoTS: Date.now() });
    await update(ref(db, P_PROCESOS), procesos).catch(e=>{ console.error('procesos', e); toast('La programación se guardó, pero no se pudo publicar en el calendario', 4000); });
    if(Object.keys(alias).length) await update(ref(db, P_ALIAS), alias).catch(e=>console.warn('alias', e));
    const primera = Object.keys(escrituras).map(k=>k.slice(0,10)).sort()[0];
    IMP = null; S.semana = lunesDe(primera);
    toast(`✓ ${n} turnos guardados`); renderProgramacion();
  }catch(e){ console.error(e); toast('✗ Error al guardar la programación', 3500); }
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
  const todas = S.liq.filas;
  const marc = todas.filter(f=>f.tipo==='marcacion');
  const sumar = (fs, cods) => fs.reduce((t,f)=>t + cods.reduce((u,c)=>u+(f.horas[c]||0),0), 0);
  const tot = {
    registros: marc.length,
    enPlanta: marc.filter(f=>f.r.alertas.includes('SIN_SALIDA')).length,
    ord: sumar(marc, ['001','002','010','015']),
    ext: sumar(marc, ['006','007','008','009']),
    pend: marc.filter(f=>(f.r.pendienteAntesMin||0)+(f.r.pendienteDespuesMin||0)>0).length,
    aus: todas.filter(f=>f.tipo==='ausencia').length,
    alertas: todas.filter(f=>f.r.alertas.length).length,
  };
  const kpi = (v, l) => `<div style="background:var(--gris);border-radius:8px;padding:8px 12px;min-width:110px"><div style="font-size:20px;font-weight:700">${v}</div><div class="muted">${l}</div></div>`;
  // Agrupar por día, del más reciente al más antiguo
  const dias = [...new Set(filas.map(f=>f.m.fecha))].sort().reverse();
  const cuerpo = dias.map(d=>{
    const fd = filas.filter(f=>f.m.fecha===d);
    return `<tr><td colspan="12" style="background:var(--negro);color:var(--amarillo);font-weight:700">${diaSem(d)} ${fechaCorta(d)}${M.esDominicalOFestivo(d)?' ★ dominical/festivo':''}
      <span style="color:#aaa;font-weight:400"> · ${fd.filter(f=>f.tipo==='marcacion').length} registros</span></td></tr>` + fd.map(filaRevision).join('');
  }).join('');
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>Registros de entrada y salida</strong>
      Del ${fechaCorta(S.desde)} al ${fechaCorta(S.hasta)}. Aquí TH revisa lo que registró portería, aprueba extras, corrige o borra, y después pasa a Liquidación SIESA.</div>
    <div class="toolbar">${barraPeriodo('revision')}
      <button class="btn" onclick="CH.actualizar()">↻ Actualizar</button>
      <div class="field"><label>Buscar</label><input id="rv-b" value="${esc(S.buscar)}" placeholder="Nombre o cédula" onchange="CH.S.buscar=this.value;CH.renderRevision()"></div>
      <label class="chk"><input type="checkbox" ${S.soloAlertas?'checked':''} onchange="CH.S.soloAlertas=this.checked;CH.renderRevision()"> Solo con alertas</label>
      <button class="btn" onclick="CH.formMarcacionManual()">+ Marcación manual</button>
      <button class="btn" onclick="CH.descargarRevision()">Excel de registros</button>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
      ${kpi(tot.registros,'registros')}${kpi(tot.enPlanta,'en planta (sin salida)')}${kpi(num(tot.ord)||0,'horas ordinarias')}${kpi(num(tot.ext)||0,'horas extra aprobadas')}${kpi(tot.pend,'con extra por aprobar')}${kpi(tot.aus,'ausencias')}
    </div>
    ${filas.length ? `<div class="table-wrap"><table class="t"><thead><tr>
      <th>Fecha</th><th>Empleado</th><th>Prog.</th><th>Turno</th><th>Entrada</th><th>Salida</th><th>Trabajado</th>
      <th>Ord.</th><th>Extra</th><th>Por aprobar</th><th>Alertas</th><th>Acciones</th></tr></thead><tbody>
      ${cuerpo}</tbody></table></div>`
      : `<div class="loading">${S.soloAlertas?'No hay registros con alertas en el período.':'No hay registros en el período.'}</div>`}`;
}
async function actualizar(){ await cargarPeriodo(); irA(S.tab); }
const durTxt = min => min==null ? '' : `${Math.floor(min/60)}:${String(min%60).padStart(2,'0')}`;
function filaRevision(f){
  const m = f.m, ef = f.efectiva || m, r = f.r, h = f.horas;
  const ord = (h['001']||0)+(h['002']||0)+(h['010']||0)+(h['015']||0);
  const ext = (h['006']||0)+(h['007']||0)+(h['008']||0)+(h['009']||0);
  const pend = (r.pendienteAntesMin||0)+(r.pendienteDespuesMin||0);
  const corr = m.correccion ? ' <span class="badge b-warn" title="'+esc(m.correccion.motivo||'')+'">corregida</span>' : '';
  if(f.tipo==='ausencia') return `<tr><td>${diaSem(m.fecha)} ${fechaCorta(m.fecha)}</td><td>${esc(f.emp.nombre||m.cedula)}<div class="muted">${esc(m.cedula)}</div></td>
    <td>${esc(f.prog)}</td><td colspan="8">${r.alertas.map(alertaBadge).join('')}</td><td></td></tr>`;
  // Con pausa (almuerzo del administrativo) el motor ya la descuenta
  const trab = ef.entradaTS && ef.salidaTS ? (M.TURNOS[ef.turno]?.pausa ? f.r.trabajadoMin : Math.round((ef.salidaTS-ef.entradaTS)/60000)) : null;
  return `<tr>
    <td>${diaSem(m.fecha)} ${fechaCorta(m.fecha)}${M.esDominicalOFestivo(m.fecha)?' ★':''}</td>
    <td>${esc(f.emp.nombre||m.nombre)}<div class="muted">${esc(m.cedula)}</div></td>
    <td>${esc(f.prog||'—')}</td>
    <td>${esc(m.turno)}${m.novedad?`<div><span class="badge b-warn">${esc(m.novedad)}</span></div>`:''}${r.cambioTurno?`<div><span class="badge b-ok" title="${esc(r.cambioTurno.obs||'')}">Cambio de turno</span></div><div class="muted" style="font-size:11px;max-width:180px">${esc(r.cambioTurno.motivo)} · autorizó ${esc(r.cambioTurno.autorizo)}${r.cambioTurno.obs?' · '+esc(r.cambioTurno.obs):''}</div>`:''}</td>
    <td>${hhmm(ef.entradaTS)}${corr}</td>
    <td>${hhmm(ef.salidaTS)}${ef.salidaTS && M.partesLocales(ef.salidaTS).fecha!==m.fecha?' <span class="muted">+1</span>':''}</td>
    <td class="n">${trab!=null?durTxt(trab):'<span class="badge b-warn">en planta</span>'}</td>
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
      <button class="btn btn-sm" onclick="CH.formCorreccion('${m.key}')">Corregir</button>
      <button class="btn btn-sm" title="Borrar registro" onclick="CH.formBorrar('${m.key}')">🗑️</button></td>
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
      <div class="field"><label>Turno</label><select id="co-t">${[...new Set([...M.TURNOS_ORDEN, m.turno])].map(t=>`<option value="${esc(t)}" ${t===m.turno?'selected':''}>${esc(t)}</option>`).join('')}</select></div>
      <div class="field"><label>u otro horario</label><input id="co-th" placeholder="07:00-14:00"></div>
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
  const th = horarioLibre($('co-th').value); if($('co-th').value.trim() && !th){ toast('Horario no válido: usa HH:MM-HH:MM'); return; }
  guardarEnMarcacion(key, { turno: th || $('co-t').value, correccion: { entradaTS: e, salidaTS: s, motivo, por: S.usuario, ts: Date.now() } }, '✓ Corrección guardada');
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
      <div class="field"><label>u otro horario</label><input id="mm-th" placeholder="07:00-14:00"></div>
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
  const reg = { fecha: $('mm-f').value, estado:'cerrado', cedula: ced, nombre: emp.nombre, cargo: emp.cargo||'', turno: horarioLibre($('mm-th').value) || $('mm-t').value,
    horaEntrada: M.partesLocales(e).hhmm, horaSalida: M.partesLocales(s).hhmm, entradaTS: e, salidaTS: s,
    origen: 'MANUAL_TH', motivoManual: motivo, portero1: '', portero2: '', _creado: new Date().toISOString(), _portero: S.usuario };
  try{ const r = push(ref(db, P_MARC)); await set(r, reg); S.marcaciones.push({ key: r.key, ...reg }); recalcular(); cerrarModal(); toast('✓ Marcación agregada'); renderRevision(); }
  catch(err){ console.error(err); toast('✗ No se pudo guardar', 3500); }
}

// ─── Borrado (no edición) con motivo; queda copia en la papelera ─
function formBorrar(key){
  const m = S.marcaciones.find(x=>x.key===key); if(!m) return;
  const ef = { ...m, ...(m.correccion||{}) };
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="card-title">🗑️ Borrar registro</div>
    <p style="font-size:14px;line-height:1.6;margin-bottom:10px"><strong>${esc(m.nombre)}</strong> · CC ${esc(m.cedula)}<br>
      ${esc(m.fecha)} · Turno ${esc(m.turno)} · Entrada ${hhmm(ef.entradaTS)} · Salida ${hhmm(ef.salidaTS)}</p>
    <div class="field"><label>Motivo (obligatorio)</label><input id="br-m" placeholder="Ej.: registro duplicado"></div>
    <p class="muted" style="margin-bottom:10px">El registro deja de contar para horas y nómina. Queda una copia con tu nombre y el motivo.</p>
    <div class="toolbar" style="justify-content:flex-end"><button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.borrar('${key}')">Borrar</button></div>
  </div></div>`;
  $('br-m').focus();
}
async function borrar(key){
  const motivo = $('br-m').value.trim(); if(!motivo){ toast('Escribe el motivo'); return; }
  try{
    const actual = (await get(ref(db, `${P_MARC}/${key}`))).val();
    if(actual){
      await set(ref(db, `${P_PAPELERA}/${key}`), { ...actual, _origen: P_MARC, _borradoPor: S.usuario, _borradoTS: Date.now(), _motivoBorrado: motivo });
      await set(ref(db, `${P_MARC}/${key}`), null);
    }
    S.marcaciones = S.marcaciones.filter(x=>x.key!==key);
    recalcular(); cerrarModal(); toast('✓ Registro borrado'); renderRevision();
  }catch(e){ console.error(e); toast('✗ No se pudo borrar', 3500); }
}
function descargarRevision(){
  const filas = S.liq.filas;
  const aoa = [
    ['REGISTROS DE ENTRADA Y SALIDA — ALIMENTO ENERGÉTICO PROTEICO S.A.S.'],
    [`Período ${S.desde} a ${S.hasta} · generado por ${S.usuario}`],
    ['Fecha','Cédula','Nombre','Cargo','Turno programado','Turno registrado','Novedad','Entrada','Salida','Horas trabajadas',
     ...M.CONCEPTOS.map(c=>c.cod+' '+c.nombre),'Extra por aprobar (min)','Alertas','Corrección','Revisó'],
    ...filas.map(f=>{ const m=f.m, ef=f.efectiva||m, r=f.r;
      const trab = ef.entradaTS && ef.salidaTS ? Math.round((ef.salidaTS-ef.entradaTS)/60000) : null;
      return [m.fecha, m.cedula, f.emp.nombre||m.nombre||'', f.emp.cargo||m.cargo||'', f.prog||'', f.tipo==='ausencia'?'':m.turno, m.novedad||'',
        f.tipo==='ausencia'?'':hhmm(ef.entradaTS), f.tipo==='ausencia'?'':hhmm(ef.salidaTS), trab!=null?Math.round(trab/60*100)/100:'',
        ...M.CONCEPTOS.map(c=>f.horas[c.cod]||0), (r.pendienteAntesMin||0)+(r.pendienteDespuesMin||0),
        [...r.alertas.map(a=>M.TEXTO_ALERTA[a]||a), ...(r.cambioTurno?[`Cambio de turno: ${r.cambioTurno.motivo} (autorizó ${r.cambioTurno.autorizo})`]:[])].join(', '), m.correccion?.motivo||'', m._revisadoPor||''];
    })
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa); estiloEncabezado(ws, [2], aoa[2].length);
  ws['!cols'] = aoa[2].map((h,i)=>({wch: i===2?34:i>=10&&i<19?10:14}));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Registros');
  XLSX.writeFile(wb, `Registros_personal_${S.desde}_a_${S.hasta}.xlsx`);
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

// ═══ FOR-TH-018 / FOR-TH-019 · IMPRESIÓN Y FIRMAS ═════════
async function cargarFirmas(){
  try{ S.firmas = (await get(query(ref(db, P_FIRMAS), orderByKey(), startAt(S.desde), endAt(S.hasta)))).val() || {}; }
  catch(e){ console.error(e); S.firmas = {}; toast('✗ No se pudieron leer las firmas', 3500); }
}
async function renderFormato(){
  if(!S.liq) await cargarPeriodo();
  await cargarFirmas();
  const filas = FX.filasFormato(S.liq, S.empleados);
  const { dias, porteros } = FX.paginas(filas);
  const puede = FIRMAN.includes(S.rol);
  const nFirmT = filas.filter(r=>S.firmas[r.fecha]?.[r.cedula]?.trabajador).length;
  const nFirmD = filas.filter(r=>S.firmas[r.fecha]?.[r.cedula]?.director).length;
  const celdaFirma = (r, tipo) => {
    const fi = S.firmas[r.fecha]?.[r.cedula]?.[tipo];
    if(fi){ const est = FX.estadoFirma(fi, r);
      return `<img src="${fi.img}" alt="firma" style="max-width:110px;max-height:34px;display:block">
        <div class="muted" style="font-size:10px">${esc(fechaCorta(M.partesLocales(fi.ts).fecha))} ${esc(hhmm(fi.ts))}${tipo==='director'&&fi.nombre?' · '+esc(fi.nombre):''}</div>
        ${est==='cambio'?'<span class="badge b-warn">Datos cambiaron después de firmar</span>':''}
        ${puede?`<button class="btn btn-sm" style="margin-top:3px" onclick="CH.anularFirma('${r.fecha}','${esc(r.cedula)}','${tipo}')">Anular</button>`:''}`; }
    return puede ? `<button class="btn btn-sm ${tipo==='trabajador'?'btn-primary':''}" onclick="CH.formFirma('${r.fecha}','${esc(r.cedula)}','${tipo}')">✍️ Firmar</button>` : '<span class="muted">Sin firma</span>';
  };
  const fila = (r, primera) => `<tr>${primera}<td>${esc(r.jornada)}</td><td>${esc(r.ini)}</td><td>${esc(r.fin)}</td>
    <td class="n">${num(r.hed)}</td><td class="n">${num(r.hen)}</td><td class="n"><strong>${num(r.total)}</strong></td><td>${esc(r.recargo)}</td>
    <td>${r.autorizadas==='SI'?'<span class="badge b-ok">SI</span>':r.autorizadas==='NO'?'<span class="badge b-err">NO</span>':'<span class="badge b-warn">PARCIAL</span>'}</td>
    <td style="min-width:160px;font-size:11px">${esc(r.obs)}</td><td>${celdaFirma(r,'trabajador')}</td><td>${celdaFirma(r,'director')}</td></tr>`;
  const enc = '<th>Jornada</th><th>Inicio extra</th><th>Fin extra</th><th style="text-align:right">Diurnas</th><th style="text-align:right">Nocturnas</th><th style="text-align:right">Total</th><th>Recargo</th><th>Autorizadas</th><th>Observaciones</th><th>Firma trabajador</th><th>Firma director</th>';
  $('ch-content').innerHTML = `
    <div class="card card-dark"><strong>FOR-TH-018 · Control de horas extras</strong>
      Una hoja por día para el personal operativo (FOR-TH-018) y una por portero (FOR-TH-019), con las extras del período.
      Se imprimen para firmar en papel, o se firman aquí en pantalla y la firma sale en la impresión y en el Excel.</div>
    <div class="toolbar">${barraPeriodo('formato')}
      <button class="btn btn-primary" onclick="CH.imprimirFormato()">🖨️ Imprimir / PDF</button>
      <button class="btn" onclick="CH.excelFormato()">⬇ Excel FOR-TH-018</button></div>
    ${filas.length ? `<div class="muted" style="margin-bottom:8px">${filas.length} registros con extras · firmas del trabajador ${nFirmT}/${filas.length} · del director ${nFirmD}/${filas.length}${filas.some(r=>r.autorizadas!=='SI')?' · hay extras sin aprobar: apruébalas en Revisión antes de firmar':''}</div>` : ''}
    ${!filas.length ? '<div class="loading">No hay horas extra en el período.</div>' : ''}
    ${dias.map(d=>`<div class="card" style="padding:0;overflow:hidden"><div class="card-title" style="padding:10px 12px 0">FOR-TH-018 · ${esc(FX.fechaLarga(d.fecha))}</div>
      <div class="table-wrap" style="border:0;border-radius:0"><table class="t"><thead><tr><th>Trabajador</th><th>Cargo</th>${enc}</tr></thead><tbody>
      ${d.filas.map(r=>fila(r, `<td>${esc(r.nombre)}</td><td>${esc(r.cargo)}</td>`)).join('')}</tbody></table></div></div>`).join('')}
    ${porteros.map(p=>`<div class="card" style="padding:0;overflow:hidden"><div class="card-title" style="padding:10px 12px 0">FOR-TH-019 · ${esc(p.nombre)} <span class="muted">${esc(p.cargo)}</span></div>
      <div class="table-wrap" style="border:0;border-radius:0"><table class="t"><thead><tr><th>Fecha</th>${enc}</tr></thead><tbody>
      ${p.filas.map(r=>fila(r, `<td>${esc(fechaCorta(r.fecha))}</td>`)).join('')}</tbody></table></div></div>`).join('')}`;
}
function filaFormato(fecha, ced){ return FX.filasFormato(S.liq, S.empleados).find(r=>r.fecha===fecha && r.cedula===ced); }
function formFirma(fecha, ced, tipo){
  if(!FIRMAN.includes(S.rol)){ toast('No tienes permiso para recoger firmas'); return; }
  const r = filaFormato(fecha, ced); if(!r) return;
  const trab = tipo==='trabajador';
  $('ch-modal').innerHTML = `<div class="modal-bg"><div class="modal" style="max-width:620px">
    <div class="card-title">✍️ Firma ${trab?'del trabajador':'del director'}</div>
    <div style="font-size:13px;line-height:1.5;margin-bottom:8px">
      <strong>${esc(r.nombre)}</strong> · ${esc(FX.fechaLarga(fecha))}<br>
      Extra de ${esc(r.ini)} a ${esc(r.fin)} · diurnas ${num(r.hed)||'0'} h · nocturnas ${num(r.hen)||'0'} h · total <strong>${num(r.total)} h</strong> · autorizadas: ${r.autorizadas}</div>
    ${trab ? `<p class="muted" style="margin-bottom:8px">Pásale el equipo a ${esc(r.nombre.split(' ').slice(-2).join(' ')||r.nombre)}. Al firmar, el trabajador confirma que las horas extra registradas son correctas.</p>`
           : `<div class="field"><label>Nombre de quien firma como director</label><input id="fi-nom" value="${esc(S.usuario)}"></div>
              ${r.autorizadas!=='SI'?'<p class="muted" style="color:#856404">Ojo: hay extras sin aprobar en este registro. La firma no las aprueba; apruébalas en Revisión.</p>':''}`}
    <canvas id="fi-pad" style="width:100%;height:190px;border:2px dashed #999;border-radius:8px;touch-action:none;background:#fff;display:block"></canvas>
    <div class="muted" style="margin-top:4px">Firme con el dedo, el lápiz o el mouse dentro del recuadro.</div>
    <div class="toolbar" style="margin-top:12px;justify-content:space-between">
      <button class="btn" onclick="CH.limpiarFirma()">Borrar</button>
      <div style="display:flex;gap:8px"><button class="btn" onclick="CH.cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="CH.guardarFirma('${fecha}','${esc(ced)}','${tipo}')">Guardar firma</button></div></div>
  </div></div>`;
  iniciarPad($('fi-pad'));
}
let pad = null;
function iniciarPad(cv){
  const dpr = window.devicePixelRatio || 1, rc = cv.getBoundingClientRect();
  cv.width = Math.round(rc.width * dpr); cv.height = Math.round(rc.height * dpr);
  const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0a1f5c';
  pad = { cv, ctx, trazos: 0, ultimo: null };
  const pos = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); pad.ultimo = pos(e); pad.trazos++; ctx.beginPath(); ctx.arc(pad.ultimo[0], pad.ultimo[1], 1.1, 0, Math.PI*2); ctx.fillStyle = ctx.strokeStyle; ctx.fill(); e.preventDefault(); };
  cv.onpointermove = e => { if(!pad.ultimo) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(...pad.ultimo); ctx.lineTo(...p); ctx.stroke(); pad.ultimo = p; pad.largo = (pad.largo||0) + 1; e.preventDefault(); };
  cv.onpointerup = cv.onpointercancel = () => { pad.ultimo = null; };
}
function limpiarFirma(){ if(!pad) return; pad.ctx.clearRect(0, 0, pad.cv.width, pad.cv.height); pad.trazos = 0; pad.largo = 0; }
/** Recorta la firma al área dibujada y la reduce (PNG liviano para la base de datos) */
function firmaPNG(){
  const { cv } = pad, c = cv.getContext('2d'), { width:w, height:h } = cv, d = c.getImageData(0,0,w,h).data;
  let x0=w, y0=h, x1=-1, y1=-1;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) if(d[(y*w+x)*4+3] > 20){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
  if(x1 < 0) return null;
  const m = 6; x0=Math.max(0,x0-m); y0=Math.max(0,y0-m); x1=Math.min(w-1,x1+m); y1=Math.min(h-1,y1+m);
  const esc2 = Math.min(1, 360/(x1-x0+1), 110/(y1-y0+1));
  const out = document.createElement('canvas'); out.width = Math.max(1, Math.round((x1-x0+1)*esc2)); out.height = Math.max(1, Math.round((y1-y0+1)*esc2));
  out.getContext('2d').drawImage(cv, x0, y0, x1-x0+1, y1-y0+1, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}
async function guardarFirma(fecha, ced, tipo){
  if(!FIRMAN.includes(S.rol) || !pad) return;
  if(!pad.trazos || (pad.largo||0) < 8){ toast('Falta la firma'); return; }
  const r = filaFormato(fecha, ced); if(!r) return;
  const img = firmaPNG(); if(!img){ toast('Falta la firma'); return; }
  const nombre = tipo==='director' ? ($('fi-nom').value.trim() || S.usuario) : r.nombre;
  const fi = { img, ts: Date.now(), rol: tipo, nombre, cedula: tipo==='trabajador' ? ced : null, recogidaPor: S.usuario, huella: r.huella,
    equipo: (navigator.userAgent||'').slice(0,140) };
  try{
    await set(ref(db, `${P_FIRMAS}/${fecha}/${ced}/${tipo}`), fi);
    ((S.firmas[fecha] ||= {})[ced] ||= {})[tipo] = fi;
    cerrarModal(); toast('✓ Firma guardada'); renderFormato();
  }catch(e){ console.error(e); toast('✗ No se pudo guardar la firma', 3500); }
}
async function anularFirma(fecha, ced, tipo){
  if(!FIRMAN.includes(S.rol)) return;
  const fi = S.firmas[fecha]?.[ced]?.[tipo]; if(!fi) return;
  const motivo = prompt('Motivo para anular la firma (queda copia en la papelera):'); if(!motivo || !motivo.trim()) return;
  try{
    await update(ref(db), { [`${P_PAPELERA}/firma_${fecha}_${ced}_${tipo}_${Date.now()}`]: { ...fi, _origen: `${P_FIRMAS}/${fecha}/${ced}/${tipo}`, _borradoPor: S.usuario, _borradoTS: Date.now(), _motivoBorrado: motivo.trim() },
      [`${P_FIRMAS}/${fecha}/${ced}/${tipo}`]: null });
    delete S.firmas[fecha][ced][tipo]; toast('Firma anulada'); renderFormato();
  }catch(e){ console.error(e); toast('✗ No se pudo anular', 3500); }
}
const urlLogo = () => new URL('./logo-alenpro.png', import.meta.url).href;
async function logoDataURL(){
  const b = await (await fetch(urlLogo())).blob();
  return await new Promise(res=>{ const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });
}
async function imprimirFormato(){
  const w = window.open('', '_blank');
  if(!w){ toast('Permite las ventanas emergentes para imprimir', 4000); return; }
  w.document.write('<p style="font-family:Arial;padding:20px">Preparando el formato…</p>');
  const { dias, porteros } = FX.paginas(FX.filasFormato(S.liq, S.empleados));
  const html = FX.htmlImpresion({ dias, porteros, firmas: S.firmas, logo: await logoDataURL(), generadoPor: S.usuario, desde: S.desde, hasta: S.hasta });
  w.document.open(); w.document.write(html); w.document.close();
}
function cargarExcelJS(){
  if(window.ExcelJS) return Promise.resolve(window.ExcelJS);
  return new Promise((ok, mal)=>{ const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    s.onload = () => ok(window.ExcelJS); s.onerror = mal; document.head.appendChild(s); });
}
async function excelFormato(){
  try{
    toast('Generando Excel…');
    const ExcelJS = await cargarExcelJS();
    const { dias, porteros } = FX.paginas(FX.filasFormato(S.liq, S.empleados));
    const logo = await logoDataURL();
    const buf = await FX.excelFormato(ExcelJS, { dias, porteros, firmas: S.firmas, logoBase64: logo });
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `FOR-TH-018_horas_extras_${S.desde}_a_${S.hasta}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
  }catch(e){ console.error(e); toast('✗ No se pudo generar el Excel', 3500); }
}

window.CH = { irA, asignarPin, quitarAccesoPortero, formEmpleado, renderEmpleados, formRetiro, retirar, reintegrar, formEliminarEmpleado, eliminarEmpleado, cerrarModal, guardarEmpleado, importarEmpleados,
  cambiarSemana, copiarSemanaAnterior, guardarProgramacion,
  abrirImportador, impHoja, impFechas, impTurno, impSel, cancelarImportacion, guardarImportacion, dibujarProgramacion, progEdit,
  cambiarPeriodo, renderRevision, actualizar, formBorrar, borrar, descargarRevision, aprobar, marcarNovedad, formCorreccion, guardarCorreccion, quitarCorreccion,
  formMarcacionManual, guardarMarcacionManual, descargarHoras, descargarNMBATCH, descargarRegistroExtras, renderFormato, formFirma, limpiarFirma, guardarFirma, anularFirma, imprimirFormato, excelFormato, S };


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
.ch table.t select{padding:4px;font-size:12px;border:1px solid var(--gris2);border-radius:6px;font-family:inherit;max-width:150px}
.ch .imp-otras{display:flex;flex-wrap:wrap;gap:6px 14px}
.ch .badge,.ch-modal .badge{margin:1px 2px 1px 0;white-space:nowrap}
.b-ok{background:var(--verde-bg);color:var(--verde)} .b-warn{background:#fff3cd;color:#856404} .b-err{background:var(--rojo-bg);color:var(--rojo)}
.ch .muted,.ch-modal .muted{color:var(--gris3);font-size:12px}
.ch-modal .modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:100;padding:16px}
.ch-modal .modal{background:#fff;border-radius:12px;padding:18px;width:100%;max-width:560px;max-height:90vh;overflow:auto}
.ch .chk,.ch-modal .chk{display:flex;align-items:center;gap:6px;font-size:13px}
.ch .chk input,.ch-modal .chk input{width:auto}`;

/** Monta el módulo dentro de Portería. el = contenedor, dbPorteria = instancia de Firebase de Portería */
export function montar(el, dbPorteria, sesion, config){
  db = dbPorteria; firebaseConfig = config || null;
  if(!document.getElementById('ch-css')){ const s=document.createElement('style'); s.id='ch-css'; s.textContent=CSS; document.head.appendChild(s); }
  if(!document.getElementById('ch-modal')){ const m=document.createElement('div'); m.id='ch-modal'; m.className='ch-modal'; document.body.appendChild(m); }
  el.innerHTML = `<div class="ch">
    <div class="card" style="background:var(--negro);border-color:var(--negro);display:flex;justify-content:space-between;align-items:center">
      <div style="color:var(--amarillo);font-weight:700;font-size:15px"><span id="ch-titulo">⏱ Control de Horas</span> <span style="color:#aaa;font-weight:400;font-size:12px">· piloto</span></div>
      <div style="color:#aaa;font-size:12px">TH: <strong id="ch-usuario" style="color:var(--amarillo)">—</strong></div></div>
    <div class="ch-tabs" id="ch-tabs" style="display:none">
      <button class="ch-tab" data-tab="revision" onclick="CH.irA('revision')">Revisión</button>
      <button class="ch-tab" data-tab="liquidacion" onclick="CH.irA('liquidacion')">Liquidación SIESA</button>
      <button class="ch-tab" data-tab="formato" onclick="CH.irA('formato')">FOR-TH-018 · Firmas</button>
      <button class="ch-tab" data-tab="programacion" onclick="CH.irA('programacion')">Programación</button>
      <button class="ch-tab" data-tab="empleados" onclick="CH.irA('empleados')">Empleados</button>
      <button class="ch-tab" data-tab="porteros" onclick="CH.irA('porteros')" style="display:none">Porteros (PIN)</button>
    </div>
    <div id="ch-content"></div></div>`;
  S.liq = null;   // recarga datos al volver al módulo
  if(sesion && ROLES.includes(sesion.rol)){ S.usuario = sesion.usuario; S.rol = sesion.rol; iniciar(); }
  else renderSinAcceso();
}
