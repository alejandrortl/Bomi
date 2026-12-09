// js/modules/pedidos.js — N.º de pedido de las obras (máx. 10 caracteres). Solo Admin y SuperAdmin.
// Script clásico: expone window.BomiPedidos.
//   cargar(forzar)              → lee los números (obras_pedido y partes_pedido). A un Operario no le pide nada.
//   deObra(obraId)              → número de la obra o ''.
//   porNombres(cliente, obra)   → número de la obra por sus nombres (los registros guardan cliente y obra como texto).
//   obraId(cliente, obra)       → id de la obra por sus nombres, o null.
//   deParte(parteId)            → número guardado en el parte al bloquearlo, o ''.
//   texto(cliente, obra, parte) → texto extra para los buscadores (vacío para Operarios).
//   guardarObra(obraId, numero) → guarda o quita el número de la obra.
//   pedir(opc)                  → ventana para escribir el número (promesa con el texto o null si se cancela).
//   bloquearParte(parteId, numero, obraId, por) → bloquea el parte con su número (función bloquear_parte).
//   disponible()                → false si aún no se ha ejecutado el SQL en Supabase.
// La protección de verdad está en la base de datos (RLS): un Operario no puede leer ni escribir estas tablas.
(function () {
    'use strict';

    const MAX = 10;
    const db = () => window.supabaseClient || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
    const esAdmin = () => {
        const r = String(window.currentUserProfile?.rol ?? '').trim().toLowerCase();
        return r === 'admin' || r === 'superadmin';
    };
    const limpiar = (v) => String(v ?? '').trim().slice(0, MAX);

    let obras = new Map();       // obra_id -> numero
    let partes = new Map();      // parte_id -> numero
    let nombres = new Map();     // 'cliente|obra' normalizado -> obra_id   (todas las obras, tengan número o no)
    let hayTablas = true;
    let cargando = null;
    let cargadoEn = 0;

    const tablaFalta = (e) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /does not exist|could not find|schema cache/i.test(e.message || ''));
    const clave = (c, o) => norm(c) + '|' + norm(o);

    async function leer() {
        const d = db();
        if (!d || !esAdmin()) { obras = new Map(); partes = new Map(); return; }
        const [rO, rP, rN] = await Promise.all([
            d.from('obras_pedido').select('obra_id, numero_pedido'),
            d.from('partes_pedido').select('parte_id, numero_pedido'),
            d.from('obras').select('id, nombre, clientes ( nombre, nombre_cliente )'),
        ]);
        if (rO.error || rP.error) {
            if (tablaFalta(rO.error) || tablaFalta(rP.error)) { hayTablas = false; obras = new Map(); partes = new Map(); }
            else throw (rO.error || rP.error);
        } else {
            hayTablas = true;
            obras = new Map((rO.data || []).map((f) => [f.obra_id, limpiar(f.numero_pedido)]));
            partes = new Map((rP.data || []).map((f) => [f.parte_id, limpiar(f.numero_pedido)]));
        }
        if (!rN.error) {
            const m = new Map();
            for (const o of (rN.data || [])) {
                const c = o.clientes || {};
                for (const nc of new Set([c.nombre_cliente, c.nombre].filter(Boolean))) m.set(clave(nc, o.nombre), o.id);
            }
            nombres = m;
        }
        cargadoEn = Date.now();
        window.dispatchEvent(new CustomEvent('pedidosActualizados'));
    }

    function cargar(forzar) {
        if (!esAdmin()) { obras = new Map(); partes = new Map(); return Promise.resolve(); }
        if (cargando) return cargando;
        if (!forzar && cargadoEn && Date.now() - cargadoEn < 60000) return Promise.resolve();
        cargando = leer().catch((ex) => { console.warn('N.º de pedido:', ex && ex.message); }).finally(() => { cargando = null; });
        return cargando;
    }

    const deObra = (id) => (esAdmin() && id && obras.get(id)) || '';
    const obraId = (cliente, obra) => nombres.get(clave(cliente, obra)) || null;
    const porNombres = (cliente, obra) => deObra(obraId(cliente, obra));
    const deParte = (id) => (esAdmin() && id && partes.get(id)) || '';
    function texto(cliente, obra, parteId) {
        if (!esAdmin()) return '';
        return [deParte(parteId), porNombres(cliente, obra)].filter(Boolean).join(' ');
    }

    async function guardarObra(id, numero, por) {
        if (!esAdmin() || !id) return;
        const n = String(numero ?? '').trim();
        if (n.length > MAX) throw new Error('El N.º de pedido tiene como máximo ' + MAX + ' caracteres.');
        const actual = obras.get(id) || '';
        if (n === actual) return;
        if (!hayTablas) throw new Error('Falta ejecutar en Supabase el SQL del número de pedido.');
        if (!n) {
            const { error } = await db().from('obras_pedido').delete().eq('obra_id', id);
            if (error) throw error;
            obras.delete(id);
        } else {
            const { error } = await db().from('obras_pedido').upsert({ obra_id: id, numero_pedido: n, updated_by: por || null, updated_at: new Date().toISOString() }, { onConflict: 'obra_id' }).select('obra_id');
            if (error) throw error;
            obras.set(id, n);
        }
        window.dispatchEvent(new CustomEvent('pedidosActualizados'));
    }

    async function bloquearParte(parteId, numero, idObra, por) {
        const { data, error } = await db().rpc('bloquear_parte', { p_parte: parteId, p_numero: numero || '', p_obra: idObra || null, p_por: por || null });
        if (error) throw error;
        const n = limpiar(data || numero);
        partes.set(parteId, n);
        if (idObra && !obras.get(idObra)) obras.set(idObra, n);
        window.dispatchEvent(new CustomEvent('pedidosActualizados'));
        return n;
    }

    // Ventana para escribir el número al bloquear (mismo aspecto que BomiDialogo).
    function pedir({ texto: msg = '', aceptar = 'Bloquear', valor = '' } = {}) {
        return new Promise((resolver) => {
            const el = document.createElement('div');
            el.className = 'bomi-dialogo bomi-pedido fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/50';
            el.setAttribute('role', 'dialog');
            el.setAttribute('aria-modal', 'true');
            el.innerHTML = `
                <div class="bomi-dialogo-caja bg-white dark:bg-zinc-900 text-slate-900 dark:text-slate-100 w-full max-w-sm rounded-3xl shadow-2xl p-5 flex flex-col gap-4" novalidate>
                    <div class="flex gap-3 items-start">
                        <span class="material-symbols-outlined shrink-0 rounded-full p-2 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950">tag</span>
                        <p class="text-sm leading-relaxed whitespace-pre-line break-words pt-1.5 min-w-0">${esc(msg)}</p>
                    </div>
                    <div class="flex flex-col gap-1">
                        <label for="bomi-pedido-num" class="text-xs font-medium">N.º de pedido (máx. ${MAX} caracteres)</label>
                        <input id="bomi-pedido-num" type="text" maxlength="${MAX}" autocomplete="off" autocapitalize="characters" value="${esc(valor)}" class="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 rounded-xl p-3 text-base font-semibold tracking-wide">
                        <p class="bomi-pedido-error hidden text-xs text-red-600 dark:text-red-400" role="alert">Escribe el número de pedido para poder bloquear.</p>
                    </div>
                    <div class="flex gap-2 justify-end">
                        <button type="button" data-dlg="no" class="flex-1 sm:flex-none px-5 py-3 rounded-full font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700">Cancelar</button>
                        <button type="button" data-dlg="si" class="flex-1 sm:flex-none px-5 py-3 rounded-full font-medium text-white bg-red-600 hover:bg-red-700">${esc(aceptar)}</button>
                    </div>
                </div>`;
            const input = el.querySelector('input');
            const error = el.querySelector('.bomi-pedido-error');
            const cerrar = (v) => { window.removeEventListener('keydown', tecla, true); el.remove(); resolver(v); };
            const aceptarSi = () => {
                const v = input.value.trim();
                if (!v) { error.classList.remove('hidden'); input.focus(); return; }
                cerrar(v.slice(0, MAX));
            };
            // Escape (y el botón «atrás» del móvil, que la simula) solo cierra esta ventana. Enter acepta.
            const tecla = (e) => {
                if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cerrar(null); }
                else if (e.key === 'Enter' && el.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); if (e.target.closest('[data-dlg="no"]')) cerrar(null); else aceptarSi(); }
            };
            el.addEventListener('click', (e) => {
                if (e.target.closest('[data-dlg="si"]')) aceptarSi();
                else if (e.target.closest('[data-dlg="no"]') || !e.target.closest('.bomi-dialogo-caja')) cerrar(null);
            });
            input.addEventListener('input', () => error.classList.add('hidden'));
            window.addEventListener('keydown', tecla, true);
            document.body.appendChild(el);
            try { input.focus(); } catch (e) { /* sin foco */ }
        });
    }

    // Obras nuevas o renombradas: la próxima vez se vuelven a leer.
    window.addEventListener('clientesActualizados', () => { cargadoEn = 0; });

    window.BomiPedidos = { MAX, cargar, deObra, obraId, porNombres, deParte, texto, guardarObra, bloquearParte, pedir, limpiar, disponible: () => hayTablas, esAdmin };
})();
