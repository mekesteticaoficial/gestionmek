// Cálculo de precios y comisiones para MOSTRAR antes de confirmar.
// Es la misma lógica que registrar_venta() en sql/02_cobro.sql; la que
// se guarda es la de la base. Si se cambia una, cambiar la otra.
//
// Funciona sin conexión: trabaja sobre el catálogo guardado en el navegador.
(function (global) {
  'use strict';

  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
  const num = (x) => (x === null || x === undefined || x === '' ? null : Number(x));

  function cmp(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  }

  function precioVigente(cat, tratId, fecha) {
    let best = null;
    for (const p of cat.precios) {
      if (p.tratamiento_id === tratId && p.vigente_desde <= fecha &&
          (!best || p.vigente_desde > best.vigente_desde)) best = p;
    }
    return best ? Number(best.precio) : null;
  }

  // Primero la regla del tratamiento, después la de la categoría, y por
  // último la de categoría '*' (todo lo que hace). Igual que fn_regla (12).
  function regla(cat, profId, trat, categoria, fecha) {
    let best = null, bestRank = null;
    for (const r of cat.reglas) {
      if (r.profesional_id !== profId || r.vigente_desde > fecha) continue;
      const esTrat = !!trat && r.tratamiento_id === trat.id;
      const esCat = r.tratamiento_id == null && r.categoria === categoria;
      const esTodo = r.tratamiento_id == null && r.categoria === '*';
      if (!esTrat && !esCat && !esTodo) continue;
      const rank = [esTrat ? 1 : 0, esTodo ? 0 : 1, r.vigente_desde, r.id];
      if (!best || cmp(rank, bestRank) > 0) { best = r; bestRank = rank; }
    }
    return best;
  }

  // ---- Packs y planes (igual que fn_pack_componentes y fn_pack_valores, sql/20)
  // De qué está hecho un pack: qué tratamiento, cuántas sesiones y cuánto
  // vale una sesión de cada uno (el valor de referencia cargado a mano o
  // el precio de lista a la fecha). valor_lista null = falta el dato.
  function packComponentes(cat, packTratId, fecha) {
    const items = (cat.packItems || []).filter((x) => x.pack_trat_id === packTratId)
      .slice().sort((a, b) => a.orden - b.orden || a.tratamiento_id - b.tratamiento_id);
    const nombre = (id) => {
      const t = cat.tratamientos.find((x) => x.id === id);
      return t ? t.nombre : '¿?';
    };
    if (items.length) {
      return items.map((x) => ({
        tratamiento_id: x.tratamiento_id, nombre: nombre(x.tratamiento_id), sesiones: x.sesiones,
        valor_lista: x.valor_lista != null ? Number(x.valor_lista) : precioVigente(cat, x.tratamiento_id, fecha),
      }));
    }
    // Pack viejo de un solo tratamiento: sale de pack_tratamiento_id.
    const pk = cat.tratamientos.find((t) => t.id === packTratId);
    if (!pk || !pk.pack_sesiones) return [];
    const id = pk.pack_tratamiento_id || pk.id;
    return [{ tratamiento_id: id, nombre: nombre(id), sesiones: pk.pack_sesiones,
              valor_lista: precioVigente(cat, id, fecha) }];
  }

  // Reparte el precio del pack entre sus sesiones, en proporción al precio
  // de lista de cada tratamiento. La última cierra el total exacto.
  // Devuelve {sesiones:[{numero, tratamiento_id, valor}]} o {faltan:[nombres]}.
  function packValores(cat, packTratId, fecha, precio) {
    const comp = packComponentes(cat, packTratId, fecha);
    const faltan = comp.filter((c) => c.valor_lista == null).map((c) => c.nombre);
    if (faltan.length) return { faltan, sesiones: [] };
    const total = comp.reduce((a, c) => a + c.valor_lista * c.sesiones, 0);
    if (!comp.length || !(total > 0)) return { faltan: [], sesiones: [], sinArmar: true };
    const cuantas = comp.reduce((a, c) => a + c.sesiones, 0);
    const out = [];
    let acum = 0;
    comp.forEach((c) => {
      for (let i = 0; i < c.sesiones; i++) {
        const n = out.length + 1;
        const valor = n === cuantas ? r2(precio - acum) : r2(c.valor_lista * precio / total);
        acum = r2(acum + valor);
        out.push({ numero: n, tratamiento_id: c.tratamiento_id, nombre: c.nombre, valor });
      }
    });
    return { faltan: [], sesiones: out };
  }

  // La sesión que se va a consumir: la elegida, la del tratamiento que se
  // hizo, o la primera libre (igual que registrar_venta).
  function sesionAUsar(pk, it) {
    // Catálogo guardado por una versión anterior de la app (todavía sin el
    // detalle de las sesiones): se trabaja como antes, con la cuenta de
    // cuántas le quedan.
    if (!pk.sesiones || !pk.sesiones.length) {
      if (!(pk.disponibles > 0)) return null;
      return { id: null, numero: pk.sesiones_totales - pk.disponibles + 1, tratamiento_id: null, valor: null };
    }
    const libres = pk.sesiones.filter((s) => !s.usada).sort((a, b) => a.numero - b.numero);
    if (it.pack_sesion_id) return libres.find((s) => s.id === it.pack_sesion_id) || null;
    if (it.tratamiento_id) return libres.find((s) => s.tratamiento_id === it.tratamiento_id) || null;
    return libres[0] || null;
  }

  // Un plan con más de un tratamiento: la descripción aclara qué sesión fue.
  const packMixto = (pk) => new Set((pk.sesiones || []).map((s) => s.tratamiento_id).filter(Boolean)).size > 1;

  const clave = (z) => z.nombre + '|' + z.sexo;

  // La versión de la zona vigente a la fecha (igual que fn_zona_vigente).
  function zonaVigente(cat, id, fecha) {
    const z = cat.zonas.find((x) => x.id === id);
    if (!z) return null;
    let best = null;
    for (const x of cat.zonas) {
      if (clave(x) === clave(z) && x.activo && x.vigente_desde <= fecha &&
          (!best || x.vigente_desde > best.vigente_desde)) best = x;
    }
    return best;
  }

  // Una fila por zona: la de precio vigente a la fecha.
  function zonasVigentes(cat, sexo, fecha) {
    const porClave = new Map();
    for (const z of cat.zonas) {
      if (!z.activo || z.vigente_desde > fecha || (z.sexo !== sexo && z.sexo !== 'ambos')) continue;
      const otra = porClave.get(clave(z));
      if (!otra || z.vigente_desde > otra.vigente_desde) porClave.set(clave(z), z);
    }
    return [...porClave.values()];
  }
  const mismoConjunto = (a, b) => a.length === b.length &&
    a.slice().sort().every((x, i) => x === b.slice().sort()[i]);

  // Promo exacta con precio fijado, o escala: de más cara a más barata,
  // 1ª 100%, 2ª 40%, 3ª 30%, 4ª y siguientes 25%, sin piso, redondeado
  // hacia arriba al millar ($34.300 -> $35.000).
  const REDONDEO_DEPILACION = 1000;
  function cotizarDepilacion(cat, zonaIds, sexo, fecha) {
    const zonas = [...new Map(zonaIds.map((id) => zonaVigente(cat, id, fecha)).filter(Boolean)
      .map((z) => [z.id, z])).values()];
    if (!zonas.length || zonas.length !== new Set(zonaIds).size) {
      return { precio: null, promo: null, zonas, faltan: true };
    }
    const claves = zonas.map(clave);

    const promo = cat.promos
      .filter((p) => p.activo && p.sexo === sexo && p.precio_fijado != null)
      .sort((a, b) => a.id - b.id)
      .find((p) => mismoConjunto(
        cat.promoZonas.filter((pz) => pz.promo_id === p.id)
          .map((pz) => cat.zonas.find((z) => z.id === pz.zona_id))
          .filter(Boolean).map(clave),
        claves));

    const ordenadas = zonas.slice().sort((a, b) => b.precio - a.precio || a.id - b.id);
    if (promo) return { precio: Number(promo.precio_fijado), promo, zonas: ordenadas };

    const escala = cat.escala.filter((e) => e.vigente_desde <= fecha);
    const maxPos = Math.max(...escala.map((e) => e.posicion));
    let total = 0;
    ordenadas.forEach((z, i) => {
      const e = escala.find((x) => x.posicion === Math.min(i + 1, maxPos));
      total += Number(z.precio) * Number(e.porcentaje) / 100;
    });
    // r2 antes de redondear: que un 34.000,0000001 de coma flotante no pase a 35.000.
    return { precio: Math.ceil(r2(total) / REDONDEO_DEPILACION) * REDONDEO_DEPILACION, promo: null, zonas: ordenadas };
  }

  // Calcula un ítem del ticket tal como lo va a guardar la base.
  // it: {tipo, tratamiento_id, sexo, zona_ids, producto_id, pack_id,
  //      cantidad, profesional_id, precio_cobrado, costo_insumo}
  // Devuelve lo que se muestra: descripción, lista, cobrado (lo que entra
  // a MEK), comisión, parte del tercero, avisos y errores.
  function calcularItem(cat, it, fecha) {
    const out = {
      descripcion: '', lista: null, cobrado: num(it.precio_cobrado), pagoPaciente: num(it.precio_cobrado),
      comision: null, tercero: null, parteMek: null, sinRegla: false,
      costo: num(it.costo_insumo), categoria: null, conComision: false,
      errores: [], avisos: [],
    };
    const cant = num(it.cantidad) || 1;
    const prof = it.profesional_id ? cat.profesionales.find((p) => p.id === it.profesional_id) : null;
    let trat = null, base = out.cobrado;

    if (['tratamiento', 'cabina', 'pack_venta'].includes(it.tipo)) {
      trat = cat.tratamientos.find((t) => t.id === it.tratamiento_id);
      if (!trat) { out.errores.push('Tratamiento inexistente'); return out; }
      out.categoria = trat.categoria;
      out.descripcion = trat.nombre;
      if (trat.precio_variable) {
        out.lista = out.cobrado;
        if (out.cobrado == null) out.errores.push('Escribí el monto');
        else if (trat.precio_min != null && trat.precio_max != null &&
                 (out.cobrado < Number(trat.precio_min) || out.cobrado > Number(trat.precio_max))) {
          out.avisos.push('Fuera del rango de referencia (' + plata(trat.precio_min) + '–' + plata(trat.precio_max) + ')');
        }
      } else {
        const p = precioVigente(cat, trat.id, fecha);
        if (p == null) out.errores.push(trat.nombre + ' no tiene precio vigente al ' + fechaCorta(fecha));
        else out.lista = p * cant;
      }
      if (it.tipo === 'tratamiento' && trat.categoria !== 'cabina' && !prof) out.errores.push('Falta quién lo hizo');
      // Vender un pack: sin el precio de alguno de sus tratamientos no se
      // puede repartir el valor de las sesiones. Se avisa acá, no al guardar.
      if (it.tipo === 'pack_venta') {
        const v = packValores(cat, trat.id, fecha, out.cobrado || 0);
        if (v.sinArmar) out.errores.push(trat.nombre + ' no tiene cargado de qué está hecho (Precios → Packs)');
        else if (v.faltan.length) out.errores.push('Falta el precio (o el valor de referencia) de: ' + v.faltan.join(', '));
        else {
          out.componentes = v.sesiones;
          if (v.sesiones.length !== trat.pack_sesiones) {
            out.errores.push(trat.nombre + ' dice tener ' + trat.pack_sesiones + ' sesiones y sus tratamientos suman ' + v.sesiones.length);
          }
        }
      }

    } else if (it.tipo === 'depilacion') {
      const c = cotizarDepilacion(cat, it.zona_ids || [], it.sexo, fecha);
      out.categoria = 'depilacion';
      out.lista = c.precio;
      out.descripcion = 'Depilación ' + it.sexo + ': ' +
        (c.promo ? c.promo.nombre + ' (' : '') + c.zonas.map((z) => z.nombre).join(' + ') + (c.promo ? ')' : '');
      if (c.promo && c.promo.revisar) out.avisos.push(c.promo.nombre + ': precio marcado para revisar');
      if (!(it.zona_ids || []).length) out.errores.push('Elegí al menos una zona');
      else if (c.faltan) out.errores.push('Hay zonas sin precio vigente a esta fecha');
      if (!prof) out.errores.push('Falta quién lo hizo');

    } else if (it.tipo === 'pack_sesion') {
      const pk = cat.packs.find((p) => p.id === it.pack_id);
      if (!pk) { out.errores.push('Pack inexistente'); return out; }
      const ses = sesionAUsar(pk, it);
      if (!ses) {
        const t = it.tratamiento_id && cat.tratamientos.find((x) => x.id === it.tratamiento_id);
        out.errores.push(t ? 'No le quedan sesiones de ' + t.nombre : 'No le quedan sesiones');
        return out;
      }
      // Qué se hace en esa sesión. Los packs vendidos antes de sql/20 no lo
      // tienen anotado: se usa el tratamiento del pack, como antes.
      const tp = cat.tratamientos.find((t) => t.id === pk.tratamiento_id);
      trat = ses.tratamiento_id ? cat.tratamientos.find((t) => t.id === ses.tratamiento_id)
           : (tp && tp.pack_tratamiento_id ? cat.tratamientos.find((t) => t.id === tp.pack_tratamiento_id) : tp);
      out.categoria = trat ? trat.categoria : null;
      out.cobrado = 0;
      // Lo que vale esa sesión: con el descuento del pack ya descontado.
      out.lista = ses.valor != null ? Number(ses.valor) : r2(Number(pk.precio_pagado) / pk.sesiones_totales);
      base = out.lista;
      out.sesion = ses;
      // En un plan con varios tratamientos la cuenta va por tratamiento
      // ("Criolipólisis (1 zona) 2/3"), no sobre el total del plan.
      // Igual que registrar_venta (sql/20_packs.sql).
      if (packMixto(pk) && trat && ses.tratamiento_id) {
        const mismas = (pk.sesiones || []).filter((x) => x.tratamiento_id === ses.tratamiento_id);
        out.deEste = { hechas: mismas.filter((x) => x.usada).length, total: mismas.length };
        out.descripcion = pk.nombre + ' — ' + trat.nombre + ' ' + (out.deEste.hechas + 1) + '/' + out.deEste.total;
      } else {
        out.descripcion = pk.nombre + ' — sesión ' + ses.numero + '/' + pk.sesiones_totales;
      }
      if (out.categoria !== 'cabina' && !prof) out.errores.push('Falta quién lo hizo');

    } else if (it.tipo === 'otro') {
      // Deuda cargada a mano con concepto libre: sin catálogo ni comisión.
      out.descripcion = (it.descripcion || '').trim();
      out.lista = out.cobrado;
      if (!out.descripcion) out.errores.push('Falta el concepto');

    } else if (it.tipo === 'producto') {
      const pr = cat.productos.find((p) => p.id === it.producto_id);
      if (!pr) { out.errores.push('Producto inexistente'); return out; }
      out.descripcion = pr.nombre + (cant !== 1 ? ' x' + cant : '');
      if (pr.precio_venta == null) {
        out.lista = out.cobrado;
        out.avisos.push('Sin precio de lista: escribí el monto');
      } else out.lista = Number(pr.precio_venta) * cant;
      if (out.costo == null && pr.modalidad === 'consignacion') {
        if (pr.margen_consignacion != null && out.cobrado != null) {
          out.costo = r2(out.cobrado * (100 - Number(pr.margen_consignacion)) / 100);
        }
      } else if (out.costo == null && pr.costo_promedio != null) {
        out.costo = r2(Number(pr.costo_promedio) * cant);
      }
    }

    if (out.cobrado == null || out.cobrado < 0) {
      if (!out.errores.length) out.errores.push('Falta el precio');
      return out;
    }

    // Comisión. Cabina, venta de pack y productos no generan.
    if (prof && ['tratamiento', 'depilacion', 'pack_sesion'].includes(it.tipo) && out.categoria !== 'cabina') {
      out.conComision = true;
      const r = regla(cat, prof.id, trat, out.categoria, fecha);
      if (!r) {
        if (prof.modelo === 'invitado_cobra_el') {
          out.errores.push('No hay regla para ' + prof.nombre + ': no se sabe qué parte queda para MEK');
        } else {
          out.sinRegla = true;
          out.avisos.push('No hay regla de comisión para ' + prof.nombre + ' en esto. Se guarda sin comisión y Franco lo resuelve.');
        }
      } else {
        let monto = r.tipo === 'porcentaje' ? r2(base * Number(r.valor) / 100) : r2(Number(r.valor) * cant);
        out.comision = { tipo: r.tipo, valor: Number(r.valor), monto, prof };
        if (prof.modelo === 'invitado_cobra_mek') {
          out.tercero = monto;
          out.comision.monto = 0;
        } else if (prof.modelo === 'invitado_cobra_el') {
          const partLista = r.tipo === 'porcentaje' ? r2(out.lista * Number(r.valor) / 100) : r2(Number(r.valor) * cant);
          out.lista = Math.max(r2(out.lista - partLista), 0);
          out.cobrado = Math.max(r2(out.cobrado - monto), 0);
          out.parteMek = out.cobrado;
          out.comision.monto = 0;
          out.descripcion += ' (parte MEK de ' + plata(out.pagoPaciente) + ')';
        }
      }
    }
    return out;
  }

  // Margen: si falta el costo, no hay número.
  function margen(res) {
    if (res.cobrado == null || res.costo == null) return null;
    return r2(res.cobrado - (res.tercero || 0) - (res.comision ? res.comision.monto : 0) - res.costo);
  }

  function plata(n) {
    if (n === null || n === undefined || n === '') return '—';
    const v = Number(n);
    return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('es-AR', { maximumFractionDigits: 2 });
  }
  function fechaCorta(f) { const [y, m, d] = f.split('-'); return d + '/' + m + '/' + y; }

  global.Calculo = { precioVigente, regla, zonaVigente, zonasVigentes, cotizarDepilacion, calcularItem, margen,
                     packComponentes, packValores, sesionAUsar, plata, fechaCorta, r2 };
})(typeof window !== 'undefined' ? window : globalThis);
