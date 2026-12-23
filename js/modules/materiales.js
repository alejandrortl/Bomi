// js/modules/materiales.js
// Materiales: solicitudes de material (cliente/obra + líneas unidades/producto/referencia),
// marcado como "pedido", PDF y catálogo de materiales (gestión solo Admin/SuperAdmin).
// Script clásico: expone window.BomiMateriales. Depende de `supabaseClient`, `window.currentUserProfile`
// y (para el PDF) BomiPdf.
(function () {
    'use strict';

    const INPUT_BASE = 'bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 rounded-xl p-3 text-sm';
    const INPUT = 'w-full ' + INPUT_BASE;
    const BTN_ICON = 'p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors';
    const BTN_DANGER = 'p-1.5 rounded-full text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors';
    const BTN_SEC = 'text-sm bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 px-4 py-2 rounded-full font-medium flex items-center gap-1.5';
    const LIMITE = 500;
    const SELECT_BASE = '*, materiales_solicitud_items ( id, cantidad, material, referencia )';
    const SELECT_PROV = '*, materiales_solicitud_items ( id, cantidad, material, referencia, pedido_id ), materiales_pedidos ( * )';
    // Con la migración de proveedores (20261119170000) se leen también los pedidos por proveedor.
    let conProveedores = (() => { try { return localStorage.getItem('bomi_mat_prov') === '1'; } catch (e) { return false; } })();
    const sel = () => conProveedores ? SELECT_PROV : SELECT_BASE;
    const faltaProv = (ex) => !!ex && (ex.code === 'PGRST200' || ex.code === '42P01' || ex.code === '42703' || /materiales_pedidos|pedido_id/.test(ex.message || ''));
    function anotarProv(v) { conProveedores = v; try { localStorage.setItem('bomi_mat_prov', v ? '1' : '0'); } catch (e) { /* sin almacenamiento */ } }
    // Lee solicitudes con los pedidos; si la BD aún no los tiene, repite sin ellos.
    async function leerSol(hacer) {
        if (conProveedores) {
            const r = await hacer(SELECT_PROV);
            if (!r.error || !faltaProv(r.error)) return r;
            anotarProv(false);
            return hacer(SELECT_BASE);
        }
        const r = await hacer(SELECT_BASE);
        if (!r.error) {
            const p = await hacer(SELECT_PROV);
            if (!p.error) { anotarProv(true); return p; }
        }
        return r;
    }
    let proveedores = [];

    let solicitudes = [];
    let catalogo = [];
    let clientes = [];
    let clientesViejos = true;
    let iniciado = false;
    let busqueda = '';
    let busquedaCat = '';
    let guardando = false;
    let modo = null;            // 'nuevo' | 'editar' | 'ver'
    let actual = null;
    let catEditando = null;     // id del material del catálogo en edición
    let claveCat = new Map();   // clave del datalist -> entrada del catálogo
    // true cuando la BD ya tiene la columna «entrega» (migración 20261119160000). Se recuerda en el móvil para usarlo sin conexión.
    let conEntrega = (() => { try { return localStorage.getItem('bomi_mat_entrega') === '1'; } catch (e) { return false; } })();
    // Lo mismo para la columna «notas» (misma migración).
    let conNotas = (() => { try { return localStorage.getItem('bomi_mat_notas') === '1'; } catch (e) { return false; } })();
    let escuchando = false;
    let reconocimiento = null;

    // ---------- Utilidades ----------
    const db = () => supabaseClient;
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
    const val = (id) => (document.getElementById(id)?.value ?? '').trim();
    const mapsHref = (dir, loc) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([dir, loc].filter(Boolean).join(', '));
    const nombreUsuario = () => {
        const p = window.currentUserProfile || {};
        return [p.nombre, p.apellido].filter((x) => x && String(x).trim()).join(' ').trim() || p.email || 'Usuario';
    };
    const esAdmin = () => ['admin', 'superadmin'].includes(String(window.currentUserProfile?.rol ?? '').trim().toLowerCase());
    const fechaHora = (iso) => {
        const d = new Date(iso);
        return isNaN(d) ? '' : d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    };
    const cant = (n) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 3 });
    const modificado = (r) => !!r.updated_at && !!r.created_at && (new Date(r.updated_at) - new Date(r.created_at) > 5000);
    const esRecibido = (r) => norm(r.estado) === 'recibido';
    const esPedido = (r) => norm(r.estado) === 'pedido' || (esRecibido(r) && !!r.pedido_por);
    const recibidoPor = (r) => r.recibido_por || (esRecibido(r) ? r.updated_by : '') || '';
    const recibidoEn = (r) => r.recibido_at || (esRecibido(r) ? r.updated_at : '') || '';
    const pedidoPor = (r) => r.pedido_por || (esPedido(r) ? r.updated_by : '') || '';
    const pedidoEn = (r) => r.pedido_at || (esPedido(r) ? r.updated_at : '') || '';
    const lineasDe = (r) => (r.materiales_solicitud_items || []).slice().sort((a, b) => 0);
    // Pedidos por proveedor con al menos una línea, del más antiguo al más nuevo.
    function pedidosDe(r) {
        const ls = lineasDe(r);
        return (r.materiales_pedidos || []).filter((p) => ls.some((l) => l.pedido_id === p.id))
            .sort((a, b) => String(a.pedido_at || '').localeCompare(String(b.pedido_at || '')));
    }
    const sinPedirDe = (r) => { const ids = new Set(pedidosDe(r).map((p) => p.id)); return lineasDe(r).filter((l) => !l.pedido_id || !ids.has(l.pedido_id)); };
    const lineasDePedido = (r, p) => lineasDe(r).filter((l) => l.pedido_id === p.id);
    // Solicitudes de antes de los proveedores marcadas como pedidas/recibidas sin decir a quién.
    const esAntigua = (r) => !pedidosDe(r).length && ['pedido', 'recibido'].includes(norm(r.estado));
    function estadoDe(r) {
        const peds = pedidosDe(r);
        if (!peds.length) return esRecibido(r) ? 'Recibido' : esPedido(r) ? 'Pedido' : 'Pendiente';
        if (sinPedirDe(r).length) return 'Parcialmente pedido';
        const rec = peds.filter((p) => p.recibido_at).length;
        return rec === peds.length ? 'Recibido' : rec ? 'Parcialmente recibido' : 'Pedido';
    }
    const ESTADOS = {
        'Pendiente': { cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200', tono: 'ambar' },
        'Parcialmente pedido': { cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200', tono: 'naranja' },
        'Pedido': { cls: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200', tono: 'verde' },
        'Parcialmente recibido': { cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200', tono: 'azul' },
        'Recibido': { cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200', tono: 'azul' },
    };
    const fallo = (el, txt) => { el.textContent = txt; el.classList.remove('hidden'); };
    // Entrega del material: 'obra' (en la dirección de la obra) o 'nave' (en el almacén de la empresa).
    const ENTREGAS = {
        obra: { icono: 'construction', corto: 'A obra', largo: 'Entregar en la obra', sub: 'En la dirección de la obra',
            chip: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
            on: 'bg-blue-600 border-blue-600 text-white shadow-md', banda: 'bg-blue-50 border-blue-300 text-blue-900 dark:bg-blue-950 dark:border-blue-800 dark:text-blue-100' },
        nave: { icono: 'warehouse', corto: 'A nave', largo: 'Entregar en la nave', sub: 'En el almacén de la empresa',
            chip: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
            on: 'bg-violet-600 border-violet-600 text-white shadow-md', banda: 'bg-violet-50 border-violet-300 text-violet-900 dark:bg-violet-950 dark:border-violet-800 dark:text-violet-100' },
    };
    const entregaDe = (r) => ENTREGAS[norm(r && r.entrega)] ? norm(r.entrega) : '';
    const entregaTexto = (r) => entregaDe(r) === 'nave' ? 'En la nave' : entregaDe(r) === 'obra' ? 'En la obra' : '';
    const notasTxt = (r) => String((r && r.notas) || '').trim();
    const entregaChip = (r) => { const e = ENTREGAS[entregaDe(r)]; return e ? `<span class="text-xs font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${e.chip}"><span class="material-symbols-outlined text-[14px]">${e.icono}</span>${e.corto}</span>` : ''; };

    function mensajeError(ex) {
        if (window.BomiOffline && window.BomiOffline.esRed(ex)) return window.BomiOffline.mensaje(ex);
        if (ex && ex.code === '42501') return 'No tienes permiso para realizar esta acción.';
        if (ex && ex.code === '23503') return 'Hay registros que dependen de este elemento.';
        return (ex && ex.message) ? ex.message : 'Ha ocurrido un error inesperado.';
    }
    const columnaFalta = (ex) => !!ex && (ex.code === '42703' || ex.code === 'PGRST204' || /(pedido|recibido)_(por|at)/.test(ex.message || ''));

    async function exigir(consulta, mensajeSinFilas) {
        const { data, error } = await consulta;
        if (error) throw error;
        if (mensajeSinFilas && (!data || !data.length)) throw new Error(mensajeSinFilas);
        return data;
    }

    // ---------- Notificaciones ----------
    const nombrePerfil = (p) => [p.nombre, p.apellido].filter((x) => x && String(x).trim()).join(' ').trim();

    // Perfiles activos con su preferencia de avisos (si la columna aún no existe, se avisa a todos).
    async function perfilesActivos() {
        let r = await db().from('perfiles').select('id, nombre, apellido, activo, preferencias_notificaciones');
        if (r.error) r = await db().from('perfiles').select('id, nombre, apellido, activo');
        if (r.error) throw r.error;
        return (r.data || []).filter((p) => p.activo !== false);
    }
    const quiereAviso = (p) => !(p.preferencias_notificaciones && p.preferencias_notificaciones.material === false);

    // Devuelve false si no se pudo avisar (la solicitud ya está guardada; no se revierte).
    async function avisar(destinatarios, titulo, mensaje) {
        const filas = destinatarios.filter(quiereAviso).map((p) => ({ user_id: p.id, titulo, mensaje }));
        if (!filas.length) return true;
        const { error } = await db().from('notificaciones').insert(filas);
        return !error;
    }

    // Mismo aviso, pero lanzando el error si falla: lo usa la cola de envío para reintentar cuando vuelve la conexión.
    async function avisoSolicitudNueva(d) {
        const todos = await perfilesActivos();
        const filas = todos.filter((p) => p.id !== d.yoId).filter(quiereAviso)
            .map((p) => ({ user_id: p.id, titulo: 'Nueva solicitud de material', mensaje: `${d.quien} ha pedido material para ${d.cliente} · ${d.obra}${d.entrega === 'nave' ? ' (entregar en la nave)' : d.entrega === 'obra' ? ' (entregar en la obra)' : ''}.` }));
        if (!filas.length) return;
        const { error } = await db().from('notificaciones').insert(filas);
        if (error) throw error;
    }
    if (window.BomiOffline) window.BomiOffline.registrarGancho('material-aviso', avisoSolicitudNueva);

    // Aviso a quien creó la solicitud (pedido / recibido). No se avisa a uno mismo.
    async function avisarCreador(r, titulo, mensaje) {
        try {
            const yo = window.currentUserProfile && window.currentUserProfile.id;
            const creador = norm(r.created_by);
            if (!creador) return true;
            const todos = await perfilesActivos();
            const dest = todos.filter((p) => p.id !== yo && norm(nombrePerfil(p)) === creador);
            return await avisar(dest, titulo, mensaje);
        } catch (ex) { return false; }
    }
    const avisarPedido = (r, quien) => avisarCreador(r, 'Material pedido', `${quien} ha marcado como pedido el material de ${r.cliente} · ${r.obra}${entregaDe(r) ? ' (' + entregaTexto(r).toLowerCase() + ')' : ''}.`);
    const avisarRecibido = (r, quien) => avisarCreador(r, 'Material recibido', `${quien} ha marcado como recibido el material de ${r.cliente} · ${r.obra}.`);

    // ---------- Búsqueda ----------
    const texto = (r) => [r.created_by, r.cliente, r.obra, r.direccion, r.localidad, r.estado, pedidoPor(r), entregaDe(r) && ENTREGAS[entregaDe(r)].corto, r.notas, estadoDe(r), window.BomiPedidos ? window.BomiPedidos.texto(r.cliente, r.obra) : ''].concat((r.materiales_pedidos || []).map((p) => p.proveedor))
        .concat(lineasDe(r).flatMap((l) => [l.material, l.referencia])).join(' ');
    // ---------- Preferencia: todas / las pedidas por mí (se guarda en el usuario; por defecto, las mías) ----------
    const CLAVE_LOCAL = 'bomi_materiales_solo_mias';
    const yoPerfil = () => window.currentUserProfile || {};
    function leerSoloMias() {
        const pref = yoPerfil().ui_preferencias;
        if (pref && pref.materiales_solo_mias !== undefined) return !!pref.materiales_solo_mias;
        try { const v = localStorage.getItem(CLAVE_LOCAL); return v === null ? true : v === '1'; } catch (e) { return true; }
    }
    async function guardarSoloMias(v) {
        const p = yoPerfil();
        p.ui_preferencias = { ...(p.ui_preferencias || {}), materiales_solo_mias: v };
        try { localStorage.setItem(CLAVE_LOCAL, v ? '1' : '0'); } catch (e) { /* sin almacenamiento local */ }
        try { await db().from('perfiles').update({ ui_preferencias: p.ui_preferencias }).eq('id', p.id); } catch (e) { /* queda en el dispositivo */ }
    }
    const esMia = (r) => !!r.created_by && norm(r.created_by) === norm(nombrePerfil(yoPerfil()));
    function pintarInterruptor() {
        const mias = leerSoloMias();
        document.querySelectorAll('#view-materiales [data-filtro]').forEach((b) => {
            const act = (b.dataset.filtro === 'mias') === mias;
            b.className = 'flex-1 py-2 rounded-full text-sm font-medium transition-colors ' + (act ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300');
            b.setAttribute('aria-pressed', act ? 'true' : 'false');
        });
    }

    function filtrar() {
        const base = leerSoloMias() ? solicitudes.filter(esMia) : solicitudes;
        const tokens = norm(busqueda).split(' ').filter(Boolean);
        if (!tokens.length) return base;
        return base.filter((r) => { const t = norm(texto(r)); return tokens.every((k) => t.includes(k)); });
    }

    // ---------- Lista ----------
    const spinner = '<div class="text-center p-4"><span class="material-symbols-outlined animate-spin text-blue-600 text-3xl">sync</span></div>';
    const aviso = (txt) => `<p class="text-slate-500 text-center mt-8 bg-slate-100 dark:bg-zinc-800 p-4 rounded-2xl">${esc(txt)}</p>`;
    const btnAccion = (accion, id, icono, etiqueta, clase = BTN_ICON) =>
        `<button type="button" data-accion="${accion}" data-id="${esc(id)}" aria-label="${esc(etiqueta)}" title="${esc(etiqueta)}" class="${clase}"><span class="material-symbols-outlined text-[20px]">${icono}</span></button>`;

    function direccionHtml(dir, loc) {
        const txt = [dir, loc].filter(Boolean).join(', ');
        if (!txt) return '';
        return `<a href="${esc(mapsHref(dir, loc))}" target="_blank" rel="noopener noreferrer" class="inline-flex items-start gap-1 text-sm text-blue-600 dark:text-blue-400 hover:underline"><span class="material-symbols-outlined text-[16px] mt-0.5">location_on</span><span>${esc(txt)}</span></a>`;
    }

    const estadoHtml = (r) => { const e = estadoDe(r); return `<span class="text-xs font-semibold px-2.5 py-0.5 rounded-full ${ESTADOS[e].cls}">${e}</span>`; };

    function autoriaHtml(r, enLista) {
        const l = [`Solicitado por <strong>${esc(r.created_by || 'desconocido')}</strong> · ${esc(fechaHora(r.created_at))}`];
        const peds = pedidosDe(r);
        if (peds.length) {
            if (enLista) l.push(`Pedido a <strong>${esc([...new Set(peds.map((p) => p.proveedor))].join(', '))}</strong>`);
            if (modificado(r)) l.push(`Modificado por <strong>${esc(r.updated_by || 'desconocido')}</strong> · ${esc(fechaHora(r.updated_at))}`);
            return l.map((x) => `<p class="text-xs text-slate-500">${x}</p>`).join('');
        }
        if (esPedido(r)) l.push(`Pedido por <strong>${esc(pedidoPor(r) || 'desconocido')}</strong>${pedidoEn(r) ? ' · ' + esc(fechaHora(pedidoEn(r))) : ''}`);
        if (esRecibido(r)) l.push(`Recibido por <strong>${esc(recibidoPor(r) || 'desconocido')}</strong>${recibidoEn(r) ? ' · ' + esc(fechaHora(recibidoEn(r))) : ''}`);
        if (modificado(r) && !((esPedido(r) || esRecibido(r)) && !(r.pedido_por || r.recibido_por))) l.push(`Modificado por <strong>${esc(r.updated_by || 'desconocido')}</strong> · ${esc(fechaHora(r.updated_at))}`);
        return l.map((x) => `<p class="text-xs text-slate-500">${x}</p>`).join('');
    }

    function htmlSolicitud(r) {
        const ls = lineasDe(r);
        const muestra = ls.slice(0, 3).map((l) => `<li class="break-words"><strong>${esc(cant(l.cantidad))}</strong> × ${esc(l.material)}${l.referencia ? ` <span class="text-slate-500">(${esc(l.referencia)})</span>` : ''}</li>`).join('');
        return `
        <article class="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-sm p-4 flex flex-col gap-3">
            <div class="flex justify-between items-start gap-2">
                <div class="min-w-0 flex flex-col gap-1">
                    <div class="flex items-center gap-2 flex-wrap"><h3 class="font-bold text-base break-words">${esc(r.cliente || 'Sin cliente')}</h3>${estadoHtml(r)}${entregaChip(r)}</div>
                    <p class="text-sm font-semibold flex items-center gap-1 text-slate-700 dark:text-slate-200"><span class="material-symbols-outlined text-[18px] text-blue-600 dark:text-blue-400">construction</span><span class="break-words">${esc(r.obra || 'Sin obra')}</span></p>
                    ${direccionHtml(r.direccion, r.localidad)}
                </div>
                <div class="flex gap-1 shrink-0 flex-wrap justify-end">
                    ${btnAccion('ver', r.id, 'visibility', 'Ver solicitud')}
                    ${btnAccion('editar', r.id, 'edit', 'Editar solicitud')}
                    ${btnAccion('eliminar', r.id, 'delete', 'Eliminar solicitud', BTN_DANGER)}
                </div>
            </div>
            ${notasTxt(r) ? `<p class="text-sm text-slate-700 dark:text-slate-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2 flex gap-2"><span class="material-symbols-outlined text-[18px] text-amber-600 dark:text-amber-400 shrink-0">sticky_note_2</span><span class="min-w-0 break-words line-clamp-2">${esc(notasTxt(r))}</span></p>` : ''}
            ${ls.length ? `<ul class="text-sm list-disc pl-5 flex flex-col gap-0.5">${muestra}${ls.length > 3 ? `<li class="list-none -ml-5 text-xs text-slate-500">y ${ls.length - 3} más...</li>` : ''}</ul>` : '<p class="text-sm text-slate-500">Sin líneas.</p>'}
            <div class="flex flex-col">${autoriaHtml(r, true)}</div>
        </article>`;
    }

    function pintarLista() {
        const cont = document.getElementById('materiales-lista');
        const badge = document.getElementById('materiales-count');
        if (!cont) return;
        const lista = filtrar();
        if (badge) badge.textContent = `${lista.length} ${lista.length === 1 ? 'solicitud' : 'solicitudes'}`;
        pintarInterruptor();
        const mias = leerSoloMias();
        if (!solicitudes.length) { cont.innerHTML = aviso('Aún no hay solicitudes. Pulsa + para pedir material.'); return; }
        if (!lista.length) { cont.innerHTML = aviso(mias && !busqueda.trim() ? 'No has pedido material todavía. Pulsa + para pedirlo o cambia a "Todas las solicitudes".' : 'No se encontraron resultados.'); return; }
        cont.innerHTML = lista.map(htmlSolicitud).join('');
    }

    // ---------- Carga ----------
    async function cargar() {
        const cont = document.getElementById('materiales-lista');
        if (cont && !solicitudes.length) cont.innerHTML = spinner;
        if (window.BomiPedidos) window.BomiPedidos.cargar();
        const btnCat = document.getElementById('btn-mat-catalogo');
        if (btnCat) btnCat.style.display = esAdmin() ? '' : 'none';
        const btnProv = document.getElementById('btn-mat-proveedores');
        const [res, sonda, sondaNotas] = await Promise.all([
            leerSol((c) => db().from('materiales_solicitudes').select(c).order('created_at', { ascending: false }).limit(LIMITE)),
            db().from('materiales_solicitudes').select('id, entrega').limit(1),
            db().from('materiales_solicitudes').select('id, notas').limit(1),
            cargarCatalogo().catch(() => {}),
        ]);
        anotarSonda(sonda);
        anotarSondaNotas(sondaNotas);
        if (btnProv) btnProv.style.display = esAdmin() && conProveedores ? '' : 'none';
        if (conProveedores) cargarProveedores().catch(() => {});
        if (res.error) {
            if (cont) cont.innerHTML = `<div class="text-center mt-6 flex flex-col items-center gap-3"><p class="text-red-500">Error al cargar los materiales: ${esc(res.error.message)}</p><button type="button" data-accion="reintentar" class="text-sm bg-slate-200 dark:bg-zinc-800 px-4 py-2 rounded-full font-medium">Reintentar</button></div>`;
            return;
        }
        solicitudes = await conFijados(res.data || []);
        pintarLista();
        window.dispatchEvent(new CustomEvent('bomiRegistrosCambiados', { detail: { tipo: 'materiales' } }));
    }

    // ¿Existe ya la columna «entrega»? Si la consulta falla por red se deja lo que se supiera.
    let entregaComprobada = false;
    function anotarSonda(sonda) {
        if (!sonda) return;
        if (!sonda.error) { conEntrega = true; entregaComprobada = true; }
        else if (!(window.BomiOffline && window.BomiOffline.esRed(sonda.error))) { conEntrega = false; entregaComprobada = true; }
        else return;
        try { localStorage.setItem('bomi_mat_entrega', conEntrega ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
    }
    let notasComprobadas = false;
    function anotarSondaNotas(sonda) {
        if (!sonda) return;
        if (!sonda.error) { conNotas = true; notasComprobadas = true; }
        else if (!(window.BomiOffline && window.BomiOffline.esRed(sonda.error))) { conNotas = false; notasComprobadas = true; }
        else return;
        try { localStorage.setItem('bomi_mat_notas', conNotas ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
    }
    async function comprobarEntrega() {
        if (!entregaComprobada) { try { anotarSonda(await db().from('materiales_solicitudes').select('id, entrega').limit(1)); } catch (e) { /* sin conexión */ } }
        if (!notasComprobadas) { try { anotarSondaNotas(await db().from('materiales_solicitudes').select('id, notas').limit(1)); } catch (e) { /* sin conexión */ } }
    }

    // Supabase devuelve como máximo 1000 filas por consulta: se lee por páginas para traer el catálogo completo.
    async function leerTodo(tabla, columnas) {
        const todo = [];
        for (let desde = 0; ; desde += 1000) {
            const { data, error } = await db().from(tabla).select(columnas).order('id', { ascending: true }).range(desde, desde + 999);
            if (error) throw error;
            todo.push(...(data || []));
            if (!data || data.length < 1000) break;
        }
        return todo;
    }
    async function cargarCatalogo() {
        const data = await leerTodo('materiales_catalogo', 'id, nombre_material, referencia');
        catalogo = (data || []).slice().sort((a, b) => String(a.nombre_material).localeCompare(String(b.nombre_material), 'es', { sensitivity: 'base' }));
        claveCat = new Map();
        catalogo.forEach((m) => { claveCat.set(norm(claveDe(m)), m); });
        const dl = document.getElementById('mat-productos-dl');
        if (dl) dl.innerHTML = catalogo.map((m) => `<option value="${esc(claveDe(m))}"></option>`).join('');
        if (document.getElementById('modal-mat-catalogo')?.classList.contains('flex')) pintarCatalogo();
    }
    async function cargarProveedores() {
        const { data, error } = await db().from('proveedores').select('id, nombre');
        if (error) throw error;
        proveedores = (data || []).slice().sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { sensitivity: 'base' }));
        const dl = document.getElementById('mat-proveedores-dl');
        if (dl) dl.innerHTML = proveedores.map((p) => `<option value="${esc(p.nombre)}"></option>`).join('');
        if (document.getElementById('modal-mat-proveedores')?.classList.contains('flex')) pintarProveedores();
    }
    const claveDe = (m) => m.referencia ? `${m.nombre_material} · ${m.referencia}` : m.nombre_material;

    async function cargarClientes() {
        const { data, error } = await db().from('clientes').select('id, nombre, nombre_cliente, obras ( id, nombre, direccion, localidad )');
        if (error) throw error;
        clientes = (data || []).map((c) => ({
            id: c.id,
            nombre: String(c.nombre_cliente || c.nombre || '').trim(),
            obras: (c.obras || []).map((o) => ({ id: o.id, nombre: String(o.nombre || '').trim(), direccion: o.direccion || '', localidad: o.localidad || '' })),
        })).filter((c) => c.nombre).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
        clientesViejos = false;
    }
    const clientePorNombre = (n) => { const k = norm(n); return k ? clientes.find((c) => norm(c.nombre) === k) : undefined; };

    // ---------- Formulario ----------
    function htmlLinea(l) {
        return `
        <div class="m-linea grid grid-cols-[4.5rem_1fr_auto] gap-2 items-start" data-linea data-pedido="${esc(l?.pedido_id || '')}">
            <input type="number" inputmode="decimal" min="0" step="any" data-campo="cantidad" aria-label="Unidades" placeholder="Uds." value="${esc(l?.cantidad ?? '')}" class="${INPUT} !px-2">
            <div class="flex flex-col gap-2 min-w-0">
                <input type="text" list="mat-productos-dl" autocomplete="off" data-campo="material" aria-label="Producto" placeholder="Producto (escribe o elige)" value="${esc(l?.material ?? '')}" class="${INPUT}">
                <input type="text" autocomplete="off" data-campo="referencia" aria-label="Referencia" placeholder="Referencia (opcional)" value="${esc(l?.referencia ?? '')}" class="${INPUT}">
                ${l && l.pedido_id && l._prov ? `<span class="text-xs text-green-700 dark:text-green-300 flex items-center gap-1"><span class="material-symbols-outlined text-[14px]">storefront</span>Pedido a ${esc(l._prov)}</span>` : ''}
            </div>
            <button type="button" data-accion="quitar-linea" aria-label="Quitar línea" title="Quitar línea" class="${BTN_DANGER} mt-1"><span class="material-symbols-outlined text-[20px]">close</span></button>
        </div>`;
    }

    function htmlFormulario(r) {
        const pmap = new Map(r ? pedidosDe(r).map((p) => [p.id, p.proveedor]) : []);
        const ls = r ? lineasDe(r).map((l) => ({ ...l, _prov: pmap.get(l.pedido_id) || '' })) : [];
        return `
            <div class="flex flex-col gap-1">
                <label for="m-cliente" class="text-xs font-medium">Cliente</label>
                <input id="m-cliente" type="text" required autocomplete="off" value="${esc(r?.cliente)}" placeholder="Elige uno existente o escribe uno nuevo" class="${INPUT}">
            </div>
            <div class="flex flex-col gap-1">
                <label for="m-obra" class="text-xs font-medium">Obra</label>
                <input id="m-obra" type="text" autocomplete="off" value="${esc(r?.obra)}" placeholder="Elige o escribe una (si la dejas vacía, se usa la dirección)" class="${INPUT}">
            </div>
            <div class="flex flex-col sm:flex-row gap-3">
                <div class="flex flex-col gap-1 flex-1 min-w-0"><label for="m-direccion" class="text-xs font-medium">Dirección</label><input id="m-direccion" type="text" autocomplete="off" placeholder="Busca la obra por dirección" value="${esc(r?.direccion)}" class="${INPUT} read-only:opacity-70"></div>
                <div class="flex flex-col gap-1 flex-1 min-w-0"><label for="m-localidad" class="text-xs font-medium">Localidad</label><input id="m-localidad" type="text" autocomplete="off" value="${esc(r?.localidad)}" class="${INPUT} read-only:opacity-70"></div>
            </div>
            <p id="m-hint" class="hidden text-xs text-slate-500 bg-slate-100 dark:bg-zinc-800 rounded-xl p-3"></p>
            ${conEntrega ? htmlSelectorEntrega(entregaDe(r)) : ''}
            ${conNotas ? `<div class="flex flex-col gap-1">
                <div class="flex justify-between items-center gap-2">
                    <label for="m-notas" class="text-xs font-medium">Notas <span class="text-slate-500 font-normal">(opcional)</span></label>
                    <button type="button" id="m-dictar" data-accion="dictar" class="${BTN_SEC} !py-1 !px-3 text-xs"><span class="material-symbols-outlined text-[16px]">mic</span> <span id="m-dictar-txt">Dictar</span></button>
                </div>
                <textarea id="m-notas" rows="3" class="${INPUT}" placeholder="Información extra para quien pide o entrega el material (escribe o dicta)...">${esc(r?.notas)}</textarea>
                <p id="m-dictado-aviso" class="hidden text-xs text-slate-500"></p>
            </div>` : ''}
            <div class="flex flex-col gap-2">
                <span class="text-xs font-medium">Material solicitado</span>
                <div id="m-lineas" class="flex flex-col gap-3">${(ls.length ? ls : [null]).map(htmlLinea).join('')}</div>
                <button type="button" data-accion="añadir-linea" class="${BTN_SEC} self-start"><span class="material-symbols-outlined text-[18px]">add</span> Añadir línea</button>
            </div>
            <p id="m-error" class="hidden text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-xl p-3" role="alert"></p>
            <div class="flex justify-end gap-3">
                <button type="button" data-accion="cerrar" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cancelar</button>
                <button type="submit" id="m-guardar" class="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-6 py-2 rounded-full font-medium">Guardar</button>
            </div>`;
    }

    // Selector grande de dónde se entrega: dos botones tipo pestaña. Obligatorio, sin opción marcada de entrada.
    function htmlBotonEntrega(k, activo) {
        const e = ENTREGAS[k];
        const cls = activo ? e.on : 'bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-slate-200';
        return `<button type="button" data-accion="entrega" data-entrega="${k}" role="radio" aria-checked="${activo ? 'true' : 'false'}"
            class="flex flex-col items-center justify-center gap-1 min-h-[5.5rem] rounded-2xl border-2 px-2 py-3 transition-colors ${cls}">
            <span class="material-symbols-outlined text-[32px] shrink-0">${e.icono}</span>
            <span class="text-base font-bold leading-tight">${k === 'obra' ? 'Obra' : 'Nave'}</span>
            <span class="text-[11px] leading-tight ${activo ? 'opacity-90' : 'text-slate-500 dark:text-slate-400'}">${e.sub}</span>
        </button>`;
    }
    function htmlSelectorEntrega(actualEnt) {
        return `<div class="flex flex-col gap-2" id="m-entrega-box">
            <span class="text-sm font-bold flex items-center gap-1"><span class="material-symbols-outlined text-[20px] text-blue-600 dark:text-blue-400 shrink-0">local_shipping</span>¿Dónde se entrega el material?</span>
            <input type="hidden" id="m-entrega" value="${esc(actualEnt || '')}">
            <div role="radiogroup" aria-label="Dónde se entrega el material" class="grid grid-cols-2 gap-3" id="m-entrega-botones">${['obra', 'nave'].map((k) => htmlBotonEntrega(k, actualEnt === k)).join('')}</div>
        </div>`;
    }
    function elegirEntrega(k) {
        const inp = document.getElementById('m-entrega');
        const cont = document.getElementById('m-entrega-botones');
        if (!inp || !cont || !ENTREGAS[k]) return;
        inp.value = k;
        cont.innerHTML = ['obra', 'nave'].map((x) => htmlBotonEntrega(x, x === k)).join('');
        cont.classList.remove('ring-2', 'ring-red-500', 'rounded-2xl', 'ring-offset-2');
        const err = document.getElementById('m-error');
        if (err && err.dataset.entrega === '1') { err.classList.add('hidden'); err.dataset.entrega = ''; }
    }

    function actualizarDatalists() {
        const dlc = document.getElementById('mat-clientes-dl');
        if (dlc) dlc.innerHTML = clientes.map((c) => `<option value="${esc(c.nombre)}"></option>`).join('');
        const dlo = document.getElementById('mat-obras-dl');
        if (!dlo) return;
        const cli = clientePorNombre(val('m-cliente'));
        const obras = cli ? cli.obras : (val('m-cliente') ? [] : clientes.flatMap((c) => c.obras));
        const vistos = new Set();
        dlo.innerHTML = obras.filter((o) => { const k = norm(o.nombre); if (vistos.has(k)) return false; vistos.add(k); return true; })
            .map((o) => `<option value="${esc(o.nombre)}"></option>`).join('');
    }

    let obraAutorrellena = false;
    function sincronizar(origen) {
        const inCli = document.getElementById('m-cliente');
        const inObra = document.getElementById('m-obra');
        const inDir = document.getElementById('m-direccion');
        const inLoc = document.getElementById('m-localidad');
        const hint = document.getElementById('m-hint');
        if (!inCli) return;
        let cli = clientePorNombre(inCli.value);
        const obraTxt = inObra.value;
        let obra = null;
        let obraAmbigua = false;
        if (cli) obra = cli.obras.find((o) => norm(o.nombre) === norm(obraTxt)) || null;
        else if (!norm(inCli.value) && norm(obraTxt)) {
            const coinc = clientes.flatMap((c) => c.obras.filter((o) => norm(o.nombre) === norm(obraTxt)).map((o) => ({ c, o })));
            if (coinc.length === 1 && origen === 'obra') { cli = coinc[0].c; obra = coinc[0].o; inCli.value = cli.nombre; }
            else if (coinc.length > 1 && origen === 'obra') obraAmbigua = true;
        }
        if (obra) {
            inDir.value = obra.direccion; inLoc.value = obra.localidad;
            inDir.readOnly = true; inLoc.readOnly = true;
            obraAutorrellena = true;
        } else {
            if (obraAutorrellena) { inDir.value = ''; inLoc.value = ''; obraAutorrellena = false; }
            inDir.readOnly = false; inLoc.readOnly = false;
        }
        if (origen === 'cliente' || (origen === 'obra' && cli)) actualizarDatalists();

        let msg = '';
        if (obraAmbigua) msg = 'Hay varias obras con ese nombre en distintos clientes: elige primero el cliente.';
        else if (norm(inCli.value) && !cli) msg = `«${inCli.value.trim()}» es un cliente nuevo: se creará junto con esta obra. Rellena dirección y localidad.`;
        else if (cli && norm(obraTxt) && !obra) msg = `Obra nueva en «${cli.nombre}»: se creará con esta dirección y localidad.`;
        else if (cli && obra) msg = `Obra existente de «${cli.nombre}»: se usan su dirección y localidad.`;
        if (hint) { hint.textContent = msg; hint.classList.toggle('hidden', !msg); }
    }

    // Al elegir un producto de la lista se rellena la referencia (sin pisar una escrita a mano).
    function productoCambiado(inp) {
        const linea = inp.closest('[data-linea]');
        if (!linea) return;
        const ref = linea.querySelector('[data-campo=referencia]');
        const hallado = claveCat.get(norm(inp.value));
        if (hallado) {
            inp.value = hallado.nombre_material;
            if (hallado.referencia) { ref.value = hallado.referencia; ref.dataset.auto = '1'; }
            else if (ref.dataset.auto === '1') { ref.value = ''; ref.dataset.auto = ''; }
            return;
        }
        // Nombre exacto que solo existe una vez en el catálogo.
        const mismos = catalogo.filter((m) => norm(m.nombre_material) === norm(inp.value));
        if (mismos.length === 1 && mismos[0].referencia && !ref.value.trim()) { ref.value = mismos[0].referencia; ref.dataset.auto = '1'; }
        else if (ref.dataset.auto === '1' && !mismos.length) { ref.value = ''; ref.dataset.auto = ''; }
    }

    function leerLineas() {
        return [...document.querySelectorAll('#m-lineas [data-linea]')].map((l) => ({
            cantidad: l.querySelector('[data-campo=cantidad]').value.trim(),
            material: l.querySelector('[data-campo=material]').value.trim(),
            referencia: l.querySelector('[data-campo=referencia]').value.trim(),
            pedido_id: l.dataset.pedido || null,
        })).filter((l) => l.cantidad || l.material || l.referencia);
    }

    // ---------- Modales ----------
    function mostrar(id, titulo) {
        if (titulo) document.getElementById(id + '-titulo').textContent = titulo;
        const m = document.getElementById(id);
        m.classList.remove('hidden');
        m.classList.add('flex');
    }
    function ocultar(id) {
        const m = document.getElementById(id);
        if (!m) return;
        m.classList.add('hidden');
        m.classList.remove('flex');
    }
    function cerrarModal() { pararDictado(); ocultar('modal-materiales'); modo = null; actual = null; obraAutorrellena = false; }

    // ---------- Dictado de las notas (igual que en Partes) ----------
    function soporteDictado() { return window.SpeechRecognition || window.webkitSpeechRecognition; }
    function pintarDictado() {
        const t = document.getElementById('m-dictar-txt');
        const b = document.getElementById('m-dictar');
        if (!t || !b) return;
        t.textContent = escuchando ? 'Parar' : 'Dictar';
        b.classList.toggle('animate-pulse', escuchando);
        const ic = b.querySelector('.material-symbols-outlined');
        if (ic) ic.textContent = escuchando ? 'stop_circle' : 'mic';
    }
    function pararDictado() {
        if (reconocimiento) { try { reconocimiento.onend = null; reconocimiento.stop(); } catch (e) { /* ya parado */ } }
        reconocimiento = null; escuchando = false; pintarDictado();
    }
    function avisoDictado(txt) {
        const p = document.getElementById('m-dictado-aviso');
        if (!p) return;
        p.textContent = txt || '';
        p.classList.toggle('hidden', !txt);
    }
    function alternarDictado() {
        const SR = soporteDictado();
        if (!SR) { avisoDictado('Tu navegador no permite dictar por voz. Usa el micrófono del teclado del móvil.'); return; }
        if (escuchando) { pararDictado(); return; }
        avisoDictado('');
        const rec = new SR();
        rec.lang = 'es-ES'; rec.continuous = true; rec.interimResults = false;
        rec.onresult = (ev) => {
            const area = document.getElementById('m-notas');
            if (!area) return;
            let nuevo = '';
            for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) nuevo += ev.results[i][0].transcript + ' ';
            nuevo = nuevo.trim();
            if (!nuevo) return;
            const previo = area.value.trimEnd();
            if (!previo || /[.!?]$/.test(previo)) nuevo = nuevo.charAt(0).toUpperCase() + nuevo.slice(1);
            area.value = (previo ? previo + ' ' : '') + nuevo;
        };
        rec.onerror = (ev) => {
            if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') avisoDictado('No hay permiso para usar el micrófono. Actívalo en los ajustes del navegador.');
            else if (ev.error === 'no-speech') avisoDictado('No se oyó nada. Inténtalo de nuevo.');
            else if (ev.error === 'network') avisoDictado('El dictado necesita conexión. Puedes usar el micrófono del teclado del móvil.');
            else if (ev.error !== 'aborted') avisoDictado('No se pudo dictar (' + ev.error + ').');
            pararDictado();
        };
        rec.onend = () => { reconocimiento = null; escuchando = false; pintarDictado(); };
        reconocimiento = rec;
        try { rec.start(); escuchando = true; pintarDictado(); } catch (e) { avisoDictado('No se pudo iniciar el micrófono.'); reconocimiento = null; }
    }

    // Al pulsar + la ventana sale AL MOMENTO (con «Cargando…» si hace falta) y nunca se queda esperando a la red
    // (igual que en Partes): lo ya cargado se usa y se refresca por detrás; lo que falta se espera como mucho
    // ESPERA_MAX y, si no llega, se abre igual (sin conexión también) y las sugerencias se completan al llegar.
    const ESPERA_MAX = 5000;
    let apertura = 0;        // cada apertura tiene su número: si se cierra o se abre otra, la anterior se abandona
    let abriendo = 0;        // número de la apertura que está cargando (0 = ninguna)
    const conTope = (pr, ms) => Promise.race([pr, new Promise((r) => setTimeout(r, ms))]);
    const suave = (pr) => pr.then((v) => ({ v }), (e) => ({ e }));   // no rechaza: devuelve { v } o { e }
    function htmlCargando() {
        return `${spinner}<p class="text-center text-sm text-slate-500 -mt-2">Cargando…</p>
            <div class="flex justify-end"><button type="button" data-accion="cerrar" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cancelar</button></div>`;
    }
    // Devuelve false si no hay que seguir (se cerró, se abrió otra o hubo un fallo que no es de red, ya avisado).
    async function prepararApertura(idModal, idForm, abrir, cerrar, extra) {
        const modalEl = document.getElementById(idModal);
        const visible = () => !!modalEl && !modalEl.classList.contains('hidden');
        if (abriendo && visible()) return false;   // doble toque mientras carga
        const yo = ++apertura;
        abriendo = yo;
        const sigue = () => yo === apertura && visible();
        try {
            modo = 'cargando'; actual = null;   // con modo puesto, Escape y el botón atrás también la cierran
            document.getElementById(idForm).innerHTML = htmlCargando();
            abrir();
            const cli = clientesViejos ? suave(cargarClientes()) : null;
            const esperar = [];
            if (cli && !clientes.length) esperar.push(cli);
            if (extra) esperar.push(suave(extra()));
            if (cli) cli.then(() => { if (sigue() && modo && modo !== 'cargando') actualizarDatalists(); });
            const res = esperar.length ? await conTope(Promise.all(esperar), ESPERA_MAX) : [];
            const esRed = (ex) => !!(window.BomiOffline && window.BomiOffline.esRed(ex));
            const fallo = (res || []).find((r, i) => r && r.e && esperar[i] === cli && !esRed(r.e));
            if (!sigue()) return false;
            if (fallo) { cerrar(); alert('No se pudieron cargar los clientes: ' + mensajeError(fallo.e)); return false; }
            return true;
        } finally { if (abriendo === yo) abriendo = 0; }
    }

    async function abrirFormulario(m, id, datos) {
        const r = id ? solicitudes.find((x) => x.id === id) : null;
        if (m === 'editar' && !r) return;
        const titulo = m === 'nuevo' ? 'Pedir material' : 'Editar solicitud';
        if (!(await prepararApertura('modal-materiales', 'form-materiales', () => mostrar('modal-materiales', titulo), cerrarModal,
            (entregaComprobada && notasComprobadas) ? null : comprobarEntrega))) return;
        modo = m; actual = r; obraAutorrellena = false;
        document.getElementById('form-materiales').innerHTML = htmlFormulario(r);
        mostrar('modal-materiales', m === 'nuevo' ? 'Pedir material' : 'Editar solicitud');
        actualizarDatalists();
        if (!r && datos) { // nueva solicitud con los datos de otro registro (p. ej. una tarea del Diario)
            document.getElementById('m-cliente').value = datos.cliente || '';
            document.getElementById('m-obra').value = datos.obra || '';
            document.getElementById('m-direccion').value = datos.direccion || '';
            document.getElementById('m-localidad').value = datos.localidad || '';
        }
        if (r || datos) {
            const base = r || datos;
            const cli = clientePorNombre(base.cliente);
            const obra = cli && cli.obras.find((o) => norm(o.nombre) === norm(base.obra));
            if (obra) { document.getElementById('m-direccion').readOnly = true; document.getElementById('m-localidad').readOnly = true; obraAutorrellena = true; }
        }
        sincronizar('inicio');
        const bDictar = document.getElementById('m-dictar');
        if (bDictar) bDictar.style.display = soporteDictado() ? '' : 'none';
        document.getElementById(r ? 'm-guardar' : 'm-cliente').focus();
    }

    function tablaLineas(r) {
        const ls = lineasDe(r);
        if (!ls.length) return '<p class="text-sm text-slate-500">Sin líneas.</p>';
        return `<ul class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl">${ls.map((l) => `
            <li class="flex gap-3 p-3 text-sm"><strong class="shrink-0 min-w-[3rem]">${esc(cant(l.cantidad))}</strong><span class="min-w-0 break-words">${esc(l.material)}${l.referencia ? `<span class="block text-xs text-slate-500">Ref.: ${esc(l.referencia)}</span>` : ''}</span></li>`).join('')}</ul>`;
    }

    function bandaEntrega(r) {
        const k = entregaDe(r);
        if (!k) return conEntrega ? '<p class="text-sm text-slate-500 bg-slate-100 dark:bg-zinc-800 rounded-xl p-3 flex items-center gap-2"><span class="material-symbols-outlined text-[20px]">local_shipping</span>Entrega sin indicar</p>' : '';
        const e = ENTREGAS[k];
        return `<div class="flex items-center gap-3 rounded-2xl border-2 p-3 ${e.banda}">
            <span class="material-symbols-outlined text-[32px] shrink-0">${e.icono}</span>
            <div class="min-w-0"><p class="font-bold text-base">${e.largo}</p><p class="text-xs opacity-80">${k === 'obra' ? esc([r.direccion, r.localidad].filter(Boolean).join(', ') || e.sub) : e.sub}</p></div>
        </div>`;
    }

    const BTN_VERDE = 'bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-full font-medium text-sm flex items-center gap-1.5';
    const BTN_AZUL = 'bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-full font-medium text-sm flex items-center gap-1.5';
    const icono = (n) => `<span class="material-symbols-outlined text-[18px]">${n}</span>`;
    function listaLineas(ls) {
        return `<ul class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800">${ls.map((l) => `
            <li class="flex gap-3 py-2 text-sm"><strong class="shrink-0 min-w-[3rem]">${esc(cant(l.cantidad))}</strong><span class="min-w-0 break-words">${esc(l.material)}${l.referencia ? `<span class="block text-xs text-slate-500">Ref.: ${esc(l.referencia)}</span>` : ''}</span></li>`).join('')}</ul>`;
    }
    // Un bloque por proveedor (con su «Recibido») y otro con lo que falta por pedir.
    function bloquesPedido(r) {
        const peds = pedidosDe(r);
        const sin = sinPedirDe(r);
        const bloques = peds.map((p) => {
            const rec = !!p.recibido_at;
            return `<section class="rounded-2xl border-2 ${rec ? 'border-blue-200 dark:border-blue-900' : 'border-green-200 dark:border-green-900'} p-3 flex flex-col gap-2">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <h4 class="font-bold flex items-center gap-1.5 min-w-0"><span class="material-symbols-outlined text-[20px] ${rec ? 'text-blue-600' : 'text-green-600'}">storefront</span><span class="break-words">${esc(p.proveedor)}</span></h4>
                    <span class="text-xs font-semibold px-2.5 py-0.5 rounded-full ${rec ? ESTADOS.Recibido.cls : ESTADOS.Pedido.cls}">${rec ? 'Recibido' : 'Pedido'}</span>
                </div>
                ${listaLineas(lineasDePedido(r, p))}
                <p class="text-xs text-slate-500">Pedido por <strong>${esc(p.pedido_por || 'desconocido')}</strong> · ${esc(fechaHora(p.pedido_at))}</p>
                ${rec ? `<p class="text-xs text-slate-500">Recibido por <strong>${esc(p.recibido_por || 'desconocido')}</strong> · ${esc(fechaHora(p.recibido_at))}</p>` : ''}
                <div class="flex flex-wrap justify-end gap-2">
                    ${rec ? `<button type="button" data-accion="ped-norecibido" data-ped="${esc(p.id)}" class="${BTN_SEC}">${icono('undo')} Quitar recibido</button>`
                        : `<button type="button" data-accion="ped-anular" data-ped="${esc(p.id)}" class="${BTN_SEC}">${icono('undo')} Anular pedido</button>
                           <button type="button" data-accion="ped-recibido" data-ped="${esc(p.id)}" class="${BTN_AZUL}">${icono('task_alt')} Marcar recibido</button>`}
                </div>
            </section>`;
        });
        if (sin.length) bloques.push(`<section class="rounded-2xl border-2 border-dashed border-amber-300 dark:border-amber-800 p-3 flex flex-col gap-2">
                <div class="flex items-center justify-between gap-2"><h4 class="font-bold flex items-center gap-1.5"><span class="material-symbols-outlined text-[20px] text-amber-600">pending</span>${peds.length ? 'Sin pedir todavía' : 'Material'}</h4>
                    <span class="text-xs font-semibold px-2.5 py-0.5 rounded-full ${ESTADOS.Pendiente.cls}">Sin pedir</span></div>
                ${listaLineas(sin)}
                <div class="flex justify-end"><button type="button" data-accion="pedir" data-id="${esc(r.id)}" class="${BTN_VERDE}">${icono('check_circle')} ${peds.length ? 'Pedir lo que falta' : 'Marcar como pedido'}</button></div>
            </section>`);
        if (!bloques.length) return '<p class="text-sm text-slate-500">Sin líneas.</p>';
        return `<div class="flex flex-col gap-3">${bloques.join('')}</div>`;
    }

    // ---------- Pedir a proveedores ----------
    let pedirEstado = null; // { id, provs: [nombre], asign: {lineaId: índice o ''} }
    function abrirPedir(id) {
        const r = solicitudes.find((x) => x.id === id);
        if (!r) return;
        const sin = sinPedirDe(r);
        if (!sin.length) return;
        modo = 'pedir'; actual = r;
        pedirEstado = { id, provs: [''], asign: Object.fromEntries(sin.map((l) => [l.id, '0'])) };
        document.getElementById('form-materiales').innerHTML = `
            <p class="text-sm"><strong>${esc(r.cliente || 'Sin cliente')}</strong> · ${esc(r.obra || 'Sin obra')}</p>
            <div class="flex flex-col gap-2">
                <span class="text-sm font-bold flex items-center gap-1"><span class="material-symbols-outlined text-[20px] text-green-600 shrink-0">storefront</span>¿A quién se ha pedido?</span>
                <div id="m-provs" class="flex flex-col gap-2"></div>
                <button type="button" data-accion="prov-añadir" class="${BTN_SEC} self-start"><span class="material-symbols-outlined text-[18px]">add</span> Pedido a otro suministrador más</button>
                <p class="text-xs text-slate-500">Elige uno de la lista o escribe uno nuevo: se guardará para la próxima vez.</p>
            </div>
            <div class="flex flex-col gap-2">
                <span class="text-sm font-bold">Material y a quién se pidió</span>
                <div id="m-asign" class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl"></div>
                <p class="text-xs text-slate-500">Lo que marques como «No pedir todavía» queda pendiente y la solicitud pasa a «Parcialmente pedido».</p>
            </div>
            <p id="m-error" class="hidden text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-xl p-3" role="alert"></p>
            <div class="flex justify-end gap-3">
                <button type="button" data-accion="volver-ver" data-id="${esc(r.id)}" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cancelar</button>
                <button type="button" id="m-confirmar-pedido" data-accion="confirmar-pedido" class="${BTN_VERDE} !px-6">${icono('check_circle')} Confirmar pedido</button>
            </div>`;
        mostrar('modal-materiales', 'Marcar como pedido');
        pintarProvsPedir();
        pintarAsignPedir();
        document.querySelector('#m-provs input')?.focus();
    }
    function pintarProvsPedir() {
        const e = pedirEstado;
        document.getElementById('m-provs').innerHTML = e.provs.map((n, i) => `
            <div class="flex gap-2 items-center">
                ${e.provs.length > 1 ? `<span class="shrink-0 w-6 h-6 rounded-full bg-green-600 text-white text-xs font-bold flex items-center justify-center">${i + 1}</span>` : ''}
                <input type="text" list="mat-proveedores-dl" autocomplete="off" data-prov="${i}" value="${esc(n)}" placeholder="Suministrador" aria-label="Suministrador ${i + 1}" class="${INPUT}">
                ${e.provs.length > 1 ? `<button type="button" data-accion="prov-quitar" data-i="${i}" aria-label="Quitar suministrador" class="${BTN_DANGER}"><span class="material-symbols-outlined text-[20px]">close</span></button>` : ''}
            </div>`).join('');
    }
    function pintarAsignPedir() {
        const e = pedirEstado;
        const r = solicitudes.find((x) => x.id === e.id);
        const nombre = (i) => e.provs[i].trim() || (e.provs.length > 1 ? `Suministrador ${i + 1}` : 'El suministrador');
        document.getElementById('m-asign').innerHTML = sinPedirDe(r).map((l) => `
            <div class="flex flex-col gap-1.5 p-3">
                <p class="text-sm break-words"><strong>${esc(cant(l.cantidad))}</strong> × ${esc(l.material)}${l.referencia ? ` <span class="text-slate-500">(${esc(l.referencia)})</span>` : ''}</p>
                <select data-asign="${esc(l.id)}" aria-label="A quién se pidió" class="${INPUT} !py-2 ${e.asign[l.id] === '' ? 'text-slate-500' : ''}">
                    ${e.provs.map((_, i) => `<option value="${i}" ${e.asign[l.id] === String(i) ? 'selected' : ''}>${e.provs.length > 1 ? (i + 1) + '. ' : ''}${esc(nombre(i))}</option>`).join('')}
                    <option value="" ${e.asign[l.id] === '' ? 'selected' : ''}>No pedir todavía</option>
                </select>
            </div>`).join('');
    }
    function cambioPedir(t) {
        if (!pedirEstado) return;
        if (t.dataset.prov !== undefined) {
            pedirEstado.provs[Number(t.dataset.prov)] = t.value;
            // Se repintan solo los desplegables para no perder el cursor del campo.
            pintarAsignPedir();
        } else if (t.dataset.asign !== undefined) {
            pedirEstado.asign[t.dataset.asign] = t.value;
            t.classList.toggle('text-slate-500', t.value === '');
        }
    }
    function provAñadir() {
        pedirEstado.provs.push('');
        pintarProvsPedir(); pintarAsignPedir();
        const ins = document.querySelectorAll('#m-provs input');
        ins[ins.length - 1].focus();
    }
    function provQuitar(i) {
        const e = pedirEstado;
        e.provs.splice(i, 1);
        for (const k of Object.keys(e.asign)) {
            const v = e.asign[k];
            if (v === '') continue;
            const n = Number(v);
            e.asign[k] = n === i ? '0' : n > i ? String(n - 1) : v;
        }
        pintarProvsPedir(); pintarAsignPedir();
    }
    const unidosY = (xs) => xs.length <= 1 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1];

    // Busca el proveedor por nombre (sin mayúsculas ni acentos) o lo crea.
    async function proveedorPorNombre(nombre) {
        const hallado = proveedores.find((p) => norm(p.nombre) === norm(nombre));
        if (hallado) return hallado;
        const ins = await db().from('proveedores').insert([{ nombre, created_by: nombreUsuario() }]).select('id, nombre');
        if (!ins.error && ins.data && ins.data.length) { proveedores.push(ins.data[0]); return ins.data[0]; }
        await cargarProveedores();
        const otra = proveedores.find((p) => norm(p.nombre) === norm(nombre));
        if (otra) return otra;
        throw ins.error || new Error('No se pudo guardar el suministrador.');
    }

    // Estado guardado en la solicitud (lo usan "Mi día" y versiones antiguas de la app).
    async function guardarEstado(id) {
        const { data } = await leerSol((c) => db().from('materiales_solicitudes').select(c).eq('id', id).limit(1));
        const r = data && data[0];
        if (!r) return null;
        const e = estadoDe(r);
        if (r.estado !== e) await db().from('materiales_solicitudes').update({ estado: e }).eq('id', id);
        return r;
    }

    async function confirmarPedido() {
        const e = pedirEstado;
        const r = solicitudes.find((x) => x.id === e.id);
        const err = document.getElementById('m-error');
        const btn = document.getElementById('m-confirmar-pedido');
        if (!r || guardando) return;
        err.classList.add('hidden');
        const usados = [...new Set(Object.values(e.asign).filter((v) => v !== ''))].map(Number).sort((a, b) => a - b);
        if (!usados.length) return fallo(err, 'Elige a quién se pidió al menos una línea.');
        for (const i of usados) if (!e.provs[i].trim()) return fallo(err, e.provs.length > 1 ? `Escribe el nombre del suministrador ${i + 1}.` : 'Escribe el nombre del suministrador.');
        // Dos casillas con el mismo nombre cuentan como un solo proveedor.
        const grupos = new Map();
        for (const i of usados) {
            const k = norm(e.provs[i]);
            if (!grupos.has(k)) grupos.set(k, { nombre: e.provs[i].trim(), lineas: [] });
            Object.entries(e.asign).forEach(([lid, v]) => { if (v === String(i)) grupos.get(k).lineas.push(lid); });
        }
        guardando = true; btn.disabled = true;
        const quien = nombreUsuario();
        const ahora = new Date().toISOString();
        try {
            const nombres = [];
            for (const g of grupos.values()) {
                const prov = await proveedorPorNombre(g.nombre);
                const pid = window.BomiOffline.uuid();
                await exigir(db().from('materiales_pedidos').insert([{ id: pid, solicitud_id: r.id, proveedor_id: prov.id, proveedor: prov.nombre, pedido_por: quien, pedido_at: ahora }]).select('id'), 'No se pudo guardar el pedido.');
                await exigir(db().from('materiales_solicitud_items').update({ pedido_id: pid }).in('id', g.lineas).select('id'), 'No se pudieron marcar las líneas como pedidas.');
                nombres.push(prov.nombre);
            }
            const nuevo = await guardarEstado(r.id);
            const parcial = nuevo && estadoDe(nuevo) === 'Parcialmente pedido';
            const avisado = await avisarCreador(r, 'Material pedido', `${quien} ha pedido a ${unidosY(nombres)} ${parcial ? 'parte del' : 'el'} material de ${r.cliente} · ${r.obra}${entregaDe(r) ? ' (' + entregaTexto(r).toLowerCase() + ')' : ''}.`);
            cargarProveedores().catch(() => {});
            await cargar();
            abrirVista(r.id);
            if (!avisado) alert('Se marcó como pedido, pero no se pudo avisar a quien creó la solicitud.');
        } catch (ex) {
            fallo(err, mensajeError(ex));
            cargar().catch(() => {});
        } finally { guardando = false; if (btn) btn.disabled = false; }
    }

    // Recibido / quitar recibido / anular un pedido de un proveedor.
    async function accionPedido(pid, tipo) {
        const r = actual;
        const p = r && (r.materiales_pedidos || []).find((x) => x.id === pid);
        const err = document.getElementById('m-error');
        if (!p) return;
        const quien = nombreUsuario();
        try {
            if (tipo === 'anular') {
                if (!(await BomiDialogo.confirmar(`¿Anular lo pedido a «${p.proveedor}»? Esas líneas volverán a «sin pedir».`))) return;
                await exigir(db().from('materiales_solicitud_items').update({ pedido_id: null }).eq('pedido_id', pid).select('id'), 'No se pudieron devolver las líneas a «sin pedir».');
                await exigir(db().from('materiales_pedidos').delete().eq('id', pid).select('id'), 'No se pudo anular el pedido.');
            } else if (tipo === 'recibido') {
                await exigir(db().from('materiales_pedidos').update({ recibido_por: quien, recibido_at: new Date().toISOString() }).eq('id', pid).select('id'), 'No se pudo marcar como recibido.');
            } else {
                await exigir(db().from('materiales_pedidos').update({ recibido_por: null, recibido_at: null }).eq('id', pid).select('id'), 'No se pudo quitar el recibido.');
            }
            await guardarEstado(r.id);
            const avisado = tipo === 'recibido' ? await avisarCreador(r, 'Material recibido', `${quien} ha marcado como recibido lo pedido a ${p.proveedor} de ${r.cliente} · ${r.obra}.`) : true;
            await cargar();
            abrirVista(r.id);
            if (!avisado) alert('Se marcó como recibido, pero no se pudo avisar a quien creó la solicitud.');
        } catch (ex) { if (err) fallo(err, mensajeError(ex)); else alert(mensajeError(ex)); }
    }

    // Tras editar: se borran los pedidos que se han quedado sin líneas y se recalcula el estado.
    async function despuesDeEditar(r, items) {
        const usados = new Set(items.map((it) => it.pedido_id).filter(Boolean));
        const vacios = (r.materiales_pedidos || []).filter((p) => !usados.has(p.id)).map((p) => p.id);
        if (vacios.length) await db().from('materiales_pedidos').delete().in('id', vacios);
        if ((r.materiales_pedidos || []).length) await guardarEstado(r.id);
    }

    function abrirVista(id) {
        const r = solicitudes.find((x) => x.id === id);
        if (!r) return;
        modo = 'ver'; actual = r;
        document.getElementById('form-materiales').innerHTML = `
            <div class="flex flex-col gap-1">
                <div class="flex items-center gap-2 flex-wrap"><h3 class="font-bold text-lg break-words">${esc(r.cliente || 'Sin cliente')}</h3>${estadoHtml(r)}</div>
                <p class="font-semibold flex items-center gap-1"><span class="material-symbols-outlined text-[18px] text-blue-600 dark:text-blue-400">construction</span><span class="break-words">${esc(r.obra || 'Sin obra')}</span></p>
                ${direccionHtml(r.direccion, r.localidad)}
            </div>
            ${bandaEntrega(r)}
            ${notasTxt(r) ? `<div class="flex flex-col gap-1"><span class="text-xs font-medium">Notas</span><p class="text-sm whitespace-pre-wrap break-words bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-3">${esc(notasTxt(r))}</p></div>` : ''}
            ${conProveedores && !esAntigua(r) ? bloquesPedido(r) : `<div class="flex flex-col gap-1"><span class="text-xs font-medium">Material</span>${tablaLineas(r)}</div>`}
            <div class="flex flex-col gap-0.5 border-t border-slate-200 dark:border-zinc-800 pt-3">${autoriaHtml(r)}</div>
            <p id="m-error" class="hidden text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-xl p-3" role="alert"></p>
            <div class="flex flex-wrap justify-end gap-2">
                <button type="button" data-accion="cerrar" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cerrar</button>
                <button type="button" data-accion="compartir" data-id="${esc(r.id)}" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">share</span> Compartir</button>
                <button type="button" data-accion="editar-desde-ver" data-id="${esc(r.id)}" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">edit</span> Editar</button>
                ${conProveedores && !esAntigua(r) ? '' : esRecibido(r)
                    ? `<button type="button" data-accion="norecibido" data-id="${esc(r.id)}" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">undo</span> Quitar recibido</button>`
                    : `<button type="button" data-accion="recibido" data-id="${esc(r.id)}" class="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-full font-medium text-sm flex items-center gap-1.5"><span class="material-symbols-outlined text-[18px]">task_alt</span> Marcar como recibido</button>`}
                ${conProveedores && !esAntigua(r) ? '' : esPedido(r) && !esRecibido(r)
                    ? `<button type="button" data-accion="pendiente" data-id="${esc(r.id)}" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">undo</span> Volver a pendiente</button>`
                    : esRecibido(r) ? '' : `<button type="button" data-accion="pedido" data-id="${esc(r.id)}" class="bg-green-600 hover:bg-green-700 text-white px-5 py-2 rounded-full font-medium text-sm flex items-center gap-1.5"><span class="material-symbols-outlined text-[18px]">check_circle</span> Marcar como pedido</button>`}
            </div>`;
        mostrar('modal-materiales', 'Solicitud de material');
    }

    // ---------- Guardado ----------
    // Decide qué hay que crear (cliente y/o obra nuevos) sin tocar la base de datos: devuelve los pasos a ejecutar.
    function resolverObra(f) {
        const cli = clientePorNombre(f.cliente);
        const obra = cli && cli.obras.find((o) => norm(o.nombre) === norm(f.obra));
        if (obra) return { cliente: cli.nombre, obra: obra.nombre, direccion: obra.direccion, localidad: obra.localidad, creados: false, pasos: [] };
        if (!f.direccion || !f.localidad) throw new Error('Para una obra nueva hay que indicar dirección y localidad.');
        const O = window.BomiOffline;
        const pasos = [];
        let clienteId = cli ? cli.id : null;
        if (!clienteId) {
            clienteId = O.uuid();
            pasos.push({ k: 'insert', tabla: 'clientes', filas: [{ id: clienteId, nombre_cliente: f.cliente, nombre: f.cliente }] });
        }
        pasos.push({ k: 'insert', tabla: 'obras', filas: [{ id: O.uuid(), cliente_id: clienteId, nombre: f.obra, direccion: f.direccion, localidad: f.localidad }] });
        return { cliente: cli ? cli.nombre : f.cliente, obra: f.obra, direccion: f.direccion, localidad: f.localidad, creados: true, pasos };
    }

    async function enviar(e) {
        e.preventDefault();
        if (guardando || (modo !== 'nuevo' && modo !== 'editar')) return;
        const err = document.getElementById('m-error');
        const btn = document.getElementById('m-guardar');
        // Obra vacía: se usa la dirección como nombre de la obra (pedido de Alex, 16/12/2026).
        const f = { cliente: val('m-cliente'), obra: val('m-obra') || val('m-direccion'), direccion: val('m-direccion'), localidad: val('m-localidad') };
        if (!val('m-obra') && f.obra) document.getElementById('m-obra').value = f.obra;
        err.classList.add('hidden');
        if (!f.cliente) return fallo(err, 'Indica el cliente.');
        if (!f.obra) return fallo(err, 'Indica la dirección y la localidad.');
        const entrega = conEntrega && document.getElementById('m-entrega') ? val('m-entrega') : null;
        if (conEntrega && document.getElementById('m-entrega') && !ENTREGAS[entrega]) {
            const cont = document.getElementById('m-entrega-botones');
            if (cont) { cont.classList.add('ring-2', 'ring-red-500', 'rounded-2xl', 'ring-offset-2'); cont.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
            err.dataset.entrega = '1';
            return fallo(err, 'Elige dónde se entrega el material: Obra o Nave.');
        }
        const notas = conNotas && document.getElementById('m-notas') ? val('m-notas') : null;
        pararDictado();
        const lineas = leerLineas();
        if (!lineas.length) return fallo(err, 'Añade al menos un producto.');
        const items = [];
        for (const [i, l] of lineas.entries()) {
            const n = Number(String(l.cantidad).replace(',', '.'));
            if (!l.material) return fallo(err, `Línea ${i + 1}: indica el producto.`);
            if (!l.cantidad || !isFinite(n) || n <= 0) return fallo(err, `Línea ${i + 1}: indica las unidades (un número mayor que 0).`);
            items.push({ cantidad: n, material: l.material, referencia: l.referencia || null, ...(modo === 'editar' && conProveedores && l.pedido_id ? { pedido_id: l.pedido_id } : {}) });
        }
        guardando = true; btn.disabled = true; btn.textContent = 'Guardando...';
        const O = window.BomiOffline;
        const quien = nombreUsuario();
        // PDF con lo que hay escrito (por si no se puede guardar).
        const pdfActual = () => ({
            items: itemsPdf({ cliente: f.cliente, obra: f.obra, direccion: f.direccion, localidad: f.localidad, entrega, notas, estado: 'Pendiente', created_by: quien, created_at: new Date().toISOString(),
                materiales_solicitud_items: items.map((it) => ({ cantidad: it.cantidad, material: it.material, referencia: it.referencia })) }),
            nombre: window.BomiPdf.nombreSeguro(['material', f.cliente, f.obra], 80),
        });
        try {
            const igual = modo === 'editar' && ['cliente', 'obra', 'direccion', 'localidad'].every((k) => norm(f[k]) === norm(actual[k]));
            const datos = igual ? { cliente: actual.cliente, obra: actual.obra, direccion: actual.direccion, localidad: actual.localidad, creados: false, pasos: [] } : resolverObra(f);
            const creados = datos.creados;
            const fila = { cliente: datos.cliente, obra: datos.obra, direccion: datos.direccion, localidad: datos.localidad };
            if (entrega) fila.entrega = entrega;
            if (notas !== null) fila.notas = notas || null;

            if (modo === 'nuevo') {
                // Una solicitud nueva se puede guardar sin conexión: queda en el móvil y se envía sola.
                const solId = O.uuid();
                const pasos = [...datos.pasos,
                    { k: 'insert', tabla: 'materiales_solicitudes', deshacer: true, filas: [{ id: solId, ...fila, estado: 'Pendiente', created_by: quien, updated_by: quien }] },
                    { k: 'insert', tabla: 'materiales_solicitud_items', deshacer: true, filas: items.map((it) => ({ id: O.uuid(), ...it, solicitud_id: solId })) },
                    { k: 'gancho', nombre: 'material-aviso', datos: { cliente: datos.cliente, obra: datos.obra, entrega, quien, yoId: (window.currentUserProfile && window.currentUserProfile.id) || null } }];
                const r = await O.guardar({ tipo: 'material', etiqueta: `Material · ${datos.cliente} · ${datos.obra}`, pasos, clientes: creados, pdf: pdfActual() });
                cerrarModal();
                if (r.estado === 'enviado') {
                    await cargar();
                    if (creados) { clientesViejos = true; window.dispatchEvent(new CustomEvent('clientesActualizados')); }
                }
                return;
            }

            // Editar (requiere conexión): primero lo nuevo, después se sustituye lo antiguo.
            if (datos.pasos.length) await O.correr(datos.pasos);
            const solId = actual.id;
            await exigir(db().from('materiales_solicitudes').update({ ...fila, updated_by: quien, updated_at: new Date().toISOString() }).eq('id', solId).select('id'), 'No se pudo guardar: no tienes permiso o la solicitud ya no existe.');
            const viejos = lineasDe(actual).map((l) => l.id);
            await exigir(db().from('materiales_solicitud_items').insert(items.map((it) => ({ ...it, solicitud_id: solId }))).select('id'), 'No se pudieron guardar las líneas.');
            if (viejos.length) await exigir(db().from('materiales_solicitud_items').delete().in('id', viejos).select('id'), 'No se pudieron sustituir las líneas anteriores.');
            if (conProveedores) await despuesDeEditar(actual, items).catch(() => {});
            cerrarModal();
            await cargar();
            if (creados) { clientesViejos = true; window.dispatchEvent(new CustomEvent('clientesActualizados')); }
        } catch (ex) {
            O.falloConPdf(err, ex, pdfActual, modo === 'editar' && O.esRed(ex) ? 'Los cambios no se han guardado. Vuelve a pulsar Guardar cuando tengas conexión.' : '');
            clientesViejos = true;
        } finally {
            guardando = false; btn.disabled = false; btn.textContent = 'Guardar';
        }
    }

    async function eliminar(id) {
        const r = solicitudes.find((x) => x.id === id);
        if (!r) return;
        if (!(await BomiDialogo.confirmar(`¿Eliminar la solicitud de «${r.cliente || 'sin cliente'} · ${r.obra || 'sin obra'}»? Esta acción no se puede deshacer.`))) return;
        try {
            await exigir(db().from('materiales_solicitudes').delete().eq('id', id).select('id'), 'No se pudo eliminar: no tienes permiso o la solicitud ya no existe.');
            await cargar();
        } catch (ex) { alert('No se pudo eliminar: ' + mensajeError(ex)); cargar(); }
    }

    // Marca como pedido guardando quién y cuándo. Si la BD aún no tiene las columnas pedido_por/pedido_at,
    // se guarda el estado y se registra a la persona en "modificado por".
    // tipo: 'pedido' | 'pendiente' | 'recibido' | 'norecibido'
    async function cambiarEstado(id, tipo) {
        const r = solicitudes.find((x) => x.id === id);
        if (!r) return;
        const err = document.getElementById('m-error');
        const quien = nombreUsuario();
        const ahora = new Date().toISOString();
        const sinRecibido = { recibido_por: null, recibido_at: null };
        let completo;
        if (tipo === 'pedido') completo = { estado: 'Pedido', pedido_por: quien, pedido_at: ahora, ...sinRecibido };
        else if (tipo === 'recibido') completo = { estado: 'Recibido', recibido_por: quien, recibido_at: ahora };
        else if (tipo === 'norecibido') completo = { estado: r.pedido_por ? 'Pedido' : 'Pendiente', ...sinRecibido };
        else completo = { estado: 'Pendiente', pedido_por: null, pedido_at: null, ...sinRecibido };
        const msg = 'No se pudo actualizar: no tienes permiso o la solicitud ya no existe.';
        try {
            try {
                await exigir(db().from('materiales_solicitudes').update(completo).eq('id', id).select('id'), msg);
            } catch (ex) {
                if (!columnaFalta(ex)) throw ex;
                await exigir(db().from('materiales_solicitudes').update({ estado: completo.estado, updated_by: quien, updated_at: ahora }).eq('id', id).select('id'), msg);
            }
            const avisado = tipo === 'pedido' ? await avisarPedido(r, quien) : tipo === 'recibido' ? await avisarRecibido(r, quien) : true;
            await cargar();
            abrirVista(id);
            if (!avisado) alert(`Se marcó como ${tipo === 'recibido' ? 'recibido' : 'pedido'}, pero no se pudo avisar a quien creó la solicitud.`);
        } catch (ex) { if (err) fallo(err, mensajeError(ex)); else alert(mensajeError(ex)); }
    }

    // Contenido del PDF de la solicitud (lo dibuja BomiPdf)
    function itemsPdf(r) {
        const peds = pedidosDe(r);
        const pmap = new Map(peds.map((p) => [p.id, p]));
        const ped = peds.length ? estadoDe(r) : esPedido(r) ? `Pedido por ${pedidoPor(r) || 'desconocido'}${pedidoEn(r) ? ' · ' + fechaHora(pedidoEn(r)) : ''}` : 'Pendiente de pedir';
        const tabla = peds.length
            ? { t: 'table', cols: [{ title: 'Uds.', w: 1, align: 'right' }, { title: 'Producto', w: 4.5 }, { title: 'Referencia', w: 2 }, { title: 'Proveedor', w: 2.5 }],
                rows: lineasDe(r).map((l) => { const p = pmap.get(l.pedido_id); return [cant(l.cantidad), l.material, l.referencia || '', p ? p.proveedor + (p.recibido_at ? ' (recibido)' : '') : 'Sin pedir']; }) }
            : { t: 'table', cols: [{ title: 'Uds.', w: 1, align: 'right' }, { title: 'Producto', w: 5 }, { title: 'Referencia', w: 2.5 }], rows: lineasDe(r).map((l) => [cant(l.cantidad), l.material, l.referencia || '']) };
        const notaPeds = peds.map((p) => `\nPedido a ${p.proveedor} por ${p.pedido_por || 'desconocido'} · ${fechaHora(p.pedido_at)}` + (p.recibido_at ? ` · recibido por ${p.recibido_por || 'desconocido'} · ${fechaHora(p.recibido_at)}` : '')).join('');
        return [
            { t: 'title', text: 'Solicitud de material', sub: ped },
            { t: 'kv', label: 'Cliente', value: r.cliente },
            { t: 'kv', label: 'Obra', value: r.obra },
            { t: 'kv', label: 'Dirección', value: r.direccion || '—' },
            { t: 'kv', label: 'Localidad', value: r.localidad || '—' },
            ...(entregaDe(r) ? [{ t: 'kv', label: 'Entrega', value: entregaDe(r) === 'nave' ? 'EN LA NAVE (almacén de la empresa)' : 'EN LA OBRA (' + ([r.direccion, r.localidad].filter(Boolean).join(', ') || 'dirección de la obra') + ')' }] : []),
            ...(notasTxt(r) ? [{ t: 'kv', label: 'Notas', value: notasTxt(r) }] : []),
            { t: 'space', h: 8 },
            tabla,
            { t: 'note', text: 'Solicitado por ' + (r.created_by || 'desconocido') + ' · ' + fechaHora(r.created_at) + notaPeds
                + (modificado(r) ? '\nModificado por ' + (r.updated_by || 'desconocido') + ' · ' + fechaHora(r.updated_at) : '') },
        ];
    }

    function compartir(id) {
        const r = solicitudes.find((x) => x.id === id);
        if (!r || !window.BomiCompartir) return;
        window.BomiCompartir.abrir({
            titulo: 'Pedido de material · ' + (r.cliente || 'sin cliente') + (r.obra ? ' · ' + r.obra : '') + (entregaDe(r) ? ' · ' + ENTREGAS[entregaDe(r)].corto : ''),
            nombre: window.BomiPdf.nombreSeguro(['material', r.cliente, r.obra], 80),
            items: itemsPdf(r),
        });
    }

    // ---------- Catálogo (solo Admin / SuperAdmin) ----------
    function pintarCatalogo() {
        const cont = document.getElementById('cat-lista');
        if (!cont) return;
        const tokens = norm(busquedaCat).split(' ').filter(Boolean);
        const lista = catalogo.filter((m) => { const t = norm(m.nombre_material + ' ' + (m.referencia || '')); return tokens.every((k) => t.includes(k)); });
        if (!catalogo.length) { cont.innerHTML = aviso('El catálogo está vacío. Añade el primer material.'); return; }
        if (!lista.length) { cont.innerHTML = aviso('No se encontraron resultados.'); return; }
        const MAX = 100;
        const resto = lista.length - MAX;
        cont.innerHTML = lista.slice(0, MAX).map((m) => `
            <div class="flex items-center gap-2 p-3 border-b border-slate-200 dark:border-zinc-800 last:border-0">
                <div class="min-w-0 flex-1"><p class="text-sm font-medium break-words">${esc(m.nombre_material)}</p><p class="text-xs text-slate-500 break-words">${m.referencia ? 'Ref.: ' + esc(m.referencia) : 'Sin referencia'}</p></div>
                ${btnAccion('cat-editar', m.id, 'edit', 'Modificar material')}
                ${btnAccion('cat-eliminar', m.id, 'delete', 'Eliminar material', BTN_DANGER)}
            </div>`).join('') + (resto > 0 ? `<p class="text-xs text-slate-500 text-center p-3">Se muestran ${MAX} de ${lista.length} materiales. Usa el buscador para encontrar el resto.</p>` : '');
    }

    // ---------- Importar la lista de materiales desde un CSV (referencia;nombre) ----------
    function parseCsv(texto) {
        const t = texto.replace(/^\uFEFF/, '');
        const primera = t.split(/\r?\n/, 1)[0] || '';
        const sep = [';', '\t', ','].map((s) => [s, primera.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
        const filas = []; let fila = [], campo = '', comillas = false;
        for (let i = 0; i < t.length; i++) {
            const c = t[i];
            if (comillas) {
                if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else comillas = false; } else campo += c;
            } else if (c === '"') comillas = true;
            else if (c === sep) { fila.push(campo); campo = ''; }
            else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; fila.push(campo); filas.push(fila); fila = []; campo = ''; }
            else campo += c;
        }
        if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
        return filas;
    }
    // ---------- Descargar el catálogo en CSV (referencia;nombre), listo para Excel y para volver a importar ----------
    const campoCsv = (v) => { const t = String(v ?? ''); return /[;"\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    // Excel convierte en número las referencias solo de cifras (quita ceros a la izquierda): se escriben como ="0123".
    const refCsv = (r) => (/^\d+$/.test(String(r ?? '')) ? `="${r}"` : campoCsv(r));
    async function descargarCatalogo() {
        const err = document.getElementById('cat-error');
        const info = document.getElementById('cat-info');
        err.classList.add('hidden'); info.classList.add('hidden');
        if (!esAdmin()) return;
        try { await cargarCatalogo(); } catch (ex) { return fallo(err, 'No se pudo leer el catálogo: ' + mensajeError(ex)); }
        if (!catalogo.length) return fallo(err, 'El catálogo está vacío: no hay nada que descargar.');
        const lineas = ['referencia;nombre', ...catalogo.map((m) => refCsv(m.referencia) + ';' + campoCsv(m.nombre_material))];
        const blob = new Blob(['\uFEFF' + lineas.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `catalogo-materiales-${new Date().toISOString().slice(0, 10)}.csv`; a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
        mensajeInfo(info, `Descargados ${catalogo.length} materiales. Puedes abrir el archivo con Excel, cambiarlo y volver a importarlo.`);
    }

    const limpiarTexto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
    // Quita el ="0123" que se pone al descargar a las referencias de solo cifras (tras leer el CSV queda =0123).
    const limpiarRef = (v) => limpiarTexto(v).replace(/^="?(\d+)"?$/, '$1');

    async function importarCsv(archivo) {
        const err = document.getElementById('cat-error');
        const info = document.getElementById('cat-info');
        err.classList.add('hidden'); info.classList.add('hidden');
        if (!esAdmin() || !archivo) return;
        if (archivo.size > 5 * 1024 * 1024) return fallo(err, 'El archivo es demasiado grande (máximo 5 MB).');
        let filas;
        try { filas = parseCsv(await archivo.text()); } catch (ex) { return fallo(err, 'No se pudo leer el archivo.'); }
        const cab = (filas[0] || []).map((c) => norm(c));
        const iRef = cab.findIndex((c) => c === 'referencia' || c === 'ref');
        const iNom = cab.findIndex((c) => ['nombre', 'material', 'nombre_material', 'nombre material', 'producto', 'descripcion'].includes(c));
        if (iRef < 0 || iNom < 0) return fallo(err, 'La primera fila debe tener las columnas "referencia" y "nombre".');
        // Se limpia: espacios sobrantes, filas vacías y referencias repetidas dentro del archivo (se queda la primera).
        const vistos = new Set(); const lista = []; let vacias = 0, repetidas = 0;
        filas.slice(1).forEach((f) => {
            const ref = limpiarRef(f[iRef]); const nombre = limpiarTexto(f[iNom]);
            if (!nombre) { vacias++; return; }
            if (ref) { const k = ref.toUpperCase(); if (vistos.has(k)) { repetidas++; return; } vistos.add(k); }
            lista.push({ nombre_material: nombre, referencia: ref || null });
        });
        if (!lista.length) return fallo(err, 'El archivo no contiene materiales.');
        try { await cargarCatalogo(); } catch (ex) { return fallo(err, 'No se pudo leer el catálogo actual: ' + mensajeError(ex)); }
        const porRef = new Map(catalogo.filter((c) => c.referencia).map((c) => [String(c.referencia).toUpperCase(), c]));
        const sinRef = new Set(catalogo.filter((c) => !c.referencia).map((c) => norm(c.nombre_material)));
        const borrarSobrantes = document.getElementById('cat-sobrantes').value === 'eliminar';
        const nuevos = [], cambios = []; let iguales = 0;
        lista.forEach((it) => {
            if (it.referencia) {
                const ex = porRef.get(it.referencia.toUpperCase());
                if (!ex) nuevos.push(it);
                else if (limpiarTexto(ex.nombre_material) !== it.nombre_material) cambios.push({ id: ex.id, nombre_material: it.nombre_material });
                else iguales++;
            } else if (sinRef.has(norm(it.nombre_material))) iguales++;
            else nuevos.push(it);
        });
        // Los del catálogo que no vienen en el archivo (por referencia, o por nombre si no tienen referencia).
        const refsArchivo = new Set(lista.filter((it) => it.referencia).map((it) => it.referencia.toUpperCase()));
        const nombresSinRef = new Set(lista.filter((it) => !it.referencia).map((it) => norm(it.nombre_material)));
        const sobrantes = catalogo.filter((c) => (c.referencia ? !refsArchivo.has(String(c.referencia).toUpperCase()) : !nombresSinRef.has(norm(c.nombre_material))));
        const aBorrar = borrarSobrantes ? sobrantes : [];
        if (!nuevos.length && !cambios.length && !aBorrar.length) return mensajeInfo(info, `No hay nada que cambiar: los ${iguales} materiales del archivo ya están en el catálogo.` + (sobrantes.length ? ` Hay ${sobrantes.length} en el catálogo que no vienen en el archivo y se han dejado como estaban.` : ''));
        const resumen = `Archivo: ${lista.length} materiales` + (repetidas ? ` (${repetidas} con referencia repetida ignorados)` : '') + `.\n\n• Nuevos: ${nuevos.length}\n• Con el nombre cambiado: ${cambios.length}\n• Ya iguales: ${iguales}\n` +
            (borrarSobrantes
                ? `• Se ELIMINAN del catálogo (no vienen en el archivo): ${aBorrar.length}\n\nLos partes y solicitudes ya hechos no cambian. ¿Importar?`
                : `• Se quedan como están (no vienen en el archivo): ${sobrantes.length}\n\n¿Importar?`);
        if (!(await BomiDialogo.confirmar(resumen))) return;
        if (aBorrar.length && !(await BomiDialogo.confirmar(`Se van a eliminar ${aBorrar.length} materiales del catálogo. Esto no se puede deshacer. ¿Seguro?`))) return;
        const btn = document.getElementById('cat-importar');
        btn.disabled = true;
        const total = nuevos.length + cambios.length + aBorrar.length; let hechos = 0;
        const progreso = () => { btn.textContent = `Importando ${hechos}/${total}...`; };
        try {
            progreso();
            for (let i = 0; i < nuevos.length; i += 400) {
                const trozo = nuevos.slice(i, i + 400);
                await exigir(db().from('materiales_catalogo').insert(trozo).select('id'), 'No se pudieron guardar los materiales (¿tienes permiso?).');
                hechos += trozo.length; progreso();
            }
            for (let i = 0; i < cambios.length; i += 20) {
                const trozo = cambios.slice(i, i + 20);
                await Promise.all(trozo.map((c) => exigir(db().from('materiales_catalogo').update({ nombre_material: c.nombre_material }).eq('id', c.id).select('id'), 'No se pudo actualizar un material.')));
                hechos += trozo.length; progreso();
            }
            // Se borra al final: si algo falla antes, el catálogo nunca se queda vacío.
            for (let i = 0; i < aBorrar.length; i += 200) {
                const trozo = aBorrar.slice(i, i + 200).map((c) => c.id);
                await exigir(db().from('materiales_catalogo').delete().in('id', trozo).select('id'), 'No se pudieron eliminar los materiales que sobran (¿tienes permiso?).');
                hechos += trozo.length; progreso();
            }
            mensajeInfo(info, `Importación terminada: ${nuevos.length} nuevos` + (borrarSobrantes ? `, ${cambios.length} actualizados y ${aBorrar.length} eliminados.` : ` y ${cambios.length} actualizados` + (sobrantes.length ? `. ${sobrantes.length} que no venían en el archivo se han dejado como estaban.` : '.')));
        } catch (ex) {
            fallo(err, `La importación se interrumpió tras ${hechos} de ${total}: ${mensajeError(ex)}. Puedes volver a importar el mismo archivo: solo se añadirá lo que falte.`);
        } finally {
            btn.disabled = false; btn.textContent = 'Importar lista (CSV)';
            try { await cargarCatalogo(); } catch (e) { /* se verá al reabrir */ }
            pintarCatalogo();
        }
    }
    const mensajeInfo = (el, txt) => { el.textContent = txt; el.classList.remove('hidden'); };

    function pintarFormCatalogo() {
        const m = catalogo.find((x) => x.id === catEditando);
        document.getElementById('cat-material').value = m ? m.nombre_material : '';
        document.getElementById('cat-referencia').value = m ? (m.referencia || '') : '';
        document.getElementById('cat-guardar').textContent = m ? 'Guardar cambios' : 'Añadir';
        document.getElementById('cat-cancelar').style.display = m ? '' : 'none';
    }

    async function abrirCatalogo() {
        if (!esAdmin()) return;
        catEditando = null; busquedaCat = '';
        document.getElementById('cat-buscar').value = '';
        document.getElementById('cat-error').classList.add('hidden');
        document.getElementById('cat-info').classList.add('hidden');
        mostrar('modal-mat-catalogo');
        pintarFormCatalogo();
        try { await cargarCatalogo(); } catch (ex) { fallo(document.getElementById('cat-error'), 'No se pudo cargar el catálogo: ' + mensajeError(ex)); }
        pintarCatalogo();
    }

    async function guardarCatalogo(e) {
        e.preventDefault();
        if (!esAdmin()) return;
        const err = document.getElementById('cat-error');
        err.classList.add('hidden');
        const nombre = val('cat-material');
        const ref = val('cat-referencia');
        if (!nombre) return fallo(err, 'Indica el nombre del material.');
        if (catalogo.some((m) => m.id !== catEditando && norm(m.nombre_material) === norm(nombre) && norm(m.referencia) === norm(ref))) return fallo(err, 'Ese material con esa referencia ya está en el catálogo.');
        const btn = document.getElementById('cat-guardar');
        btn.disabled = true;
        try {
            if (catEditando) await exigir(db().from('materiales_catalogo').update({ nombre_material: nombre, referencia: ref || null }).eq('id', catEditando).select('id'), 'No se pudo guardar: no tienes permiso o el material ya no existe.');
            else await exigir(db().from('materiales_catalogo').insert([{ nombre_material: nombre, referencia: ref || null }]).select('id'), 'No se pudo añadir el material.');
            catEditando = null;
            await cargarCatalogo();
            pintarFormCatalogo();
            pintarCatalogo();
        } catch (ex) { fallo(err, mensajeError(ex)); }
        finally { btn.disabled = false; }
    }

    async function eliminarCatalogo(id) {
        if (!esAdmin()) return;
        const m = catalogo.find((x) => x.id === id);
        if (!m) return;
        if (!(await BomiDialogo.confirmar(`¿Eliminar «${m.nombre_material}» del catálogo? Las solicitudes ya hechas no se modifican.`))) return;
        const err = document.getElementById('cat-error');
        err.classList.add('hidden');
        try {
            await exigir(db().from('materiales_catalogo').delete().eq('id', id).select('id'), 'No se pudo eliminar: no tienes permiso o el material ya no existe.');
            if (catEditando === id) catEditando = null;
            await cargarCatalogo();
            pintarFormCatalogo();
            pintarCatalogo();
        } catch (ex) { fallo(err, mensajeError(ex)); }
    }

    // ---------- Suministradores (editar y eliminar: solo Admin / SuperAdmin) ----------
    let provEditando = null;
    function pintarProveedores() {
        const cont = document.getElementById('prov-lista');
        if (!cont) return;
        cont.innerHTML = proveedores.length ? proveedores.map((p) => `
            <div class="flex items-center gap-2 p-3 border-b border-slate-200 dark:border-zinc-800 last:border-0">
                <p class="min-w-0 flex-1 text-sm font-medium break-words">${esc(p.nombre)}</p>
                ${btnAccion('prov-editar', p.id, 'edit', 'Cambiar nombre')}
                ${btnAccion('prov-eliminar', p.id, 'delete', 'Eliminar suministrador', BTN_DANGER)}
            </div>`).join('') : '<p class="text-sm text-slate-500 text-center p-4">Aún no hay suministradores. Se añaden solos al marcar un pedido, o aquí.</p>';
        const p = proveedores.find((x) => x.id === provEditando);
        document.getElementById('prov-guardar').textContent = p ? 'Guardar' : 'Añadir';
        document.getElementById('prov-cancelar').style.display = p ? '' : 'none';
    }
    async function abrirProveedores() {
        if (!esAdmin()) return;
        provEditando = null;
        document.getElementById('prov-nombre').value = '';
        document.getElementById('prov-error').classList.add('hidden');
        mostrar('modal-mat-proveedores');
        try { await cargarProveedores(); } catch (ex) { fallo(document.getElementById('prov-error'), 'No se pudo cargar la lista: ' + mensajeError(ex)); }
        pintarProveedores();
    }
    async function guardarProveedor(e) {
        e.preventDefault();
        if (!esAdmin()) return;
        const err = document.getElementById('prov-error');
        err.classList.add('hidden');
        const nombre = val('prov-nombre');
        if (!nombre) return fallo(err, 'Escribe el nombre.');
        if (proveedores.some((p) => p.id !== provEditando && norm(p.nombre) === norm(nombre))) return fallo(err, 'Ya hay un suministrador con ese nombre.');
        const btn = document.getElementById('prov-guardar');
        btn.disabled = true;
        try {
            if (provEditando) {
                await exigir(db().from('proveedores').update({ nombre }).eq('id', provEditando).select('id'), 'No se pudo guardar: no tienes permiso o ya no existe.');
                await db().from('materiales_pedidos').update({ proveedor: nombre }).eq('proveedor_id', provEditando);
            } else await exigir(db().from('proveedores').insert([{ nombre, created_by: nombreUsuario() }]).select('id'), 'No se pudo añadir.');
            provEditando = null;
            document.getElementById('prov-nombre').value = '';
            await cargarProveedores();
            pintarProveedores();
            cargar().catch(() => {});
        } catch (ex) { fallo(err, mensajeError(ex)); }
        finally { btn.disabled = false; }
    }
    async function eliminarProveedor(id) {
        if (!esAdmin()) return;
        const p = proveedores.find((x) => x.id === id);
        if (!p) return;
        if (!(await BomiDialogo.confirmar(`¿Eliminar «${p.nombre}» de la lista? Los pedidos ya hechos conservan el nombre.`))) return;
        const err = document.getElementById('prov-error');
        try {
            await exigir(db().from('proveedores').delete().eq('id', id).select('id'), 'No se pudo eliminar: no tienes permiso o ya no existe.');
            if (provEditando === id) provEditando = null;
            await cargarProveedores();
            pintarProveedores();
        } catch (ex) { fallo(err, mensajeError(ex)); }
    }

    // ---------- Montaje ----------
    function construirVista() {
        document.getElementById('view-materiales').innerHTML = `
            <div class="flex justify-between items-center gap-2 flex-wrap">
                <h2 class="text-lg font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-blue-600">inventory_2</span> Materiales <span id="materiales-count" class="text-xs bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-200 px-3 py-1 rounded-full font-medium whitespace-nowrap"></span></h2>
                <div class="flex items-center gap-2 flex-wrap justify-end">
                    <button type="button" id="btn-mat-proveedores" data-accion="proveedores" style="display:none" class="${BTN_SEC} !py-1 !px-3 text-xs"><span class="material-symbols-outlined text-[16px]">storefront</span> Suministradores</button>
                    <button type="button" id="btn-mat-catalogo" data-accion="catalogo" style="display:none" class="${BTN_SEC} !py-1 !px-3 text-xs"><span class="material-symbols-outlined text-[16px]">list_alt</span> Catálogo</button>
                </div>
            </div>
            <div class="flex gap-1 bg-slate-100 dark:bg-zinc-800 rounded-full p-1" role="group" aria-label="Qué solicitudes ver">
                <button type="button" data-filtro="todas" class="flex-1 py-2 rounded-full text-sm font-medium">Todas las solicitudes</button>
                <button type="button" data-filtro="mias" class="flex-1 py-2 rounded-full text-sm font-medium">Mis solicitudes</button>
            </div>
            <div class="sticky top-0 z-10 bg-slate-50 dark:bg-black pt-1 pb-2">
                <div class="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-full flex items-center px-4 py-2 shadow-sm">
                    <span class="material-symbols-outlined text-slate-400 mr-2">search</span>
                    <input type="text" id="search-materiales" aria-label="Buscar solicitudes de material" placeholder="Buscar empleado, cliente, obra, dirección, localidad..." autocomplete="off" class="bg-transparent border-none outline-none w-full text-sm placeholder:text-slate-400">
                </div>
            </div>
            <div id="materiales-lista" class="flex flex-col gap-3 pb-6"></div>
            <button type="button" id="fab-new-material" aria-label="Pedir material" class="fixed bottom-20 right-4 sm:right-8 bg-blue-600 hover:bg-blue-700 text-white p-4 rounded-2xl shadow-2xl z-30 flex items-center justify-center transition-transform active:scale-95"><span class="material-symbols-outlined">add</span></button>`;

        const cab = (id, t) => `<div class="flex justify-between items-center px-6 pt-5 pb-3 border-b border-slate-200 dark:border-zinc-800 shrink-0"><h3 id="${id}-titulo" class="font-semibold text-lg">${t}</h3><button type="button" data-accion="cerrar" aria-label="Cerrar" class="${BTN_ICON}"><span class="material-symbols-outlined">close</span></button></div>`;
        const marco = 'hidden fixed inset-0 z-50 justify-center items-end sm:items-center sm:p-4 bg-black/50 backdrop-blur-sm';
        const caja = 'bg-white dark:bg-zinc-900 w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh]';
        document.body.insertAdjacentHTML('beforeend', `
            <datalist id="mat-clientes-dl"></datalist>
            <datalist id="mat-obras-dl"></datalist>
            <datalist id="mat-productos-dl"></datalist>
            <datalist id="mat-proveedores-dl"></datalist>
            <div id="modal-materiales" class="${marco}" role="dialog" aria-modal="true" aria-labelledby="modal-materiales-titulo">
                <div class="${caja}">${cab('modal-materiales', '')}<form id="form-materiales" class="flex flex-col gap-4 p-6 overflow-y-auto"></form></div>
            </div>
            <div id="modal-mat-proveedores" class="${marco}" role="dialog" aria-modal="true" aria-labelledby="modal-mat-proveedores-titulo">
                <div class="${caja}">${cab('modal-mat-proveedores', 'Suministradores')}
                    <div class="flex flex-col gap-4 p-6 overflow-y-auto">
                        <form id="form-proveedores" class="flex gap-2">
                            <input id="prov-nombre" type="text" autocomplete="off" placeholder="Nombre del suministrador" aria-label="Nombre del suministrador" class="${INPUT}">
                            <button type="submit" id="prov-guardar" class="shrink-0 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-full font-medium text-sm">Añadir</button>
                        </form>
                        <button type="button" id="prov-cancelar" data-accion="prov-cancelar" style="display:none" class="self-end px-4 py-1 rounded-full font-medium text-slate-600 dark:text-slate-300 text-sm">Cancelar edición</button>
                        <p class="text-xs text-slate-500">Al cambiar un nombre se corrige también en los pedidos ya hechos. Al eliminar uno, los pedidos hechos conservan el nombre.</p>
                        <p id="prov-error" class="hidden text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-xl p-3" role="alert"></p>
                        <div id="prov-lista" class="border border-slate-200 dark:border-zinc-800 rounded-xl"></div>
                    </div>
                </div>
            </div>
            <div id="modal-mat-catalogo" class="${marco}" role="dialog" aria-modal="true" aria-labelledby="modal-mat-catalogo-titulo">
                <div class="${caja}">${cab('modal-mat-catalogo', 'Catálogo de materiales')}
                    <div class="flex flex-col gap-4 p-6 overflow-y-auto">
                        <form id="form-catalogo" class="flex flex-col gap-2">
                            <input id="cat-material" type="text" autocomplete="off" placeholder="Material" aria-label="Material" class="${INPUT}">
                            <input id="cat-referencia" type="text" autocomplete="off" placeholder="Referencia (opcional)" aria-label="Referencia" class="${INPUT}">
                            <div class="flex justify-end gap-2">
                                <button type="button" id="cat-cancelar" data-accion="cat-cancelar" style="display:none" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300 text-sm">Cancelar edición</button>
                                <button type="submit" id="cat-guardar" class="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 py-2 rounded-full font-medium text-sm">Añadir</button>
                            </div>
                        </form>
                        <div class="flex items-center gap-3 flex-wrap">
                            <button type="button" id="cat-importar" data-accion="cat-importar" class="${BTN_SEC} !py-1.5 text-sm"><span class="material-symbols-outlined text-[18px]">upload_file</span> Importar lista (CSV)</button>
                            <button type="button" id="cat-descargar" data-accion="cat-descargar" class="${BTN_SEC} !py-1.5 text-sm"><span class="material-symbols-outlined text-[18px]">download</span> Descargar lista (CSV)</button>
                            <input id="cat-archivo" type="file" accept=".csv,.txt,text/csv,text/plain" class="hidden" aria-label="Elegir archivo CSV">
                            <span class="text-xs text-slate-500">Columnas: referencia;nombre</span>
                            <label class="w-full flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">Los que no estén en el archivo:
                                <select id="cat-sobrantes" class="${INPUT_BASE} !w-auto !py-1.5 text-sm"><option value="conservar">Se quedan</option><option value="eliminar">Se eliminan</option></select>
                            </label>
                        </div>
                        <p id="cat-info" class="hidden text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950 rounded-xl p-3" role="status"></p>
                        <p id="cat-error" class="hidden text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-xl p-3" role="alert"></p>
                        <input id="cat-buscar" type="text" autocomplete="off" placeholder="Buscar en el catálogo..." aria-label="Buscar en el catálogo" class="${INPUT}">
                        <div id="cat-lista" class="border border-slate-200 dark:border-zinc-800 rounded-xl"></div>
                    </div>
                </div>
            </div>`);
    }

    function enlazarEventos() {
        document.getElementById('view-materiales').addEventListener('click', (e) => {
            const fl = e.target.closest('[data-filtro]');
            if (fl) {
                const mias = fl.dataset.filtro === 'mias';
                if (mias !== leerSoloMias()) { guardarSoloMias(mias); pintarLista(); }
                return;
            }
            const btn = e.target.closest('[data-accion]');
            if (!btn) return;
            const { accion, id } = btn.dataset;
            if (accion === 'ver') abrirVista(id);
            else if (accion === 'editar') abrirFormulario('editar', id);
            else if (accion === 'eliminar') eliminar(id);
            else if (accion === 'compartir') compartir(id);
            else if (accion === 'catalogo') abrirCatalogo();
            else if (accion === 'proveedores') abrirProveedores();
            else if (accion === 'reintentar') cargar();
        });
        document.getElementById('fab-new-material').addEventListener('click', () => abrirFormulario('nuevo'));
        document.getElementById('search-materiales').addEventListener('input', (e) => { busqueda = e.target.value; pintarLista(); });

        const modal = document.getElementById('modal-materiales');
        modal.addEventListener('click', (e) => {
            if (e.target === modal) { cerrarModal(); return; }
            const btn = e.target.closest('[data-accion]');
            if (!btn) return;
            const a = btn.dataset.accion;
            const id = btn.dataset.id;
            if (a === 'cerrar') cerrarModal();
            else if (a === 'añadir-linea') {
                document.getElementById('m-lineas').insertAdjacentHTML('beforeend', htmlLinea(null));
                const ls = document.querySelectorAll('#m-lineas [data-linea]');
                ls[ls.length - 1].querySelector('[data-campo=cantidad]').focus();
            } else if (a === 'quitar-linea') {
                const ls = document.querySelectorAll('#m-lineas [data-linea]');
                const l = btn.closest('[data-linea]');
                if (ls.length > 1) l.remove();
                else l.querySelectorAll('input').forEach((i) => { i.value = ''; i.dataset.auto = ''; });
            } else if (a === 'editar-desde-ver') { cerrarModal(); abrirFormulario('editar', id); }
            else if (a === 'entrega') elegirEntrega(btn.dataset.entrega);
            else if (a === 'dictar') alternarDictado();
            else if (a === 'pedido' || a === 'pendiente' || a === 'recibido' || a === 'norecibido') cambiarEstado(id, a);
            else if (a === 'compartir') compartir(id);
            else if (a === 'pedir') abrirPedir(id);
            else if (a === 'volver-ver') abrirVista(id);
            else if (a === 'prov-añadir') provAñadir();
            else if (a === 'prov-quitar') provQuitar(Number(btn.dataset.i));
            else if (a === 'confirmar-pedido') confirmarPedido();
            else if (a === 'ped-recibido') accionPedido(btn.dataset.ped, 'recibido');
            else if (a === 'ped-norecibido') accionPedido(btn.dataset.ped, 'norecibido');
            else if (a === 'ped-anular') accionPedido(btn.dataset.ped, 'anular');
        });
        const alCambiar = (e) => {
            const t = e.target;
            if (modo === 'pedir') { cambioPedir(t); return; }
            if (t.id === 'm-cliente') sincronizar('cliente');
            else if (t.id === 'm-obra') sincronizar('obra');
            else if (t.dataset && t.dataset.campo === 'material') productoCambiado(t);
            else if (t.dataset && t.dataset.campo === 'referencia') t.dataset.auto = '';
        };
        modal.addEventListener('input', alCambiar);
        modal.addEventListener('change', alCambiar);
        document.getElementById('form-materiales').addEventListener('submit', enviar);

        const mc = document.getElementById('modal-mat-catalogo');
        mc.addEventListener('click', (e) => {
            if (e.target === mc) { ocultar('modal-mat-catalogo'); return; }
            const btn = e.target.closest('[data-accion]');
            if (!btn) return;
            const a = btn.dataset.accion;
            if (a === 'cerrar') ocultar('modal-mat-catalogo');
            else if (a === 'cat-editar') { catEditando = btn.dataset.id; pintarFormCatalogo(); document.getElementById('cat-error').classList.add('hidden'); document.getElementById('cat-material').focus(); }
            else if (a === 'cat-cancelar') { catEditando = null; pintarFormCatalogo(); }
            else if (a === 'cat-importar') document.getElementById('cat-archivo').click();
            else if (a === 'cat-descargar') descargarCatalogo();
            else if (a === 'cat-eliminar') eliminarCatalogo(btn.dataset.id);
        });
        document.getElementById('form-catalogo').addEventListener('submit', guardarCatalogo);
        const mp = document.getElementById('modal-mat-proveedores');
        mp.addEventListener('click', (e) => {
            if (e.target === mp) { ocultar('modal-mat-proveedores'); return; }
            const btn = e.target.closest('[data-accion]');
            if (!btn) return;
            const a = btn.dataset.accion;
            if (a === 'cerrar') ocultar('modal-mat-proveedores');
            else if (a === 'prov-editar') { provEditando = btn.dataset.id; const p = proveedores.find((x) => x.id === provEditando); document.getElementById('prov-nombre').value = p ? p.nombre : ''; pintarProveedores(); document.getElementById('prov-nombre').focus(); }
            else if (a === 'prov-cancelar') { provEditando = null; document.getElementById('prov-nombre').value = ''; pintarProveedores(); }
            else if (a === 'prov-eliminar') eliminarProveedor(btn.dataset.id);
        });
        document.getElementById('form-proveedores').addEventListener('submit', guardarProveedor);
        document.getElementById('cat-archivo').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) importarCsv(f); });
        document.getElementById('cat-buscar').addEventListener('input', (e) => { busquedaCat = e.target.value; pintarCatalogo(); });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            if (document.getElementById('modal-mat-proveedores').classList.contains('flex')) ocultar('modal-mat-proveedores');
            else if (document.getElementById('modal-mat-catalogo').classList.contains('flex')) ocultar('modal-mat-catalogo');
            else if (modo) cerrarModal();
        });
        window.addEventListener('clientesActualizados', () => { clientesViejos = true; });
        window.addEventListener('pedidosActualizados', () => { if (iniciado && busqueda.trim()) pintarLista(); });
        window.addEventListener('bomiSincronizado', () => { if (iniciado) cargar().catch(() => {}); });
    }

    function iniciar() {
        if (iniciado) return;
        iniciado = true;
        construirVista();
        enlazarEventos();
    }

    if (window.BomiAuto) window.BomiAuto.registrar({ cliente: 'm-cliente', obra: 'm-obra', fuente: () => clientes });

    // ---------- Historial de una obra (se abre desde Clientes) ----------
    // Las solicitudes abiertas desde allí pueden ser más antiguas que las que carga la lista: se guardan aparte ("fijadas")
    // para que ver, editar, cambiar de estado y eliminar las encuentren aunque la lista se vuelva a cargar.
    const fijadas = new Set();
    function fijar(filas) {
        for (const f of filas) {
            fijadas.add(f.id);
            const i = solicitudes.findIndex((x) => x.id === f.id);
            if (i >= 0) solicitudes[i] = f; else solicitudes.push(f);
        }
    }
    async function conFijados(filas) {
        const faltan = [...fijadas].filter((id) => !filas.some((f) => f.id === id));
        if (!faltan.length) return filas;
        const { data, error } = await leerSol((c) => db().from('materiales_solicitudes').select(c).in('id', faltan));
        if (error) return filas;
        const vivas = new Set((data || []).map((f) => f.id));
        faltan.forEach((id) => { if (!vivas.has(id)) fijadas.delete(id); });
        return filas.concat(data || []);
    }
    async function asegurar(id) {
        if (solicitudes.some((x) => x.id === id)) return true;
        const { data, error } = await leerSol((c) => db().from('materiales_solicitudes').select(c).eq('id', id).limit(1));
        if (error || !data || !data.length) { alert('No se encontró la solicitud. Puede que se haya eliminado.'); return false; }
        fijar(data);
        return true;
    }
    const patronObra = (t) => '%' + String(t ?? '').trim().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const fechaCorta = (iso) => fechaHora(iso).split(',')[0];
    const historial = {
        async buscar(o) {
            const { data, error } = await leerSol((c) => db().from('materiales_solicitudes').select(c).ilike('obra', patronObra(o.obra)).limit(LIMITE));
            if (error) throw error;
            const filas = (data || []).filter((r) => norm(r.obra) === norm(o.obra) && norm(r.cliente) === norm(o.cliente));
            fijar(filas);
            return filas.map((r) => {
                const ls = lineasDe(r);
                return {
                    id: r.id,
                    fecha: fechaCorta(r.created_at),
                    orden: r.created_at || '',
                    titulo: 'Solicitado por ' + (r.created_by || 'desconocido'),
                    detalle: ls.map((l) => `${cant(l.cantidad)} × ${l.material}`).join(' · '),
                    etiquetas: [{ texto: estadoDe(r), tono: ESTADOS[estadoDe(r)].tono }]
                        .concat(entregaDe(r) ? [{ texto: ENTREGAS[entregaDe(r)].corto, tono: entregaDe(r) === 'nave' ? 'gris' : 'azul', icono: ENTREGAS[entregaDe(r)].icono }] : []),
                    puedeEditar: true,
                    puedeEliminar: true,
                };
            });
        },
        async ver(id) { iniciar(); if (await asegurar(id)) abrirVista(id); },
        async editar(id) { iniciar(); if (await asegurar(id)) abrirFormulario('editar', id); },
        async eliminar(id) { iniciar(); if (await asegurar(id)) eliminar(id); },
    };

    window.BomiMateriales = {
        historial,
        abrir() { iniciar(); return cargar(); },
        recargar() { return iniciado ? cargar() : Promise.resolve(); },
        // Abre "Pedir material" con cliente, obra, dirección y localidad ya rellenos.
        nuevoConDatos(datos) { iniciar(); return abrirFormulario('nuevo', null, datos || {}); },
    };
})();
