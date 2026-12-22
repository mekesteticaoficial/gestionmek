// Lo que comparten todas las pantallas: conexión, sesión, menú y utilidades.
(function () {
  'use strict';
  const CFG = window.MEK_CONFIG;

  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'mek.auth' },
  });

  const LS = {
    get(k, d) { try { const v = localStorage.getItem('mek.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('mek.' + k, JSON.stringify(v)); } catch (e) { /* lleno o bloqueado */ } },
    del(k) { try { localStorage.removeItem('mek.' + k); } catch (e) { /* nada */ } },
  };

  const MEDIOS = [
    ['efectivo', 'Efectivo'], ['transferencia', 'Transferencia'], ['debito', 'Débito'],
    ['credito', 'Crédito'], ['mercadopago', 'Mercado Pago'],
  ];
  // 'otro' = no entró plata: se descontó de una deuda personal de un socio
  // (sql/19_medio_otro.sql). 'giftcard' tampoco es plata nueva.
  const nombreMedio = (m) => (m === 'giftcard' ? 'Gift card' : m === 'otro' ? 'Otro (deuda personal)'
    : (MEDIOS.find((x) => x[0] === m) || [m, m || '—'])[1]);
  const SOCIOS = [['franco', 'Franco'], ['silvia', 'Silvia']];

  // A quién le llegó la plata (sql/11_cobros_directos.sql). destino:
  // 'franco' | 'silvia' | 'qr' (cuentas de MEK), 'p:<id>' (una profesional
  // que recibe pagos: no entra a MEK y se le descuenta) o '' (MEK).
  const CUENTAS = [['franco', 'Alias Franco'], ['silvia', 'Alias Silvia'], ['qr', 'QR']];
  const primerNombre = (n) => String(n || '').split(' ')[0];
  function opcionesDestino(medio, destino, profs) {
    const rec = (profs || []).filter((p) => p.recibe_pagos);
    const op = (v, t) => '<option value="' + v + '"' + (destino === v ? ' selected' : '') + '>' + esc(t) + '</option>';
    if (medio === 'otro') {
      // Deuda personal de quién: es lo que después se registra como su retiro.
      return op('', '— ¿de quién era la deuda? —') + SOCIOS.map(([k, t]) => op(k, 'Deuda personal de ' + t)).join('');
    }
    if (medio === 'transferencia') {
      return op('', '— ¿a qué cuenta? —') + CUENTAS.map(([k, t]) => op(k, t)).join('') +
        rec.map((p) => op('p:' + p.id, 'Alias ' + primerNombre(p.nombre) + ' (se le descuenta)')).join('');
    }
    return op('', 'Entró a MEK') + rec.map((p) => op('p:' + p.id, 'Lo cobró ' + primerNombre(p.nombre))).join('');
  }
  function destinoAPago(destino) {
    if (!destino) return {};
    if (destino.startsWith('p:')) return { profesional_id: Number(destino.slice(2)) };
    return { cuenta: destino };
  }
  function textoDestino(pago, profs) {
    if (pago.medio === 'otro') {
      const s = SOCIOS.find(([k]) => k === pago.cuenta);
      return 'deuda personal de ' + (s ? s[1] : '¿quién?');
    }
    if (pago.profesional_id) {
      const p = (profs || []).find((x) => x.id === pago.profesional_id);
      return (pago.medio === 'transferencia' ? 'a ' : 'lo cobró ') + (p ? primerNombre(p.nombre) : 'una profesional');
    }
    const c = CUENTAS.find(([k]) => k === pago.cuenta);
    return c ? c[1].replace('Alias ', 'a ') : '';
  }

  const hoy = () => new Date().toLocaleDateString('en-CA');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function plata(n) {
    if (n === null || n === undefined || n === '') return '—';
    const v = Number(n);
    return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('es-AR', { maximumFractionDigits: 2 });
  }
  function fechaCorta(f) {
    if (!f) return '—';
    const [y, m, d] = String(f).slice(0, 10).split('-');
    return d + '/' + m + '/' + y;
  }
  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
  // Número escrito por una persona. Los campos numéricos del navegador
  // dan "1234.5"; si alguien escribe "1.234,5" (con coma), también vale.
  const numero = (v) => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    let s = String(v).trim();
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  // Pantallas. 'admin' = solo Franco.
  const PAGINAS = [
    { id: 'cobro', href: 'index.html', nombre: 'Cobro' },
    { id: 'deudores', href: 'deudores.html', nombre: 'Deudores' },
    { id: 'cabinas', href: 'cabinas.html', nombre: 'Cabinas' },
    { id: 'giftcards', href: 'giftcards.html', nombre: 'Gift cards' },
    { id: 'gastos', href: 'gastos.html', nombre: 'Gastos' },
    { id: 'agenda', href: 'agenda.html', nombre: 'Agenda', admin: true },
    { id: 'liquidaciones', href: 'liquidaciones.html', nombre: 'Liquidaciones', admin: true },
    { id: 'panel', href: 'panel.html', nombre: 'Panel', admin: true },
    { id: 'acreedores', href: 'acreedores.html', nombre: 'Acreedores', admin: true },
    { id: 'compras', href: 'compras.html', nombre: 'Compras', admin: true },
    { id: 'catalogo', href: 'catalogo.html', nombre: 'Precios', admin: true },
  ];

  function nav(actual, usuario) {
    const el = document.getElementById('nav');
    if (!el) return;
    const esAdmin = usuario && usuario.rol === 'admin';
    el.innerHTML = PAGINAS.filter((p) => !p.admin || esAdmin).map((p) =>
      '<a href="' + p.href + '"' + (p.id === actual ? ' class="activo" aria-current="page"' : '') + '>' + p.nombre + '</a>').join('');
    el.hidden = false;
  }

  async function usuarioActual() {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return null;
    const { data, error } = await sb.from('usuarios').select('nombre,rol,profesional_id').eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    return data;
  }

  // Para las pantallas que no son la de cobro: si no hay sesión, al
  // cobro (que tiene el login). Si piden admin y no lo es, avisa.
  async function requerirSesion(pagina, opciones) {
    const op = opciones || {};
    let usuario = LS.get('usuario', null);
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { location.href = 'index.html'; return null; }
    const verificar = async () => {
      const u = await usuarioActual();
      if (u) LS.set('usuario', u); else LS.del('usuario');
      return u;
    };
    if (usuario) {
      // Con el usuario guardado se abre enseguida; se confirma por detrás.
      // Si le sacaron el permiso, en la próxima carga vuelve al login.
      if (navigator.onLine) verificar().then((u) => { if (!u || u.rol !== usuario.rol) location.reload(); }).catch(() => {});
    } else if (navigator.onLine) {
      try { usuario = await verificar(); } catch (e) { /* sin red */ }
    }
    if (!usuario) { location.href = 'index.html'; return null; }
    nav(pagina, usuario);
    const nombre = document.getElementById('usuarioNombre');
    if (nombre) nombre.textContent = usuario.nombre;
    if (op.admin && usuario.rol !== 'admin') {
      document.querySelector('main').innerHTML = '<section class="card"><h2>Esta pantalla es solo para Franco</h2>' +
        '<p><a href="index.html">Volver al cobro</a></p></section>';
      return null;
    }
    return usuario;
  }

  // Anular una venta. Si ya tiene plata encima, hay que decir qué pasó
  // con esa plata: no se borra en silencio (sql/23_anular_con_pagos.sql).
  // Devuelve {motivo, destino} o null si se cancela.
  function pedirAnulacion(pagado, paciente) {
    return new Promise((ok) => {
      let d = document.getElementById('dlgAnular');
      if (!d) { d = document.createElement('dialog'); d.id = 'dlgAnular'; document.body.appendChild(d); }
      const conPlata = Number(pagado) > 0;
      d.innerHTML = '<form method="dialog" class="form" style="grid-template-columns:1fr;max-width:460px">' +
        '<h2 style="margin:0">Anular la venta' + (paciente ? ' de ' + esc(paciente) : '') + '</h2>' +
        (conPlata ? '<p class="explica">Esta venta ya tiene <b>' + plata(pagado) + '</b> pagados. ' +
          'La venta no se borra (queda anulada, con su historia), pero hay que decir qué pasó con esa plata.</p>' : '') +
        '<label>¿Por qué se anula? <input name="motivo" required autofocus placeholder="Se cargó mal, se arrepintió…"></label>' +
        (conPlata ? '<div class="campo" style="margin-top:6px">¿Qué pasó con los ' + plata(pagado) + '?</div>' +
          '<label class="fila"><input type="radio" name="destino" value="mover" checked> ' +
            '<span>Quedan a favor de la paciente<br><small class="tenue">Se pasan a sus otras deudas, de la más vieja a la más nueva. ' +
            'Si la venta se cargó mal: primero cargá la corregida y después anulá esta.</small></span></label>' +
          '<label class="fila"><input type="radio" name="destino" value="devolver"> ' +
            '<span>Se le devolvió la plata<br><small class="tenue">Deja de contar en la caja.</small></span></label>' : '') +
        '<div class="fila" style="margin-top:10px"><button value="ok" class="primario">Anular</button>' +
        '<button value="no" formnovalidate>Cancelar</button></div></form>';
      d.onclose = () => {
        if (d.returnValue !== 'ok') { ok(null); return; }
        const f = new FormData(d.querySelector('form'));
        const motivo = String(f.get('motivo') || '').trim();
        if (!motivo) { ok(null); return; }
        ok({ motivo, destino: conPlata ? String(f.get('destino') || 'mover') : null });
      };
      d.showModal();
    });
  }

  let toastTimer = null;
  function toast(texto, tipo, ms, boton) {
    const t = document.getElementById('toast');
    if (!t) { alert(texto); return; }
    t.className = 'toast ' + (tipo || '');
    t.innerHTML = '<span>' + esc(texto) + '</span>' + (boton ? '<button type="button" id="toastBtn">' + esc(boton.texto) + '</button>' : '');
    t.hidden = false;
    if (boton) document.getElementById('toastBtn').onclick = () => { t.hidden = true; boton.accion(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms || (tipo === 'error' ? 7000 : 3500));
  }

  // Mensaje legible de un error de la base o de la red.
  function mensaje(e) {
    if (!e) return 'Error desconocido';
    if (e instanceof TypeError || /fetch|network/i.test(e.message || '')) return 'Sin conexión. Probá de nuevo cuando vuelva internet.';
    return e.message || String(e);
  }

  // Lee una tabla o vista entera, de a 1000 filas.
  async function leerTodo(tabla, sel, filtrar, orden) {
    const out = [];
    for (let desde = 0; ; desde += 1000) {
      let q = sb.from(tabla).select(sel || '*');
      if (filtrar) q = filtrar(q);
      if (orden) q = q.order(orden);
      const { data, error } = await q.range(desde, desde + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  function salirBoton() {
    const b = document.getElementById('salir');
    if (!b) return;
    b.addEventListener('click', async () => {
      const pend = window.Cola ? window.Cola.leer().length : 0;
      if (pend && !confirm('Hay ' + pend + ' operaciones sin subir. Quedan guardadas en este navegador. ¿Cerrar sesión igual?')) return;
      await sb.auth.signOut();
      LS.del('usuario');
      location.href = 'index.html';
    });
  }

  // Reloj y zona horaria de esta computadora. Con el reloj corrido, la
  // base rechaza la sesión y nada se sincroniza; con otra zona horaria,
  // las fechas de los cobros salen mal. Se compara con la hora del
  // servidor de la página (misma origen: el encabezado Date se puede leer).
  async function chequearReloj() {
    if (!navigator.onLine || location.protocol === 'file:') return;
    const avisos = [];
    try {
      const r = await fetch(location.pathname + '?reloj=' + Date.now(), { method: 'HEAD', cache: 'no-store' });
      const srv = Date.parse(r.headers.get('Date') || '');
      if (srv) {
        const dif = Math.round((Date.now() - srv) / 60000);
        if (Math.abs(dif) >= 3) {
          avisos.push('El reloj de esta computadora está ' + (dif > 0 ? 'adelantado' : 'atrasado') + ' ' +
            (Math.abs(dif) >= 120 ? Math.round(Math.abs(dif) / 60) + ' horas' : Math.abs(dif) + ' minutos') +
            '. Así los cobros no se pueden subir.');
        }
      }
    } catch (e) { /* sin red: no se chequea */ }
    if (new Date().getTimezoneOffset() !== 180) {
      avisos.push('La zona horaria de esta computadora no es la de Argentina (' +
        (Intl.DateTimeFormat().resolvedOptions().timeZone || 'desconocida') + '): las fechas pueden salir mal.');
    }
    if (!avisos.length) return;
    const div = document.createElement('div');
    div.className = 'alerta aviso-reloj';
    div.innerHTML = '⚠ ' + avisos.map(esc).join(' ') +
      ' <b>Arreglalo en Windows: Configuración → Hora e idioma → Fecha y hora → activá "Establecer la hora automáticamente" y elegí la zona "(UTC-03:00) Ciudad de Buenos Aires".</b> ' +
      'En Mac: Ajustes del Sistema → General → Fecha y hora.';
    document.body.insertBefore(div, document.body.firstChild.nextSibling);
  }
  window.addEventListener('load', () => setTimeout(chequearReloj, 1500));

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* sin cache offline */ });
  }

  window.MEK = {
    sb, LS, MEDIOS, nombreMedio, CUENTAS, SOCIOS, opcionesDestino, destinoAPago, textoDestino, hoy, esc, norm, plata, fechaCorta, r2, numero,
    nav, usuarioActual, requerirSesion, toast, mensaje, leerTodo, salirBoton, pedirAnulacion,
  };
})();
