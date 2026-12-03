// Agenda de pagos (solo Franco): monotributo, alquiler, cuotas de deudas
// y lo que haya que pagar en una fecha. Los números salen de agenda() en
// la base (sql/18_agenda_pagos.sql).
//
// Pagar un vencimiento carga el gasto por la cola (igual que un cobro):
// sin internet espera y sube solo. La base lo vincula al vencimiento.
(function () {
  'use strict';
  const M = window.MEK;
  const sb = M.sb;
  const $ = (s) => document.querySelector(s);
  const P = M.plata;
  const TIPOS = [['costo_operativo', 'Costo del negocio'], ['retiro_socio', 'Retiro de socio (no es costo)'],
                 ['pago_deuda', 'Pago de deuda (no es costo)'], ['sueldo', 'Sueldo']];
  const RECURRENCIAS = [['mensual', 'Todos los meses'], ['bimestral', 'Cada 2 meses'], ['trimestral', 'Cada 3 meses'],
                        ['semestral', 'Cada 6 meses'], ['anual', 'Una vez por año'], ['unico', 'Una sola vez']];
  const CATEGORIAS = ['impuestos', 'alquiler', 'luz', 'gas', 'agua', 'internet', 'teléfono', 'contador',
                      'banco y comisiones', 'seguros', 'equipos', 'publicidad', 'deudas', 'otros'];
  let usuario = null, datos = null, mes = M.hoy().slice(0, 7);
  let pagando = null;   // {id, monto, medio, fecha}

  const primerDia = (m) => m + '-01';
  function ultimoDia(m) {
    const [y, mm] = m.split('-').map(Number);
    return new Date(y, mm, 0).toLocaleDateString('en-CA');
  }
  const nombreMes = (m) => {
    const [y, mm] = m.split('-').map(Number);
    return new Date(y, mm - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
  };
  function mover(m, n) {
    const [y, mm] = m.split('-').map(Number);
    const d = new Date(y, mm - 1 + n, 1);
    return d.toLocaleDateString('en-CA').slice(0, 7);
  }

  async function cargar() {
    try {
      const { data, error } = await sb.rpc('agenda', { p_desde: primerDia(mes), p_hasta: ultimoDia(mes) });
      if (error) throw error;
      datos = data;
      M.LS.set('agenda.' + mes, data);
    } catch (e) {
      datos = M.LS.get('agenda.' + mes, null);
      if (navigator.onLine) {
        M.toast(/agenda|function/.test(e.message || '') ? 'Falta correr 18_agenda_pagos.sql en Supabase' : M.mensaje(e), 'error', 9000);
      }
    }
    render();
  }

  // Un vencimiento ya pagado en la cola (todavía sin subir).
  const enCola = (id) => window.Cola.leer().some((o) => o.tipo === 'gasto' && o.payload.ocurrencia_id === id);

  // Todo lo del mes en una sola lista, para el calendario y la tabla.
  function eventos() {
    if (!datos) return [];
    const hoy = datos.hoy;
    const ev = datos.vencimientos.map((v) => ({
      clase: 'programado', id: v.id, nombre: v.concepto, vence: v.vence, monto: v.monto,
      estado: enCola(v.id) ? 'pagado' : v.estado, encola: enCola(v.id),
      vencido: v.estado === 'pendiente' && !enCola(v.id) && v.vence < hoy, det: v,
    }));
    datos.deudas.forEach((d) => ev.push({
      clase: 'deuda', id: d.id, nombre: d.acreedor + ': ' + d.concepto, vence: d.vence, monto: d.saldo,
      estado: 'pendiente', vencido: d.vence < hoy, donde: ['acreedores.html', 'Acreedores'],
    }));
    datos.compras.forEach((c) => ev.push({
      clase: 'compra', id: c.id, nombre: 'Proveedor ' + c.proveedor, vence: c.vence, monto: c.total,
      estado: 'pendiente', vencido: c.vence < hoy, donde: ['compras.html', 'Compras'],
    }));
    return ev.sort((a, b) => (a.vence < b.vence ? -1 : a.vence > b.vence ? 1 : 0));
  }

  function render() {
    $('#titulo').textContent = 'Agenda de ' + nombreMes(mes);
    if (!datos) { $('#lista').innerHTML = '<p class="tenue">Sin datos todavía.</p>'; renderSync(); return; }
    const ev = eventos();
    const suma = (f) => M.r2(ev.filter(f).reduce((a, x) => a + Number(x.monto || 0), 0));
    const sinDato = ev.filter((x) => x.estado === 'pendiente' && x.monto == null).length;

    $('#resumen').innerHTML =
      '<div class="kpi destacado"><small>Por pagar este mes</small><b>' + P(suma((x) => x.estado === 'pendiente')) + '</b>' +
        (sinDato ? '<div class="det">' + sinDato + ' sin monto cargado: no suman</div>' : '') + '</div>' +
      '<div class="kpi' + (suma((x) => x.vencido) ? ' destacado' : '') + '"><small>Vencido</small><b>' +
        P(suma((x) => x.vencido)) + '</b><div class="det">' + ev.filter((x) => x.vencido).length + ' pago(s)</div></div>' +
      '<div class="kpi"><small>Pagado</small><b>' + P(M.r2(datos.vencimientos.filter((v) => v.pagado_monto != null)
        .reduce((a, v) => a + Number(v.pagado_monto), 0))) + '</b></div>';

    renderCalendario(ev);

    $('#lista').innerHTML = ev.length ? '<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Vence</th><th>Qué</th>' +
      '<th class="num">Monto</th><th>Estado</th><th></th></tr></thead><tbody>' +
      ev.map((x) => {
        const abierto = pagando && x.clase === 'programado' && pagando.id === x.id;
        return '<tr class="' + (x.vencido ? 'rojo' : '') + '"><td>' + M.fechaCorta(x.vence) + '</td>' +
          '<td>' + M.esc(x.nombre) + '<div class="tenue">' + M.esc(x.det ? x.det.categoria : x.clase === 'deuda' ? 'deuda con una persona' : 'proveedor') +
            (x.det && x.det.recurrencia && x.det.recurrencia !== 'unico' ? ' · ' + M.esc((RECURRENCIAS.find((r) => r[0] === x.det.recurrencia) || ['', ''])[1].toLowerCase()) : '') +
            (x.det && x.det.omitido_motivo ? '<br>No se pagó: ' + M.esc(x.det.omitido_motivo) : '') +
            (x.det && x.det.pagado_el ? '<br>Pagado el ' + M.fechaCorta(x.det.pagado_el) + ' · ' + M.esc(M.nombreMedio(x.det.medio)) : '') +
            '</div></td>' +
          '<td class="num">' + (x.monto == null ? '<i class="tenue">sin dato</i>' : P(x.monto)) + '</td>' +
          '<td>' + (x.encola ? '<span class="pill espera">pagado, sin sincronizar</span>'
            : x.estado === 'pagado' ? '<span class="pill ok">pagado</span>'
            : x.estado === 'omitido' ? '<span class="pill">no se pagó</span>'
            : x.vencido ? '<span class="pill mal">vencido</span>' : '<span class="pill espera">pendiente</span>') + '</td>' +
          '<td>' + (x.donde ? '<a href="' + x.donde[0] + '">pagar en ' + x.donde[1] + '</a>'
            : x.estado !== 'pendiente' ? ''
            : '<button type="button" class="link" data-pagar="' + x.id + '">lo pagué</button>' +
              ' <button type="button" class="link" data-omitir="' + x.id + '">no se paga</button>' +
              ' <button type="button" class="link" data-mover="' + x.id + '">cambiar fecha o monto</button>') + '</td></tr>' +
          (abierto ? '<tr><td colspan="5">' + formPago() + '</td></tr>' : '');
      }).join('') + '</tbody></table></div>'
      : '<p class="tenue">No hay vencimientos en este mes.</p>';

    renderProgramados();
    renderSync();
  }

  function formPago() {
    return '<div class="pend"><div class="form">' +
      '<label>Monto $ <input type="number" id="pagoMonto" min="0" step="0.01" inputmode="decimal" value="' +
        (pagando.monto == null ? '' : M.esc(pagando.monto)) + '"></label>' +
      '<label>Fecha <input type="date" id="pagoFecha" value="' + M.esc(pagando.fecha) + '"></label></div>' +
      '<div class="medios" style="margin-top:8px">' + M.MEDIOS.map(([k, n]) =>
        '<button type="button" class="medio' + (pagando.medio === k ? ' activo' : '') + '" data-medio="' + k + '">' + n + '</button>').join('') +
      '</div><div class="acciones fila"><button type="button" class="primario" data-confirmar>Registrar el pago</button>' +
      '<button type="button" class="link" data-cancelar>cancelar</button></div></div>';
  }

  function renderCalendario(ev) {
    const [y, mm] = mes.split('-').map(Number);
    const primero = new Date(y, mm - 1, 1);
    const dias = new Date(y, mm, 0).getDate();
    const corr = (primero.getDay() + 6) % 7;   // lunes primero
    const porDia = {};
    ev.forEach((x) => { (porDia[x.vence] = porDia[x.vence] || []).push(x); });
    let html = '<div class="calendario">' + ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']
      .map((d) => '<div class="dow">' + d + '</div>').join('');
    for (let i = 0; i < corr; i++) html += '<div class="dia-celda vacia"></div>';
    for (let d = 1; d <= dias; d++) {
      const f = new Date(y, mm - 1, d).toLocaleDateString('en-CA');
      html += '<div class="dia-celda' + (f === datos.hoy ? ' hoy' : '') + '"><div class="n">' + d + '</div>' +
        (porDia[f] || []).map((x) => '<span class="ev ' +
          (x.estado === 'pagado' ? 'pagado' : x.estado === 'omitido' ? 'omitido' : x.vencido ? 'vencido' : 'pendiente') +
          '" title="' + M.esc(x.nombre + ' · ' + (x.monto == null ? 'sin monto cargado' : P(x.monto))) + '">' +
          M.esc(x.nombre.length > 18 ? x.nombre.slice(0, 17) + '…' : x.nombre) +
          '<b>' + (x.monto == null ? 'sin dato' : P(x.monto)) + '</b></span>').join('') +
        '</div>';
    }
    $('#calendario').innerHTML = html + '</div>';
  }

  function renderProgramados() {
    const ps = datos.programados || [];
    $('#programados').innerHTML = ps.length ? '<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Concepto</th>' +
      '<th>Cada cuánto</th><th class="num">Monto</th><th>Avisa</th><th>Desde</th><th></th></tr></thead><tbody>' +
      ps.map((p) => '<tr class="' + (p.activo ? '' : 'anulado') + '"><td>' + M.esc(p.concepto) +
        '<div class="tenue">' + M.esc(p.categoria) + (p.proveedor ? ' · ' + M.esc(p.proveedor) : '') +
        (p.nota ? '<br>' + M.esc(p.nota) : '') + (p.baja_motivo ? '<br>De baja: ' + M.esc(p.baja_motivo) : '') + '</div></td>' +
        '<td>' + M.esc((RECURRENCIAS.find((r) => r[0] === p.recurrencia) || ['', p.recurrencia])[1]) +
        (p.recurrencia !== 'unico' ? '<div class="tenue">el día ' + p.dia + '</div>' : '') + '</td>' +
        '<td class="num">' + (p.monto == null ? '<i class="tenue">sin dato</i>' : P(p.monto)) + '</td>' +
        '<td>' + (p.aviso_dias === 0 ? 'el día' : p.aviso_dias + ' día(s) antes') + '</td>' +
        '<td>' + M.fechaCorta(p.desde) + (p.hasta ? '<div class="tenue">hasta ' + M.fechaCorta(p.hasta) + '</div>' : '') + '</td>' +
        '<td>' + (p.activo ? '<button type="button" class="link" data-editar="' + p.id + '">editar</button>' +
          ' <button type="button" class="link peligro" data-baja="' + p.id + '">dar de baja</button>' : '') + '</td></tr>').join('') +
      '</tbody></table></div>'
      : '<p class="tenue">Todavía no hay pagos programados. Cargá el monotributo, el alquiler o lo que se paga siempre.</p>';
  }

  function renderSync() {
    const ops = window.Cola.leer();
    const err = ops.filter((o) => o.error).length;
    const b = $('#sync');
    b.className = 'sync' + (err ? ' mal' : ops.length ? ' espera' : ' ok');
    b.textContent = (navigator.onLine ? '' : 'Sin conexión · ') + (err ? err + ' con error' :
      ops.length ? ops.length + ' sin sincronizar' : '✓ Todo sincronizado');
  }

  // ------------------------------------------------------------ acciones
  async function subir() {
    await window.Cola.procesar(sb);
    await cargar();
  }

  function confirmarPago() {
    const v = datos.vencimientos.find((x) => x.id === pagando.id);
    if (!v) return;
    const monto = M.numero(pagando.monto);
    if (!(monto > 0)) { M.toast('Escribí cuánto se pagó', 'error'); return; }
    if (!pagando.medio) { M.toast('Elegí con qué se pagó', 'error'); return; }
    window.Cola.agregar('gasto', {
      fecha: pagando.fecha, tipo: v.tipo || 'costo_operativo', categoria: v.categoria,
      descripcion: v.concepto, monto, medio: pagando.medio, ocurrencia_id: v.id,
      proveedor: v.proveedor || undefined,
    });
    pagando = null;
    M.toast('Pago registrado' + (navigator.onLine ? '' : ' (sin conexión: se sube solo)'), 'ok');
    render();
    subir();
  }

  function dialogo(titulo, campos, ayuda) {
    return new Promise((ok) => {
      const d = $('#dlg');
      d.innerHTML = '<form method="dialog" class="form"><h2 style="grid-column:1/-1;margin:0">' + M.esc(titulo) + '</h2>' +
        (ayuda ? '<p class="explica" style="grid-column:1/-1">' + ayuda + '</p>' : '') +
        campos.map((c) => '<label' + (c.ancho ? ' class="ancho"' : '') + '>' + M.esc(c.label) +
          (c.opciones
            ? '<select name="' + c.id + '">' + c.opciones.map(([v, t]) =>
                '<option value="' + M.esc(v) + '"' + (String(c.valor) === String(v) ? ' selected' : '') + '>' + M.esc(t) + '</option>').join('') + '</select>'
            : '<input name="' + c.id + '" type="' + (c.tipo || 'text') + '"' + (c.req ? ' required' : '') +
              (c.lista ? ' list="catsAgenda"' : '') + (c.paso ? ' step="' + c.paso + '"' : '') +
              ' value="' + (c.valor == null ? '' : M.esc(c.valor)) + '"' + (c.ph ? ' placeholder="' + M.esc(c.ph) + '"' : '') + '>') +
          '</label>').join('') +
        '<datalist id="catsAgenda">' + CATEGORIAS.map((c) => '<option value="' + c + '">').join('') + '</datalist>' +
        '<div class="fila ancho"><button value="ok" class="primario">Guardar</button>' +
        '<button value="no" formnovalidate>Cancelar</button></div></form>';
      d.onclose = () => {
        if (d.returnValue !== 'ok') { ok(null); return; }
        ok(Object.fromEntries(new FormData(d.querySelector('form')).entries()));
      };
      d.showModal();
    });
  }

  async function nuevoOEditar(p) {
    const v = await dialogo(p ? 'Editar ' + p.concepto : 'Pago programado nuevo', [
      { id: 'concepto', label: 'Qué se paga', valor: p && p.concepto, req: true, ph: 'Monotributo, alquiler…' },
      { id: 'categoria', label: 'Categoría', valor: p ? p.categoria : 'impuestos', req: true, lista: true },
      { id: 'monto', label: 'Monto $ (vacío si cambia)', tipo: 'number', paso: '0.01', valor: p && p.monto },
      { id: 'tipo', label: 'Tipo', opciones: TIPOS, valor: p ? p.tipo : 'costo_operativo' },
      { id: 'recurrencia', label: 'Cada cuánto', opciones: RECURRENCIAS, valor: p ? p.recurrencia : 'mensual' },
      { id: 'desde', label: 'Primer vencimiento', tipo: 'date', valor: p ? p.desde : M.hoy(), req: true },
      { id: 'dia', label: 'Día del mes', tipo: 'number', valor: p && p.dia, ph: 'el del primer vencimiento' },
      { id: 'aviso_dias', label: 'Avisar (días antes)', tipo: 'number', valor: p ? p.aviso_dias : 3 },
      { id: 'hasta', label: 'Hasta (opcional)', tipo: 'date', valor: p && p.hasta },
      { id: 'proveedor', label: 'A quién se le paga', valor: p && p.proveedor },
      { id: 'nota', label: 'Nota', valor: p && p.nota, ancho: true },
    ], 'Si el monto cambia cada vez (la luz, el gas), dejalo vacío: se escribe al pagarlo y nunca se inventa un número.');
    if (!v) return;
    const payload = {
      id: p ? p.id : undefined, concepto: v.concepto, categoria: v.categoria,
      monto: v.monto === '' ? null : M.numero(v.monto), tipo: v.tipo, recurrencia: v.recurrencia,
      desde: v.desde, dia: v.dia === '' ? null : Number(v.dia), hasta: v.hasta || null,
      aviso_dias: v.aviso_dias === '' ? 3 : Number(v.aviso_dias),
      proveedor: v.proveedor || null, nota: v.nota || null,
    };
    const { error } = await sb.rpc('programar_pago', { p: payload });
    if (error) { M.toast(M.mensaje(error), 'error', 9000); return; }
    M.toast(p ? 'Cambiado' : 'Pago programado', 'ok');
    cargar();
  }

  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    if (t.id === 'antes') { mes = mover(mes, -1); pagando = null; cargar(); return; }
    if (t.id === 'despues') { mes = mover(mes, 1); pagando = null; cargar(); return; }
    if (t.id === 'hoyBtn') { mes = M.hoy().slice(0, 7); pagando = null; cargar(); return; }
    if (t.id === 'nuevo') { nuevoOEditar(null); return; }
    if (t.id === 'sync') { subir(); return; }
    if (d.editar) { nuevoOEditar(datos.programados.find((p) => p.id === Number(d.editar))); return; }
    if (d.pagar) {
      const v = datos.vencimientos.find((x) => x.id === Number(d.pagar));
      pagando = { id: v.id, monto: v.monto == null ? null : Number(v.monto), medio: null, fecha: M.hoy() };
      render();
      return;
    }
    if (d.cancelar !== undefined) { pagando = null; render(); return; }
    if (d.medio) { pagando.medio = d.medio; render(); return; }
    if (d.confirmar !== undefined) { confirmarPago(); return; }
    if (d.omitir) {
      const motivo = prompt('¿Por qué no se paga este vencimiento? (queda registrado)');
      if (!motivo || !motivo.trim()) return;
      const { error } = await sb.rpc('omitir_ocurrencia', { p_id: Number(d.omitir), p_motivo: motivo.trim() });
      if (error) { M.toast(M.mensaje(error), 'error'); return; }
      cargar();
      return;
    }
    if (d.mover) {
      const v = datos.vencimientos.find((x) => x.id === Number(d.mover));
      const r = await dialogo('Cambiar ' + v.concepto, [
        { id: 'vence', label: 'Vence el', tipo: 'date', valor: v.vence, req: true },
        { id: 'monto', label: 'Monto $ (vacío = el de siempre)', tipo: 'number', paso: '0.01', valor: v.monto_propio },
      ], 'Cambia solo este vencimiento, no los que vienen.');
      if (!r) return;
      const { error } = await sb.rpc('mover_ocurrencia', {
        p_id: v.id, p_vence: r.vence, p_monto: r.monto === '' ? null : M.numero(r.monto) });
      if (error) { M.toast(M.mensaje(error), 'error'); return; }
      cargar();
      return;
    }
    if (d.baja) {
      const p = datos.programados.find((x) => x.id === Number(d.baja));
      const motivo = prompt('¿Por qué se da de baja "' + p.concepto + '"? (los vencimientos pendientes se borran; lo pagado queda)');
      if (!motivo || !motivo.trim()) return;
      const { error } = await sb.rpc('baja_pago_programado', { p_id: p.id, p_motivo: motivo.trim() });
      if (error) { M.toast(M.mensaje(error), 'error'); return; }
      cargar();
    }
  });

  document.addEventListener('input', (ev) => {
    if (!pagando) return;
    if (ev.target.id === 'pagoMonto') pagando.monto = ev.target.value;
    if (ev.target.id === 'pagoFecha') pagando.fecha = ev.target.value;
  });

  async function iniciar() {
    usuario = await M.requerirSesion('agenda', { admin: true });
    if (!usuario) return;
    M.salirBoton();
    window.Cola.alCambiar(renderSync);
    window.addEventListener('online', subir);
    window.addEventListener('offline', renderSync);
    await cargar();
    subir();
  }
  iniciar();
})();
