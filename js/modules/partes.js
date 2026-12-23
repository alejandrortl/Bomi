// js/modules/partes.js
// Partes de trabajo: operarios y horas, descripción (escrita o dictada), materiales y firma del cliente.
// Los admins pueden bloquear un parte (ya no se edita ni se elimina). Se descarga en PDF.
// Script clásico: expone window.BomiPartes. Depende de `supabaseClient`, `window.currentUserProfile`.
(function () {
    'use strict';

    const INPUT = 'w-full bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 rounded-xl p-3 text-sm';
    const BTN_ICON = 'p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors';
    const BTN_DANGER = 'p-1.5 rounded-full text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors';
    const BTN_SEC = 'text-sm bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 px-4 py-2 rounded-full font-medium flex items-center gap-1.5';
    const LIMITE = 500;
    const COLS = 'id, cliente, obra, direccion, localidad, fecha, detalle_trabajo, bloqueado, bloqueado_por, bloqueado_at, created_by, created_by_id, updated_by, updated_at, created_at';
    const CLAVE_LOCAL = 'bomi_partes_solo_mios';

    let partes = [];
    let clientes = [];
    let clientesViejos = true;
    let empleados = [];          // { id, nombre }
    let catalogo = [];           // materiales_catalogo
    let claveCat = new Map();
    let iniciado = false;
    let busqueda = '';
    let soloMios = false;
    let bloqueo = 'todos';   // 'todos' | 'abiertos' (sin bloquear) | 'bloqueados'
    let guardando = false;
    let union = null;            // parte nuevo: el parte del mismo día y obra y lo que eligió el operario (ver avisarUnion)
    // Mientras no se ejecute en Supabase la migración de «unir partes», no existe la columna aportado_por del material.
    let conAportado = true;
    // Mientras no se ejecute la migración de «fuera de presupuesto», no existe la columna fuera_presupuesto.
    let conFuera = true;
    const sel = () => COLS + (conFuera ? ', fuera_presupuesto' : '')
        + ', partes_operarios ( id, operario_nombre, operario_id, horas ), partes_materiales ( id, unidades, material, referencia' + (conAportado ? ', aportado_por' : '') + ' )';
    const textoError = (ex) => [ex.message, ex.details, ex.hint].filter(Boolean).join(' ');
    const faltaAportado = (ex) => !!ex && /aportado_por/.test(textoError(ex));
    const faltaFuera = (ex) => !!ex && /fuera_presupuesto/.test(textoError(ex));
    // Lanza la consulta de partes; si falla porque falta una columna nueva (aportado_por o fuera_presupuesto), se repite sin ella.
    async function consultar(hacer) {
        let res = await hacer(sel());
        for (let i = 0; i < 2 && res.error; i++) {
            if (conAportado && faltaAportado(res.error)) conAportado = false;
            else if (conFuera && faltaFuera(res.error)) conFuera = false;
            else break;
            res = await hacer(sel());
        }
        return res;
    }
    let modo = null;             // 'nuevo' | 'editar' | 'ver'
    let actual = null;
    let firma = { url: '', quitada: false };   // firma del formulario (dataURL)
    let reconocimiento = null;
    let escuchando = false;
    let obraAutorrellena = false;
    // Copia en la nube de los partes bloqueados (tabla partes_pdf_nube)
    let nube = new Map();        // parte_id -> { enlace, guardado_at, destino }
    let nubeSinConfigurar = false;
    const nubeEnviando = new Set();
    const nubeIntentados = new Set();
    const nubeErrores = new Map(); // parte_id -> mensaje del último intento fallido
    const NUBE_DIAS_REINTENTO = 7;

    // ---------- Utilidades ----------
    const db = () => supabaseClient;
    const yo = () => window.currentUserProfile || {};
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
    const val = (id) => (document.getElementById(id)?.value ?? '').trim();
    const nombreDe = (p) => [p.nombre, p.apellido].filter((x) => x && String(x).trim()).join(' ').trim() || p.email || 'Usuario';
    const miNombre = () => nombreDe(yo());
    const esAdmin = () => ['admin', 'superadmin'].includes(String(yo().rol ?? '').trim().toLowerCase());
    const mapsHref = (dir, loc) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([dir, loc].filter(Boolean).join(', '));
    const hoy = () => new Date().toLocaleDateString('sv-SE');   // AAAA-MM-DD en hora local
    const fechaES = (f) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (f || ''); };
    const fechaHora = (iso) => {
        const d = new Date(iso);
        return isNaN(d) ? '' : d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    };
    const cant = (n) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 3 });
    const modificado = (p) => !!p.updated_at && !!p.created_at && (new Date(p.updated_at) - new Date(p.created_at) > 5000);
    const ops = (p) => p.partes_operarios || [];
    const mats = (p) => p.partes_materiales || [];
    // Quién añadió cada material. Solo se enseña si en el parte hay material de más de una persona (partes unidos).
    const aportadoDe = (p, m) => m.aportado_por || p.created_by || '';
    const variosAportan = (p) => new Set(mats(p).map((m) => norm(aportadoDe(p, m)))).size > 1;
    const fallo = (el, txt) => { el.textContent = txt; el.classList.remove('hidden'); };
    // Parte de trabajo fuera de presupuesto: se señala en naranja en la lista, al abrirlo, en el PDF y en el resumen de la obra.
    const fuera = (p) => !!p && p.fuera_presupuesto === true;
    const chipFuera = () => '<span class="inline-flex items-center gap-1 self-start bg-orange-500 text-white text-[11px] font-bold uppercase tracking-wide rounded-full px-2.5 py-0.5" data-fuera-presupuesto><span class="material-symbols-outlined text-[14px]">warning</span>Fuera de presupuesto</span>';
    const imagenSegura = (u) => /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(u || '') || /^https:\/\//.test(u || '') ? u : '';

    function mensajeError(ex) {
        if (window.BomiOffline && window.BomiOffline.esRed(ex)) return window.BomiOffline.mensaje(ex);
        if (ex && ex.code === '42501') return 'No tienes permiso para realizar esta acción.';
        return (ex && ex.message) ? ex.message : 'Ha ocurrido un error inesperado.';
    }
    async function exigir(consulta, mensajeSinFilas) {
        const { data, error } = await consulta;
        if (error) throw error;
        if (mensajeSinFilas && (!data || !data.length)) throw new Error(mensajeSinFilas);
        return data;
    }
    const columnaFalta = (ex) => !!ex && (ex.code === '42703' || ex.code === 'PGRST204' || /bloqueado_(por|at)/.test(ex.message || ''));

    // ---------- Permisos ----------
    const figuro = (p) => ops(p).some((o) => (o.operario_id && o.operario_id === yo().id) || norm(o.operario_nombre) === norm(miNombre()));
    // Un parte bloqueado no se toca nunca más. Mientras no lo esté: Admin/SuperAdmin, quien lo creó o los operarios que figuran.
    const puedeEditar = (p) => !p.bloqueado && (esAdmin() || p.created_by_id === yo().id || figuro(p));

    // ---------- Preferencia: todos / míos (se guarda en el usuario) ----------
    function leerSoloMios() {
        const pref = yo().ui_preferencias;
        if (pref && pref.partes_solo_mios !== undefined) return !!pref.partes_solo_mios;
        try { return localStorage.getItem(CLAVE_LOCAL) === '1'; } catch (e) { return false; }
    }
    async function guardarSoloMios(v) {
        const p = yo();
        p.ui_preferencias = { ...(p.ui_preferencias || {}), partes_solo_mios: v };
        try { localStorage.setItem(CLAVE_LOCAL, v ? '1' : '0'); } catch (e) { /* sin almacenamiento local */ }
        try { await db().from('perfiles').update({ ui_preferencias: p.ui_preferencias }).eq('id', p.id); } catch (e) { /* queda en el dispositivo */ }
    }

    // ---------- Preferencia: todos / sin bloquear / bloqueados (se guarda en el usuario, junto a la anterior) ----------
    const BLOQUEOS = ['todos', 'abiertos', 'bloqueados'];
    function leerBloqueo() {
        const pref = yo().ui_preferencias;
        if (pref && BLOQUEOS.includes(pref.partes_bloqueo)) return pref.partes_bloqueo;
        try { const v = localStorage.getItem(CLAVE_LOCAL + '-bloqueo'); return BLOQUEOS.includes(v) ? v : 'todos'; } catch (e) { return 'todos'; }
    }
    async function guardarBloqueo(v) {
        const p = yo();
        p.ui_preferencias = { ...(p.ui_preferencias || {}), partes_bloqueo: v };
        try { localStorage.setItem(CLAVE_LOCAL + '-bloqueo', v); } catch (e) { /* sin almacenamiento local */ }
        try { await db().from('perfiles').update({ ui_preferencias: p.ui_preferencias }).eq('id', p.id); } catch (e) { /* queda en el dispositivo */ }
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

    // Semana del año (ISO 8601, igual que la columna `semana` de la base de datos) de la fecha del parte.
    function semanaIso(f) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f || '');
        if (!m) return null;
        const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
        const dia = d.getUTCDay() || 7;
        d.setUTCDate(d.getUTCDate() + 4 - dia);
        const inicio = Date.UTC(d.getUTCFullYear(), 0, 1);
        return Math.ceil(((d - inicio) / 86400000 + 1) / 7);
    }
    const semanaDe = (p) => (p.semana != null ? Number(p.semana) : semanaIso(p.fecha));

    // Nombre del PDF del parte (igual al descargarlo y en la nube): S44-10-26-2026-Cliente-Obra.pdf
    // (semana del año, mes, día, año, cliente y obra). Solo se quitan los caracteres que no admiten los discos.
    const limpioArchivo = (v) => String(v ?? '').replace(/[\\/:*?"<>|#%\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+/, '').trim();
    function nombrePdf(p) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(p.fecha || '');
        const s = semanaDe(p);
        const trozos = [
            s ? 'S' + String(s).padStart(2, '0') : '',
            m ? `${m[2]}-${m[3]}-${m[1]}` : 'sin fecha',
            limpioArchivo(p.cliente).slice(0, 60),
            limpioArchivo(p.obra).slice(0, 60),
        ].filter(Boolean);
        return trozos.join('-') + '.pdf';
    }
    // Subcarpeta del parte en la nube: el primer operario del parte.
    const primerOperario = (p) => limpioArchivo(ops(p)[0] && ops(p)[0].operario_nombre).slice(0, 80) || 'Sin operario';
    const chipSemana = (p) => { const s = semanaDe(p); return s ? `<span class="ml-1 text-xs font-bold bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-200 rounded-full px-2 py-0.5" title="Semana ${s} del año">S${s}</span>` : ''; };

    // N.º de pedido (solo Admin y SuperAdmin; a un Operario BomiPedidos le devuelve siempre '').
    const Ped = () => window.BomiPedidos;
    const pedidoParte = (p) => (Ped() ? Ped().deParte(p.id) : '');                       // el que se guardó al bloquearlo
    const pedidoObra = (p) => (Ped() ? Ped().porNombres(p.cliente, p.obra) : '');        // el que tiene ahora la obra
    const chipPedido = (n) => n ? `<span class="inline-flex items-center gap-0.5 text-xs font-bold bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 rounded-full px-2 py-0.5 ml-1" title="N.º de pedido"><span class="material-symbols-outlined text-[14px]">tag</span>${esc(n)}</span>` : '';
    const texto = (p) => [p.cliente, p.obra, p.direccion, p.localidad, fuera(p) ? 'fuera de presupuesto' : '', Ped() ? Ped().texto(p.cliente, p.obra, p.id) : ''].concat(ops(p).map((o) => o.operario_nombre)).join(' ');
    function filtrar() {
        // "S25" o "semana 25" buscan exactamente la semana 25; el resto de palabras buscan en el texto del parte.
        const tokens = norm(busqueda).replace(/\bsemana\s*(\d{1,2})\b/g, 's$1').split(' ').filter(Boolean);
        const semanas = tokens.filter((k) => /^s\d{1,2}$/.test(k)).map((k) => Number(k.slice(1)));
        const palabras = tokens.filter((k) => !/^s\d{1,2}$/.test(k));
        return partes.filter((p) => {
            if (soloMios && !figuro(p)) return false;
            if (esAdmin() && bloqueo === 'abiertos' && p.bloqueado) return false;      // filtro solo para Admin y SuperAdmin
            if (esAdmin() && bloqueo === 'bloqueados' && !p.bloqueado) return false;
            if (semanas.length && !semanas.every((n) => semanaDe(p) === n)) return false;
            if (!palabras.length) return true;
            const t = norm(texto(p));
            return palabras.every((k) => t.includes(k));
        });
    }

    function htmlParte(p) {
        const os = ops(p);
        const chips = os.map((o) => `<span class="text-xs bg-slate-100 dark:bg-zinc-800 rounded-full px-2.5 py-1 break-words">${esc(o.operario_nombre)}${o.horas ? ` · ${esc(o.horas)}` : ''}</span>`).join('');
        return `
        <article class="bg-white dark:bg-zinc-900 border ${fuera(p) ? 'border-orange-400 dark:border-orange-700 border-l-8 border-l-orange-500' : 'border-slate-200 dark:border-zinc-800'} rounded-2xl shadow-sm p-4 flex flex-col gap-3">
            <div class="flex justify-between items-start gap-2">
                <div class="min-w-0 flex flex-col gap-1">
                    ${fuera(p) ? chipFuera() : ''}
                    <p class="text-xs font-semibold text-blue-700 dark:text-blue-300 flex items-center gap-1"><span class="material-symbols-outlined text-[16px]">event</span>${esc(fechaES(p.fecha))}${chipSemana(p)}${p.bloqueado ? ' <span class="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300 ml-1"><span class="material-symbols-outlined text-[16px]">lock</span>Bloqueado</span>' : ''}${chipPedido(pedidoParte(p))}</p>
                    <h3 class="font-bold text-base break-words">${esc(p.cliente || 'Sin cliente')}</h3>
                    <p class="text-sm font-semibold flex items-center gap-1 text-slate-700 dark:text-slate-200"><span class="material-symbols-outlined text-[18px] text-blue-600 dark:text-blue-400">construction</span><span class="break-words">${esc(p.obra || 'Sin obra')}</span></p>
                    ${direccionHtml(p.direccion, p.localidad)}
                </div>
                <div class="flex gap-1 shrink-0 flex-wrap justify-end">
                    ${btnAccion('ver', p.id, 'visibility', 'Ver parte')}
                    ${puedeEditar(p) ? btnAccion('editar', p.id, 'edit', 'Editar parte') : ''}
                    ${puedeEditar(p) ? btnAccion('eliminar', p.id, 'delete', 'Eliminar parte', BTN_DANGER) : ''}
                </div>
            </div>
            ${os.length ? `<div class="flex flex-wrap gap-1.5">${chips}</div>` : ''}
        </article>`;
    }

    function pintarLista() {
        const cont = document.getElementById('partes-lista');
        const badge = document.getElementById('partes-count');
        if (!cont) return;
        const lista = filtrar();
        if (badge) badge.textContent = `${lista.length} ${lista.length === 1 ? 'parte' : 'partes'}`;
        if (!partes.length) { cont.innerHTML = aviso('Aún no hay partes. Pulsa + para crear el primero.'); return; }
        if (!lista.length) {
            const txt = busqueda ? 'No se encontraron resultados.'
                : !esAdmin() ? (soloMios ? 'No hay partes en los que figures como operario.' : 'No se encontraron resultados.')
                : bloqueo === 'abiertos' ? (soloMios ? 'No tienes partes sin bloquear.' : 'No hay partes sin bloquear.')
                : bloqueo === 'bloqueados' ? (soloMios ? 'No tienes partes bloqueados.' : 'Aún no hay partes bloqueados.')
                : soloMios ? 'No hay partes en los que figures como operario.' : 'No se encontraron resultados.';
            cont.innerHTML = aviso(txt); return;
        }
        cont.innerHTML = lista.map(htmlParte).join('');
    }

    function pintarInterruptor() {
        document.querySelectorAll('#view-partes [data-filtro]').forEach((b) => {
            const act = (b.dataset.filtro === 'mios') === soloMios;
            b.className = 'flex-1 py-2 rounded-full text-sm font-medium transition-colors ' + (act ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300');
            b.setAttribute('aria-pressed', String(act));
        });
        const filaBloqueo = document.getElementById('partes-filtro-bloqueo');
        if (filaBloqueo) { filaBloqueo.classList.toggle('hidden', !esAdmin()); filaBloqueo.classList.toggle('flex', esAdmin()); }   // solo Admin y SuperAdmin
        document.querySelectorAll('#view-partes [data-bloqueo]').forEach((b) => {
            const act = b.dataset.bloqueo === bloqueo;
            b.className = 'flex-1 py-1.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1 transition-colors border '
                + (act ? (b.dataset.bloqueo === 'bloqueados' ? 'bg-amber-100 dark:bg-amber-950 border-amber-400 dark:border-amber-700 text-amber-800 dark:text-amber-200' : 'bg-blue-50 dark:bg-blue-950 border-blue-400 dark:border-blue-700 text-blue-800 dark:text-blue-200')
                    : 'border-transparent text-slate-500 dark:text-slate-400');
            b.setAttribute('aria-pressed', String(act));
        });
    }

    // ---------- Carga ----------
    async function cargarEmpleados() {
        const { data, error } = await db().from('perfiles').select('id, nombre, apellido, email, activo');
        if (error) throw error;
        empleados = (data || []).filter((p) => p.activo !== false).map((p) => ({ id: p.id, nombre: nombreDe(p) }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    }
    const claveDe = (m) => m.referencia ? `${m.nombre_material} · ${m.referencia}` : m.nombre_material;
    async function cargarCatalogo() {
        // Supabase devuelve como máximo 1000 filas por consulta: se lee por páginas.
        const data = [];
        for (let desde = 0; ; desde += 1000) {
            const { data: pag, error } = await db().from('materiales_catalogo').select('id, nombre_material, referencia').order('id', { ascending: true }).range(desde, desde + 999);
            if (error) throw error;
            data.push(...(pag || []));
            if (!pag || pag.length < 1000) break;
        }
        catalogo = data.slice().sort((a, b) => String(a.nombre_material).localeCompare(String(b.nombre_material), 'es', { sensitivity: 'base' }));
        claveCat = new Map(catalogo.map((m) => [norm(claveDe(m)), m]));
        const dm = document.getElementById('par-materiales-dl');
        if (dm) dm.innerHTML = catalogo.map((m) => `<option value="${esc(claveDe(m))}"></option>`).join('');
        const dr = document.getElementById('par-referencias-dl');
        if (dr) dr.innerHTML = catalogo.filter((m) => m.referencia).map((m) => `<option value="${esc(m.referencia)}" label="${esc(m.nombre_material)}"></option>`).join('');
    }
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

    async function cargar() {
        const cont = document.getElementById('partes-lista');
        if (cont && !partes.length) cont.innerHTML = spinner;
        soloMios = leerSoloMios();
        bloqueo = leerBloqueo();
        pintarInterruptor();
        const [res] = await Promise.all([
            consultar((c) => db().from('partes_trabajo').select(c).order('fecha', { ascending: false }).order('created_at', { ascending: false }).limit(LIMITE)),
            cargarEmpleados().catch(() => {}),
            cargarCatalogo().catch(() => {}),
            cargarNube().catch(() => {}),
            (Ped() ? Ped().cargar(true) : Promise.resolve()).catch(() => {}),
            cargarHoras().catch(() => { horasFilas = null; }),
            Promise.resolve().then(() => horasAnio.clear()),   // las horas del año se vuelven a pedir al abrir la ventana
        ]);
        if (res.error) {
            if (cont) cont.innerHTML = `<div class="text-center mt-6 flex flex-col items-center gap-3"><p class="text-red-500">Error al cargar los partes: ${esc(res.error.message)}</p><button type="button" data-accion="reintentar" class="text-sm bg-slate-200 dark:bg-zinc-800 px-4 py-2 rounded-full font-medium">Reintentar</button></div>`;
            return;
        }
        partes = await conFijados(res.data || []);
        pintarLista();
        repintarHoras();
        reintentarNube();
        window.dispatchEvent(new CustomEvent('bomiRegistrosCambiados', { detail: { tipo: 'partes' } }));
    }

    // ---------- Horas de las 4 últimas semanas (semana ISO, de lunes a domingo; la actual incluida) ----------
    // Cada operario ve las suyas; Admin y SuperAdmin pueden elegir cualquier operario.
    // Debajo de las semanas salen las horas de cada día de la semana elegida (al principio, la actual),
    // y «Ver todo el año» abre una ventana con todas las semanas del año, de la última a la S1.
    const SEMANAS_HORAS = 4;
    const DIAS_CORTOS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
    let horasFilas = null;       // [{ fecha, partes_operarios: [...] }] de las últimas semanas (consulta propia)
    let horasDe = '';            // clave del operario elegido (vacío = yo)
    let semanaElegida = 0;       // 0 = la semana actual, 1 = la anterior...
    // "8", "8,5", "8.5", "8h", "8 h", "8 horas", "7:30", "7h30", "7h 30m" -> número de horas (null si no se entiende)
    function numHoras(v) {
        const t = String(v ?? '').toLowerCase().replace(/\s+/g, '').replace(/horas?|hrs?/g, 'h');
        if (!t) return null;
        let m = /^(\d{1,2})[:h](\d{1,2})m?(in)?$/.exec(t);
        if (m && +m[2] < 60) return +m[1] + (+m[2]) / 60;
        m = /^(\d+(?:[.,]\d+)?)h?$/.exec(t);
        return m ? Number(m[1].replace(',', '.')) : null;
    }
    const fmtHoras = (n) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 2 }) + ' h';
    const isoLocal = (d) => d.toLocaleDateString('sv-SE');
    const hoyIso = () => isoLocal(new Date());
    const masDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoLocal(d); };
    const diaMes = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');
    const semana = (lunesIso) => ({ desde: lunesIso, hasta: masDias(lunesIso, 6), num: semanaIso(lunesIso), horas: 0, sinNumero: 0 });
    function lunesDe(iso) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() || 7) - 1)); return isoLocal(d); }
    // Las 4 semanas: la actual y las 3 anteriores, de la más reciente a la más antigua.
    function semanasHoras() {
        const lunes = lunesDe(hoyIso());
        return Array.from({ length: SEMANAS_HORAS }, (_, i) => semana(masDias(lunes, -7 * i)));
    }
    // Año ISO (el de la semana; p. ej. el 31/12/2024 es la S1 de 2025) y lunes de la S1 de un año ISO.
    const anioIso = (iso) => Number(masDias(lunesDe(iso), 3).slice(0, 4));
    const lunesS1 = (anio) => lunesDe(`${anio}-01-04`);
    // Todas las semanas del año ISO hasta la actual, de la más reciente a la S1.
    function semanasAnio(anio) {
        const hoy = hoyIso(), out = [];
        for (let l = lunesS1(anio); anioIso(l) === anio && l <= hoy; l = masDias(l, 7)) out.unshift(semana(l));
        return out;
    }
    // Clave de un operario dentro de un parte: el empleado (por id o nombre) o, si no es empleado, su nombre.
    function claveOperario(o) {
        const emp = (o.operario_id && empleados.find((e) => e.id === o.operario_id)) || empleados.find((e) => norm(e.nombre) === norm(o.operario_nombre));
        return norm(emp ? emp.nombre : o.operario_nombre);
    }
    const consultaHoras = (desde, hasta) => db().from('partes_trabajo').select('id, fecha, partes_operarios ( operario_nombre, operario_id, horas )')
        .gte('fecha', desde).lte('fecha', hasta).limit(5000);
    async function cargarHoras() {
        const s = semanasHoras();
        const { data, error } = await consultaHoras(s[s.length - 1].desde, s[0].hasta);
        if (error) throw error;
        horasFilas = data || [];
    }
    const yoClave = () => norm(miNombre());
    const claveHoras = () => (esAdmin() && horasDe ? horasDe : yoClave());
    const esYo = (o) => (o.operario_id && o.operario_id === yo().id) || norm(o.operario_nombre) === yoClave();
    // Reparte las horas del operario por día y por semana. Devuelve { dias: Map(fecha -> horas), nombres }.
    function sumarHoras(filas, semanas, clave) {
        const dias = new Map(), nombres = new Map();
        const yc = yoClave();
        for (const p of filas) {
            const f = p.fecha && p.fecha.slice(0, 10);
            if (!f) continue;
            const sem = semanas.find((x) => f >= x.desde && f <= x.hasta);
            for (const o of (p.partes_operarios || [])) {
                const k = esYo(o) ? yc : claveOperario(o);
                if (!nombres.has(k)) nombres.set(k, o.operario_nombre);
                if (k !== clave || !sem) continue;
                const n = numHoras(o.horas);
                if (n == null) { if (String(o.horas ?? '').trim()) sem.sinNumero++; continue; }
                sem.horas += n;
                dias.set(f, (dias.get(f) || 0) + n);
            }
        }
        return { dias, nombres };
    }
    // Fila de los días de una semana (L a S; el domingo solo sale si ese domingo hay horas, porque no se trabaja).
    // Hoy va marcado; los días que aún no han llegado salen en gris.
    function htmlDias(sem, dias) {
        const hoy = hoyIso();
        const conDomingo = (dias.get(masDias(sem.desde, 6)) || 0) > 0;
        const cuantos = conDomingo ? 7 : 6;
        return `<div class="grid ${conDomingo ? 'grid-cols-7' : 'grid-cols-6'} gap-1" data-horas-dias="S${sem.num}">${DIAS_CORTOS.slice(0, cuantos).map((d, i) => {
            const f = masDias(sem.desde, i), h = dias.get(f) || 0, futuro = f > hoy, esHoy = f === hoy;
            const caja = esHoy ? 'ring-2 ring-blue-500 bg-white dark:bg-zinc-900' : (futuro ? 'opacity-40' : '');
            return `<div class="rounded-lg px-0.5 py-1 text-center ${caja}" title="${esc(fechaES(f))}${esHoy ? ' (hoy)' : ''}">
                <p class="text-[11px] leading-tight text-slate-500 dark:text-slate-400"><span class="font-bold">${d}</span> ${Number(f.slice(8))}</p>
                <p class="text-xs font-semibold ${h ? '' : 'text-slate-400 dark:text-zinc-500'}" data-horas-dia="${f}">${h ? esc(fmtHoras(h).replace(' h', '')) : '–'}</p>
            </div>`;
        }).join('')}</div>`;
    }
    // Cuadros de horas montados fuera de Partes (p. ej. en «Mi día»): se repintan junto al de Partes.
    const cuadrosHoras = new Set();
    function repintarHoras() {
        pintarHoras();
        for (const c of [...cuadrosHoras]) { if (c.isConnected) pintarHoras(c); else cuadrosHoras.delete(c); }
    }
    function pintarHoras(cont = document.getElementById('partes-horas')) {
        if (!cont) return;
        const semanas = semanasHoras();
        const desde = semanas[semanas.length - 1].desde, hasta = semanas[0].hasta;
        // Sin conexión (o si falló la consulta) se usan los partes ya cargados en la lista.
        const filas = (horasFilas || partes).filter((p) => p.fecha && p.fecha.slice(0, 10) >= desde && p.fecha.slice(0, 10) <= hasta);
        const yc = yoClave(), clave = claveHoras();
        const { dias, nombres } = sumarHoras(filas, semanas, clave);
        const sinNumero = semanas.reduce((a, x) => a + x.sinNumero, 0);
        if (semanaElegida >= semanas.length) semanaElegida = 0;
        const elegida = semanas[semanaElegida];
        let selector = '';
        if (esAdmin()) {
            empleados.forEach((e) => { const k = norm(e.nombre); if (!nombres.has(k)) nombres.set(k, e.nombre); });
            nombres.set(yc, miNombre());
            const opciones = [...nombres.entries()].filter(([k]) => k)
                .sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'es', { sensitivity: 'base' }));
            selector = `<select data-horas-operario aria-label="Operario" class="bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 rounded-full px-3 py-1 text-sm max-w-[60%]">${opciones.map(([k, n]) => `<option value="${esc(k)}"${k === clave ? ' selected' : ''}>${esc(k === yc ? n + ' (yo)' : n)}</option>`).join('')}</select>`;
        }
        const titulo = clave === yc ? 'Mis horas' : 'Horas';
        cont.innerHTML = `
            <div class="flex justify-between items-center gap-2 flex-wrap">
                <p class="text-sm font-semibold flex items-center gap-1"><span class="material-symbols-outlined text-[18px] text-blue-600 dark:text-blue-400">schedule</span>${titulo} · últimas ${SEMANAS_HORAS} semanas</p>
                ${selector}
            </div>
            <div class="grid grid-cols-4 gap-1.5" data-horas-semanas>
                ${semanas.map((x, i) => {
                    const sel = i === semanaElegida;
                    return `<button type="button" data-horas-semana="${i}" aria-pressed="${sel}" class="rounded-xl px-2 py-1.5 text-center ${sel ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-zinc-800'}" title="Del ${esc(fechaES(x.desde))} al ${esc(fechaES(x.hasta))}"><p class="text-xs font-bold ${sel ? '' : 'text-blue-800 dark:text-blue-200'}">S${x.num}</p><p class="text-sm font-semibold" data-horas="S${x.num}">${esc(fmtHoras(x.horas))}</p></button>`;
                }).join('')}
            </div>
            <div class="bg-slate-50 dark:bg-zinc-800/60 rounded-xl p-1.5 flex flex-col gap-1">
                <p class="text-[11px] text-slate-500 dark:text-slate-400 px-1">Semana ${elegida.num} · del ${esc(diaMes(elegida.desde))} al ${esc(diaMes(elegida.hasta))}</p>
                ${htmlDias(elegida, dias)}
            </div>
            <button type="button" data-abrir-anio class="self-center text-sm font-medium text-blue-700 dark:text-blue-300 flex items-center gap-1 px-3 py-1 rounded-full hover:bg-blue-50 dark:hover:bg-zinc-800"><span class="material-symbols-outlined text-[18px]">calendar_month</span> Ver todo el año</button>
            ${sinNumero ? `<p class="text-xs text-amber-700 dark:text-amber-300">${sinNumero === 1 ? 'Hay 1 parte' : `Hay ${sinNumero} partes`} con horas que no son un número y no se han sumado.</p>` : ''}`;
        cont.classList.remove('hidden');
    }

    // ---------- Ventana «Horas del año»: todas las semanas, de la última a la S1 ----------
    let anioVisto = null;            // año ISO que se está viendo
    const horasAnio = new Map();     // año -> filas de partes (para no volver a pedirlas al cambiar de año)
    let semanaAbierta = null;        // semana desplegada (número) para ver sus días
    function abrirAnio() {
        anioVisto = anioIso(hoyIso()); semanaAbierta = null;
        let m = document.getElementById('modal-horas-anio');
        if (!m) {
            document.body.insertAdjacentHTML('beforeend', `
                <div id="modal-horas-anio" class="hidden fixed inset-0 z-50 justify-center items-end sm:items-center sm:p-4 bg-black/50 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="horas-anio-titulo">
                    <div class="bg-white dark:bg-zinc-900 w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh]">
                        <div class="flex justify-between items-center px-6 pt-5 pb-3 border-b border-slate-200 dark:border-zinc-800 shrink-0">
                            <h3 id="horas-anio-titulo" class="font-semibold text-lg">Horas del año</h3>
                            <button type="button" data-anio="cerrar" aria-label="Cerrar" class="${BTN_ICON}"><span class="material-symbols-outlined">close</span></button>
                        </div>
                        <div id="horas-anio-cuerpo" class="flex flex-col gap-3 p-4 overflow-y-auto"></div>
                    </div>
                </div>`);
            m = document.getElementById('modal-horas-anio');
            // Escape también la cierra cuando se abre desde «Mi día» (sin haber entrado en Partes).
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && anioAbierto()) cerrarAnio(); });
            m.addEventListener('click', (e) => {
                if (e.target === m) { cerrarAnio(); return; }
                const b = e.target.closest('[data-anio]');
                if (!b) return;
                const a = b.dataset.anio;
                if (a === 'cerrar') cerrarAnio();
                else if (a === 'antes') { anioVisto--; semanaAbierta = null; pintarAnio(); }
                else if (a === 'despues') { anioVisto++; semanaAbierta = null; pintarAnio(); }
                else if (a === 'semana') { const n = Number(b.dataset.num); semanaAbierta = semanaAbierta === n ? null : n; pintarAnio(); }
            });
        }
        m.classList.remove('hidden'); m.classList.add('flex');
        pintarAnio();
    }
    function cerrarAnio() { const m = document.getElementById('modal-horas-anio'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
    const anioAbierto = () => { const m = document.getElementById('modal-horas-anio'); return !!m && m.classList.contains('flex'); };
    async function pintarAnio() {
        const cuerpo = document.getElementById('horas-anio-cuerpo');
        if (!cuerpo) return;
        const anio = anioVisto, actual = anioIso(hoyIso());
        if (!horasAnio.has(anio)) {
            cuerpo.innerHTML = spinner;
            const fin = masDias(lunesS1(anio + 1), -1);
            const { data, error } = await consultaHoras(lunesS1(anio), fin < hoyIso() ? fin : hoyIso()).then((r) => r, (ex) => ({ error: ex }));
            if (anio !== anioVisto || !anioAbierto()) return;
            if (error) { cuerpo.innerHTML = `<p class="text-sm text-red-600 dark:text-red-400 text-center py-6">No se pudieron cargar las horas del año: ${esc(mensajeError(error))}</p>`; return; }
            horasAnio.set(anio, data || []);
        }
        const semanas = semanasAnio(anio);
        const clave = claveHoras(), yc = yoClave();
        const { dias, nombres } = sumarHoras(horasAnio.get(anio), semanas, clave);
        const nombre = clave === yc ? 'Mis horas' : (nombres.get(clave) || (empleados.find((e) => norm(e.nombre) === clave) || {}).nombre || 'Horas');
        const total = semanas.reduce((a, x) => a + x.horas, 0);
        const conHoras = semanas.filter((x) => x.horas > 0).length;
        const maximo = Math.max(1, ...semanas.map((x) => x.horas));
        const sinNumero = semanas.reduce((a, x) => a + x.sinNumero, 0);
        const flecha = (accion, icono, activo, txt) => `<button type="button" data-anio="${accion}" aria-label="${txt}" ${activo ? '' : 'disabled'} class="${BTN_ICON} ${activo ? '' : 'opacity-30 pointer-events-none'}"><span class="material-symbols-outlined">${icono}</span></button>`;
        cuerpo.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                ${flecha('antes', 'chevron_left', anio > 2020, 'Año anterior')}
                <div class="text-center">
                    <p class="text-sm font-semibold">${esc(nombre)} · ${anio}</p>
                    <p class="text-2xl font-bold text-blue-700 dark:text-blue-300" data-horas-total-anio>${esc(fmtHoras(total))}</p>
                    <p class="text-xs text-slate-500 dark:text-slate-400">${conHoras ? `Media ${esc(fmtHoras(total / conHoras))} en las ${conHoras} semanas con horas` : 'Sin horas apuntadas este año'}</p>
                </div>
                ${flecha('despues', 'chevron_right', anio < actual, 'Año siguiente')}
            </div>
            ${sinNumero ? `<p class="text-xs text-amber-700 dark:text-amber-300">${sinNumero === 1 ? 'Hay 1 parte' : `Hay ${sinNumero} partes`} con horas que no son un número y no se han sumado.</p>` : ''}
            <ul class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl" data-horas-anio-lista>
                ${semanas.map((x) => {
                    const abierta = semanaAbierta === x.num, esActual = x.desde === lunesDe(hoyIso());
                    return `<li>
                        <button type="button" data-anio="semana" data-num="${x.num}" aria-expanded="${abierta}" class="w-full flex items-center gap-2 px-3 py-2 text-left">
                            <span class="w-10 shrink-0 text-xs font-bold text-blue-800 dark:text-blue-200">S${x.num}</span>
                            <span class="flex-1 min-w-0 flex flex-col gap-1">
                                <span class="text-xs text-slate-500 dark:text-slate-400">${esc(diaMes(x.desde))} – ${esc(diaMes(x.hasta))}${esActual ? ' · <strong class="text-blue-700 dark:text-blue-300">esta semana</strong>' : ''}</span>
                                <span class="h-1.5 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden"><span class="block h-full rounded-full bg-blue-500" style="width:${Math.round(x.horas / maximo * 100)}%"></span></span>
                            </span>
                            <span class="w-14 shrink-0 text-right text-sm font-semibold ${x.horas ? '' : 'text-slate-400 dark:text-zinc-500'}" data-horas-anio="S${x.num}">${esc(fmtHoras(x.horas))}</span>
                            <span class="material-symbols-outlined text-[18px] text-slate-400 transition-transform ${abierta ? 'rotate-90' : ''}">chevron_right</span>
                        </button>
                        ${abierta ? `<div class="px-2 pb-2">${htmlDias(x, dias)}</div>` : ''}
                    </li>`;
                }).join('')}
            </ul>`;
    }

    // ---------- Copia en la nube ----------
    async function cargarNube() {
        const { data, error } = await db().from('partes_pdf_nube').select('parte_id, enlace, guardado_at, destino');
        if (error) return;   // la tabla aún no existe: se trabaja sin copia en la nube
        nube = new Map((data || []).map((f) => [f.parte_id, f]));
    }

    function aBase64(bytes) {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }

    async function mensajeFuncion(error) {
        try { const d = await error.context.json(); if (d && d.error) return d.error; } catch (e) { /* sin cuerpo */ }
        if (error && error.name === 'FunctionsFetchError' && navigator.onLine) {
            return 'el servidor no responde. Comprueba en Supabase que la función «guardar-parte-nube» está publicada con ese nombre y con «Verify JWT» desactivado.';
        }
        return mensajeError(error);
    }

    // Dibuja el PDF del parte bloqueado (el mismo que se descarga) y lo manda a la Edge Function, que lo guarda en Drive o en el disco de la oficina.
    async function guardarEnNube(id) {
        const p = partes.find((x) => x.id === id);
        if (!p || !p.bloqueado || !esAdmin() || nube.has(id) || nubeEnviando.has(id)) return;
        nubeEnviando.add(id); nubeIntentados.add(id); nubeErrores.delete(id);
        pintarNube(id);
        try {
            let imgFirma = '';
            try { imgFirma = await cargarFirma(id); } catch (ex) { /* sin firma */ }
            const bytes = await window.BomiPdf.crear(itemsPdf(p, imgFirma));
            const { data, error } = await db().functions.invoke('guardar-parte-nube', { body: { parte_id: id, pdf_base64: aBase64(bytes), nombre: nombrePdf(p), operario: primerOperario(p) } });
            if (error) throw new Error(await mensajeFuncion(error));
            if (data && data.estado === 'sin_configurar') nubeSinConfigurar = true;
            else if (data && data.estado === 'guardado') nube.set(id, data);
            else throw new Error((data && data.error) || 'Respuesta inesperada del servidor.');
        } catch (ex) {
            nubeErrores.set(id, (ex && ex.message) || 'Error inesperado');
        } finally {
            nubeEnviando.delete(id);
            pintarNube(id);
        }
    }

    // Partes bloqueados hace poco que aún no están en la nube (por ejemplo, se bloquearon sin señal): se reintentan una vez por sesión.
    async function reintentarNube() {
        if (!esAdmin() || nubeSinConfigurar || !navigator.onLine) return;
        const desde = Date.now() - NUBE_DIAS_REINTENTO * 86400000;
        const pendientes = partes.filter((p) => p.bloqueado && !nube.has(p.id) && !nubeIntentados.has(p.id) && p.bloqueado_at && new Date(p.bloqueado_at) >= desde);
        for (const p of pendientes) {
            if (nubeSinConfigurar) break;
            await guardarEnNube(p.id);
        }
    }

    function htmlNube(p) {
        if (!p.bloqueado) return '';
        const f = nube.get(p.id);
        const icono = (i, cls) => `<span class="material-symbols-outlined text-[16px] ${cls}">${i}</span>`;
        let txt;
        if (f) {
            txt = `${icono('cloud_done', 'text-green-600 dark:text-green-400')}<span>PDF guardado en Google Drive${f.guardado_at ? ' · ' + esc(fechaHora(f.guardado_at)) : ''}</span>`
                + (f.enlace && /^https:\/\//.test(f.enlace) ? ` <a href="${esc(f.enlace)}" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline font-medium">Abrir</a>` : '');
        } else if (!esAdmin()) {
            return '';
        } else if (nubeEnviando.has(p.id)) {
            txt = `${icono('sync', 'animate-spin text-blue-600')}<span>Guardando el PDF en la nube...</span>`;
        } else if (nubeSinConfigurar) {
            txt = `${icono('cloud_off', 'text-slate-400')}<span>La copia en la nube aún no está configurada.</span>`;
        } else {
            const e = nubeErrores.get(p.id);
            txt = `${icono('cloud_upload', 'text-amber-600 dark:text-amber-400')}<span>${e ? 'No se pudo guardar en la nube: ' + esc(e) : 'PDF aún no guardado en la nube.'}</span>`
                + ` <button type="button" data-accion="guardar-nube" data-id="${esc(p.id)}" class="text-blue-600 dark:text-blue-400 hover:underline font-medium">${e ? 'Reintentar' : 'Guardar ahora'}</button>`;
        }
        return `<p class="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-1">${txt}</p>`;
    }
    function pintarNube(id) {
        const el = document.getElementById('par-nube');
        if (!el || modo !== 'ver' || !actual || actual.id !== id) return;
        const p = partes.find((x) => x.id === id);
        if (p) el.innerHTML = htmlNube(p);
    }

    // La firma es pesada: no viaja con la lista, se pide al ver, editar o descargar.
    async function cargarFirma(id) {
        const { data, error } = await db().from('partes_trabajo').select('firma_digital').eq('id', id).limit(1);
        if (error) throw error;
        return imagenSegura(data && data[0] && data[0].firma_digital);
    }

    // ---------- Formulario ----------
    function htmlOperario(o) {
        return `
        <div class="grid grid-cols-[1fr_5.5rem_auto] gap-2 items-center" data-operario>
            <input type="text" list="par-operarios-dl" autocomplete="off" data-campo="nombre" aria-label="Operario" placeholder="Operario" value="${esc(o?.nombre ?? '')}" class="${INPUT}">
            <input type="text" inputmode="decimal" maxlength="5" autocomplete="off" data-campo="horas" aria-label="Horas" placeholder="Horas (5,5)" title="Solo números: 8, 5,5 o 6,5" value="${esc(o?.horas ?? '')}" class="${INPUT}">
            <button type="button" data-accion="quitar-operario" aria-label="Quitar operario" title="Quitar operario" class="${BTN_DANGER}"><span class="material-symbols-outlined text-[20px]">close</span></button>
        </div>`;
    }
    function htmlMaterial(m) {
        return `
        <div class="grid grid-cols-[4.5rem_1fr_auto] gap-2 items-start" data-material${m && m.id ? ` data-existente="1" data-aportado="${esc(m.aportado_por ?? '')}"` : ''}>
            <input type="number" inputmode="decimal" min="0" step="any" data-campo="cantidad" aria-label="Cantidad" placeholder="Cant." value="${esc(m?.unidades ?? '')}" class="${INPUT} !px-2">
            <div class="flex flex-col gap-2 min-w-0">
                <input type="text" list="par-materiales-dl" autocomplete="off" data-campo="material" aria-label="Material" placeholder="Material (escribe o elige)" value="${esc(m?.material ?? '')}" class="${INPUT}">
                <input type="text" list="par-referencias-dl" autocomplete="off" data-campo="referencia" aria-label="Referencia" placeholder="Referencia (opcional)" value="${esc(m?.referencia ?? '')}" class="${INPUT}">
            </div>
            <button type="button" data-accion="quitar-material" aria-label="Quitar material" title="Quitar material" class="${BTN_DANGER} mt-1"><span class="material-symbols-outlined text-[20px]">close</span></button>
        </div>`;
    }

    function htmlFormulario(p) {
        const os = p ? ops(p).map((o) => ({ nombre: o.operario_nombre, horas: o.horas })) : [{ nombre: miNombre(), horas: '' }];
        const ms = p ? mats(p) : [];
        return `
            <div class="flex flex-col gap-1">
                <label for="par-cliente" class="text-xs font-medium">Cliente</label>
                <input id="par-cliente" type="text" autocomplete="off" value="${esc(p?.cliente)}" placeholder="Elige uno existente o escribe uno nuevo" class="${INPUT}">
            </div>
            <div class="flex flex-col gap-1">
                <label for="par-obra" class="text-xs font-medium">Obra</label>
                <input id="par-obra" type="text" autocomplete="off" value="${esc(p?.obra)}" placeholder="Elige o escribe una (si la dejas vacía, se usa la dirección)" class="${INPUT}">
            </div>
            <!-- Enlace de Google Maps: al pegarlo se rellenan dirección y localidad (igual que en la tarea del Diario, ver api/maps.js) -->
            <div class="flex flex-col gap-1">
                <label for="par-maps" class="text-xs font-medium">Enlace de Google Maps (opcional)</label>
                <div class="flex gap-2">
                    <input id="par-maps" type="text" inputmode="url" autocomplete="off" placeholder="Pega aquí el enlace que te han enviado" class="min-w-0 flex-1 bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 rounded-xl p-3 text-sm">
                    <button type="button" data-accion="pegar-maps" class="shrink-0 bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 px-3 rounded-full text-sm font-medium flex items-center gap-1"><span class="material-symbols-outlined text-[18px]">content_paste</span> Pegar</button>
                </div>
                <p id="par-maps-estado" class="hidden text-xs"></p>
            </div>
            <div class="flex flex-col sm:flex-row gap-3">
                <div class="flex flex-col gap-1 flex-1 min-w-0"><label for="par-direccion" class="text-xs font-medium">Dirección</label><input id="par-direccion" type="text" autocomplete="off" placeholder="Busca la obra por dirección" value="${esc(p?.direccion)}" class="${INPUT} read-only:opacity-70"></div>
                <div class="flex flex-col gap-1 flex-1 min-w-0"><label for="par-localidad" class="text-xs font-medium">Localidad</label><input id="par-localidad" type="text" autocomplete="off" value="${esc(p?.localidad)}" class="${INPUT} read-only:opacity-70"></div>
            </div>
            <p id="par-hint" class="hidden text-xs text-slate-500 bg-slate-100 dark:bg-zinc-800 rounded-xl p-3"></p>
            <div class="flex flex-col gap-1">
                <label for="par-fecha" class="text-xs font-medium">Fecha</label>
                <input id="par-fecha" type="date" required value="${esc(p?.fecha || hoy())}" class="${INPUT}">
            </div>
            <label class="flex items-start gap-3 rounded-xl border-2 border-slate-300 dark:border-zinc-700 p-3 ${conFuera ? 'cursor-pointer' : 'opacity-70'} has-[:checked]:border-orange-500 has-[:checked]:bg-orange-50 dark:has-[:checked]:bg-orange-950">
                <input id="par-fuera" type="checkbox" ${fuera(p) ? 'checked' : ''} ${conFuera ? '' : 'disabled'} class="mt-0.5 w-5 h-5 shrink-0 accent-orange-500">
                <span class="flex flex-col gap-0.5 min-w-0">
                    <span class="text-sm font-semibold flex items-center gap-1"><span class="material-symbols-outlined text-[18px] text-orange-600 dark:text-orange-400">warning</span>Trabajo fuera de presupuesto</span>
                    <span class="text-xs text-slate-500 dark:text-slate-400">Márcalo si este trabajo no entra en el presupuesto de la obra.</span>
                    ${conFuera ? '' : '<span class="text-xs font-medium text-amber-700 dark:text-amber-300">Todavía no disponible: falta activar esta opción en la base de datos.</span>'}
                </span>
            </label>
            <p id="par-union" class="hidden text-sm text-blue-900 dark:text-blue-100 bg-blue-50 dark:bg-blue-950 rounded-xl p-3 flex gap-2" role="status"></p>
            <div class="flex flex-col gap-2">
                <div class="grid grid-cols-[1fr_5.5rem_auto] gap-2 text-xs font-medium"><span>Operario</span><span>Horas</span><span class="w-9"></span></div>
                <div id="par-operarios" class="flex flex-col gap-2">${os.map(htmlOperario).join('')}</div>
                <button type="button" data-accion="añadir-operario" class="${BTN_SEC} self-start"><span class="material-symbols-outlined text-[18px]">person_add</span> Añadir operario</button>
            </div>
            <div class="flex flex-col gap-1">
                <div class="flex justify-between items-center">
                    <label for="par-detalle" class="text-xs font-medium">Trabajo realizado</label>
                    <button type="button" id="par-dictar" data-accion="dictar" class="${BTN_SEC} !py-1 !px-3 text-xs"><span class="material-symbols-outlined text-[16px]">mic</span> <span id="par-dictar-txt">Dictar</span></button>
                </div>
                <textarea id="par-detalle" rows="6" class="${INPUT}" placeholder="Describe el trabajo realizado (escribe o dicta)...">${esc(p?.detalle_trabajo)}</textarea>
                <p id="par-dictado-aviso" class="hidden text-xs text-slate-500"></p>
            </div>
            <div class="flex flex-col gap-2">
                <span class="text-xs font-medium">Material utilizado</span>
                <div id="par-materiales" class="flex flex-col gap-3">${ms.map(htmlMaterial).join('')}</div>
                <button type="button" data-accion="añadir-material" class="${BTN_SEC} self-start"><span class="material-symbols-outlined text-[18px]">add</span> Añadir material</button>
            </div>
            <div class="flex flex-col gap-2">
                <span class="text-xs font-medium">Firma del cliente <span class="font-normal text-slate-500">(solo si es necesaria)</span></span>
                <div id="par-firma" class="flex flex-col gap-2 items-start"></div>
            </div>
            <p id="par-error" class="hidden text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-xl p-3" role="alert"></p>
            <div class="flex justify-end gap-3">
                <button type="button" data-accion="cerrar" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cancelar</button>
                <button type="submit" id="par-guardar" class="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-6 py-2 rounded-full font-medium">Guardar</button>
            </div>`;
    }

    function pintarFirmaForm() {
        const cont = document.getElementById('par-firma');
        if (!cont) return;
        const img = firma.quitada ? '' : firma.url;
        cont.innerHTML = `
            ${img ? `<img src="${esc(img)}" alt="Firma" class="max-h-32 max-w-full object-contain bg-white rounded-xl border border-slate-200 dark:border-zinc-700">` : ''}
            <div class="flex flex-wrap gap-2">
                <button type="button" data-accion="firmar" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">draw</span> ${img ? 'Cambiar firma' : 'Firmar'}</button>
                ${img ? `<button type="button" data-accion="quitar-firma" class="${BTN_SEC} text-red-600 dark:text-red-400"><span class="material-symbols-outlined text-[18px]">delete</span> Quitar</button>` : ''}
            </div>`;
    }

    function actualizarDatalists() {
        const dlc = document.getElementById('par-clientes-dl');
        if (dlc) dlc.innerHTML = clientes.map((c) => `<option value="${esc(c.nombre)}"></option>`).join('');
        const dlo = document.getElementById('par-obras-dl');
        if (dlo) {
            const cli = clientePorNombre(val('par-cliente'));
            const obras = cli ? cli.obras : (val('par-cliente') ? [] : clientes.flatMap((c) => c.obras));
            const vistos = new Set();
            dlo.innerHTML = obras.filter((o) => { const k = norm(o.nombre); if (vistos.has(k)) return false; vistos.add(k); return true; })
                .map((o) => `<option value="${esc(o.nombre)}"></option>`).join('');
        }
        const dle = document.getElementById('par-operarios-dl');
        if (dle) dle.innerHTML = empleados.map((e) => `<option value="${esc(e.nombre)}"></option>`).join('');
    }

    // ENLACE DE GOOGLE MAPS en el parte -> dirección y localidad (mismo servicio que la tarea del Diario y la obra: api/maps.js)
    let mapsUltimo = '';
    let mapsTimer = null;
    function estadoMaps(texto, tipo) {
        const p = document.getElementById('par-maps-estado');
        if (!p) return;
        p.textContent = texto || '';
        p.classList.toggle('hidden', !texto);
        p.classList.remove('text-red-600', 'dark:text-red-400', 'text-amber-600', 'dark:text-amber-400', 'text-slate-500', 'dark:text-slate-400', 'text-green-600', 'dark:text-green-400');
        const color = { error: ['text-red-600', 'dark:text-red-400'], aviso: ['text-amber-600', 'dark:text-amber-400'], ok: ['text-green-600', 'dark:text-green-400'] }[tipo] || ['text-slate-500', 'dark:text-slate-400'];
        p.classList.add(...color);
    }
    async function leerMaps(texto) {
        texto = String(texto || '').trim();
        if (!texto || texto === mapsUltimo) return;
        if (!/https?:\/\//i.test(texto)) { estadoMaps('Eso no parece un enlace. Copia el enlace de Google Maps y vuelve a pegarlo.', 'error'); return; }
        const inDir = document.getElementById('par-direccion');
        const inLoc = document.getElementById('par-localidad');
        if (inDir.readOnly) { estadoMaps('La obra elegida ya tiene su dirección. Si es otro sitio, escribe una obra nueva y vuelve a pegar el enlace.', 'aviso'); return; }
        mapsUltimo = texto;
        if (navigator.onLine === false) { estadoMaps('Sin conexión: escribe la dirección a mano o inténtalo cuando haya señal.', 'error'); mapsUltimo = ''; return; }
        estadoMaps('Buscando la dirección...');
        const form = modo;
        try {
            const r = await fetch('/api/maps?texto=' + encodeURIComponent(texto));
            const d = await r.json().catch(() => ({}));
            if (modo !== form || !document.getElementById('par-maps') || mapsUltimo !== texto) return; // ventana cerrada o enlace cambiado
            if (!r.ok) throw new Error(d.error || 'No se pudo leer el enlace.');
            if (!d.direccion && !d.localidad) throw new Error('No he podido sacar la dirección de ese enlace. Escríbela a mano.');
            // Si el enlace es de un negocio y la obra está vacía, se propone su nombre como obra.
            const inObra = document.getElementById('par-obra');
            if (d.nombre && inObra && !inObra.value.trim()) { inObra.value = d.nombre; sincronizar('obra'); }
            if (inDir.readOnly) { estadoMaps('Esa obra ya existe: se usan su dirección y localidad.', 'ok'); return; }
            if (d.direccion) inDir.value = d.direccion;
            if (d.localidad) inLoc.value = d.localidad;
            if (d.aproximada) estadoMaps('Dirección rellenada. Repásala: es la más cercana al punto del mapa.', 'aviso');
            else estadoMaps('Dirección y localidad rellenadas.', 'ok');
        } catch (ex) {
            mapsUltimo = '';
            estadoMaps(ex && ex.message && !/fetch|network/i.test(ex.message) ? ex.message : 'No se pudo leer el enlace. Escribe la dirección a mano.', 'error');
        }
    }
    async function pegarMaps() {
        const inp = document.getElementById('par-maps');
        if (!inp) return;
        try {
            const t = await navigator.clipboard.readText();
            if (!t || !t.trim()) throw new Error('vacío');
            inp.value = t.trim();
            leerMaps(inp.value);
        } catch (e) {
            inp.focus();
            estadoMaps('No he podido leer lo copiado. Mantén pulsado en la casilla y elige «Pegar».', 'aviso');
        }
    }

    function sincronizar(origen) {
        const inCli = document.getElementById('par-cliente');
        const inObra = document.getElementById('par-obra');
        const inDir = document.getElementById('par-direccion');
        const inLoc = document.getElementById('par-localidad');
        const hint = document.getElementById('par-hint');
        if (!inCli) return;
        let cli = clientePorNombre(inCli.value);
        const obraTxt = inObra.value;
        let obra = null;
        let obraAmbigua = false;
        if (cli) obra = cli.obras.find((o) => norm(o.nombre) === norm(obraTxt)) || null;
        else if (!norm(inCli.value) && norm(obraTxt)) {
            // Sin cliente: si el nombre de la obra identifica una sola, se completa también el cliente.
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
        avisarUnion();
    }

    // Parte nuevo: si ese día ya hay un parte sin bloquear en la misma obra, el operario elige si añadir lo suyo a ese parte
    // o crear uno nuevo. Si ya figura en él como operario, elige entre modificar ese parte, crear uno nuevo o cancelar.
    // Se mira con los partes de la lista; al guardar decide el servidor (crear_parte), que también une los guardados sin conexión.
    function avisarUnion() {
        const fecha = val('par-fecha'), obra = norm(val('par-obra')), cli = norm(val('par-cliente'));
        const fueraForm = !!document.getElementById('par-fuera')?.checked;
        let abierto = null, bloqueado = false;
        if (modo === 'nuevo' && fecha && obra) {
            // Un parte fuera de presupuesto solo se une con otro fuera de presupuesto, y uno normal solo con otro normal.
            const mismos = partes.filter((p) => p.fecha === fecha && norm(p.obra) === obra && norm(p.cliente) === cli && fuera(p) === fueraForm);
            abierto = mismos.filter((p) => !p.bloqueado).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0] || null;
            bloqueado = !abierto && mismos.length > 0;
        }
        if (!abierto) union = bloqueado ? { bloqueado: true, fecha } : null;
        else if (!union || union.id !== abierto.id) {
            const mias = ops(abierto).filter((o) => (o.operario_id && o.operario_id === yo().id) || norm(o.operario_nombre) === norm(miNombre()));
            union = { id: abierto.id, fecha, figuro: mias.length > 0, horas: mias.map((o) => o.horas).filter(Boolean).join(' + '),
                quienes: ops(abierto).map((o) => o.operario_nombre).filter(Boolean).join(', ') || abierto.created_by || 'otro operario',
                firma: null, eleccion: mias.length ? null : 'unir' };
            const u = union;
            tieneFirma(abierto.id).then((v) => { u.firma = v; if (union === u) pintarUnion(); });
        }
        pintarUnion();
    }
    async function tieneFirma(id) {
        try {
            const { data, error } = await db().from('partes_trabajo').select('id').eq('id', id).not('firma_digital', 'is', null).limit(1);
            return error ? null : !!(data && data.length);
        } catch (e) { return null; }   // sin conexión: no se sabe (decide el servidor)
    }
    // Ese parte ya tiene firma y se quiere añadir otra: no caben dos firmas, se creará un parte nuevo.
    const firmaChoca = () => !!union && union.eleccion === 'unir' && union.firma === true;
    function pintarUnion() {
        const el = document.getElementById('par-union');
        if (!el) return;
        const u = union;
        const opcion = (accion, texto, activa) => `<button type="button" data-accion="${accion}" aria-pressed="${activa}" class="text-sm px-4 py-2 rounded-full font-medium border ${activa ? 'bg-blue-600 border-blue-600 text-white' : 'border-blue-600 text-blue-700 dark:text-blue-300'}">${texto}</button>`;
        let html = '';
        if (u && u.bloqueado) html = `<p>El parte del ${esc(fechaES(u.fecha))} en esta obra ya está bloqueado: se creará un parte nuevo.</p>`;
        else if (u && u.figuro && u.eleccion !== 'nuevo') {
            html = `<p>Ya hay un parte del ${esc(fechaES(u.fecha))} en esta obra y <strong>ya figuras en él como operario</strong> ${u.horas ? `con ${esc(u.horas)} horas` : 'sin horas apuntadas'}. ¿Qué quieres hacer?</p>
                <div class="flex flex-wrap gap-2">${opcion('union-modificar', 'Modificar ese parte', false)}${opcion('union-nuevo', 'Crear parte nuevo', false)}${opcion('cerrar', 'Cancelar', false)}</div>`;
        } else if (u && u.figuro) {
            html = `<p>Se creará un parte nuevo, aparte del que ya hay ese día en esta obra.</p><div>${opcion('union-volver', 'Cambiar', false)}</div>`;
        } else if (u) {
            html = `<p>Ya hay un parte del ${esc(fechaES(u.fecha))} en esta obra (${esc(u.quienes)}). ¿Qué quieres hacer?</p>
                <div class="flex flex-wrap gap-2">${opcion('union-unir', 'Añadir a ese parte', u.eleccion === 'unir')}${opcion('union-nuevo', 'Crear parte nuevo', u.eleccion === 'nuevo')}</div>
                <p class="text-xs">${u.eleccion === 'unir' ? 'Lo que escribas se añadirá a ese parte con tu nombre, y figurarás como operario.' : 'Se creará un parte nuevo, aparte del que ya hay.'}</p>
                ${u.eleccion === 'unir' ? htmlSumaHoras(u) : ''}
                ${u.eleccion === 'unir' && u.firma ? '<p class="text-xs font-semibold">Ese parte ya tiene la firma del cliente: si añades una firma, se creará un parte nuevo.</p>' : ''}`;
        }
        el.innerHTML = html ? `<span class="material-symbols-outlined text-[20px] shrink-0">group</span><div class="flex flex-col gap-2 min-w-0">${html}</div>` : '';
        el.classList.toggle('hidden', !html);
    }
    // Al añadir a un parte que ya existe, el operario que ya figura en él no se repite: sus horas se suman.
    function htmlSumaHoras(u) {
        const p = partes.find((x) => x.id === u.id);
        if (!p) return '';
        const lineas = [];
        for (const o of leerOperarios()) {
            const nueva = numHoras(o.horas);
            const ya = ops(p).find((x) => norm(x.operario_nombre) === norm(o.nombre));
            const vieja = ya ? numHoras(ya.horas) : null;
            if (!ya || nueva == null || vieja == null) continue;
            lineas.push(`<strong>${esc(o.nombre)}</strong> ya tiene ${esc(fmtHoras(vieja))} en ese parte: se sumarán (${esc(fmtHoras(vieja))} + ${esc(fmtHoras(nueva))} = <strong>${esc(fmtHoras(vieja + nueva))}</strong>).`
                + (vieja + nueva > 24 ? ' <span class="text-red-700 dark:text-red-300 font-semibold">Pasa de 24 horas: revisa las horas.</span>' : ''));
        }
        return lineas.length ? `<p class="text-xs bg-white/70 dark:bg-zinc-900/60 rounded-lg p-2 flex flex-col gap-1" data-suma-horas>${lineas.map((l) => `<span>${l}</span>`).join('')}</p>` : '';
    }
    function elegirUnion(accion) {
        if (!union || union.bloqueado) return;
        if (accion === 'union-modificar') { const id = union.id; cerrarModal(); abrirFormulario('editar', id); return; }
        union.eleccion = accion === 'union-unir' ? 'unir' : accion === 'union-nuevo' ? 'nuevo' : null;
        if (union.eleccion === 'unir' && union.firma && firma.url && !firma.quitada) {
            alert('Ese parte ya tiene la firma del cliente. Como has añadido una firma, se creará un parte nuevo.');
            union.eleccion = 'nuevo';
        }
        pintarUnion();
    }

    // Material ↔ referencia: al elegir un material de la lista se rellena la referencia, y al elegir una referencia se rellena el material.
    function materialCambiado(inp) {
        const fila = inp.closest('[data-material]');
        if (!fila) return;
        const ref = fila.querySelector('[data-campo=referencia]');
        const hallado = claveCat.get(norm(inp.value));
        if (hallado) {
            inp.value = hallado.nombre_material;
            if (hallado.referencia) { ref.value = hallado.referencia; ref.dataset.auto = '1'; }
            else if (ref.dataset.auto === '1') { ref.value = ''; ref.dataset.auto = ''; }
            return;
        }
        const mismos = catalogo.filter((m) => norm(m.nombre_material) === norm(inp.value));
        if (mismos.length === 1 && mismos[0].referencia && !ref.value.trim()) { ref.value = mismos[0].referencia; ref.dataset.auto = '1'; }
        else if (ref.dataset.auto === '1' && !mismos.length) { ref.value = ''; ref.dataset.auto = ''; }
    }
    function referenciaCambiada(inp) {
        const fila = inp.closest('[data-material]');
        if (!fila) return;
        inp.dataset.auto = '';
        const mat = fila.querySelector('[data-campo=material]');
        const coinc = catalogo.filter((m) => m.referencia && norm(m.referencia) === norm(inp.value));
        if (coinc.length === 1) { inp.value = coinc[0].referencia; mat.value = coinc[0].nombre_material; }
    }

    function leerOperarios() {
        return [...document.querySelectorAll('#par-operarios [data-operario]')].map((f) => ({
            nombre: f.querySelector('[data-campo=nombre]').value.trim(),
            horas: f.querySelector('[data-campo=horas]').value.trim(),
        })).filter((o) => o.nombre || o.horas);
    }
    function leerMateriales() {
        return [...document.querySelectorAll('#par-materiales [data-material]')].map((f) => ({
            cantidad: f.querySelector('[data-campo=cantidad]').value.trim(),
            material: f.querySelector('[data-campo=material]').value.trim(),
            referencia: f.querySelector('[data-campo=referencia]').value.trim(),
            // Quién añadió cada material: el de las líneas que ya estaban se conserva; las nuevas son de quien guarda.
            aportado: f.dataset.existente ? (f.dataset.aportado || null) : miNombre(),
        })).filter((m) => m.cantidad || m.material || m.referencia);
    }

    // ---------- Dictado por voz ----------
    function soporteDictado() { return window.SpeechRecognition || window.webkitSpeechRecognition; }
    function pintarDictado() {
        const t = document.getElementById('par-dictar-txt');
        const b = document.getElementById('par-dictar');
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
        const p = document.getElementById('par-dictado-aviso');
        if (!p) return;
        p.textContent = txt || '';
        p.classList.toggle('hidden', !txt);
    }
    function alternarDictado() {
        const SR = soporteDictado();
        if (!SR) { avisoDictado('Tu navegador no permite dictar por voz. Prueba con Chrome o Safari actualizados.'); return; }
        if (escuchando) { pararDictado(); return; }
        avisoDictado('');
        const rec = new SR();
        rec.lang = 'es-ES'; rec.continuous = true; rec.interimResults = false;
        rec.onresult = (ev) => {
            const area = document.getElementById('par-detalle');
            if (!area) return;
            let nuevo = '';
            for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) nuevo += ev.results[i][0].transcript + ' ';
            nuevo = nuevo.trim();
            if (nuevo) area.value = (area.value.trim() ? area.value.trimEnd() + ' ' : '') + nuevo;
        };
        rec.onerror = (ev) => {
            if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') avisoDictado('No hay permiso para usar el micrófono. Actívalo en los ajustes del navegador.');
            else if (ev.error === 'no-speech') avisoDictado('No se oyó nada. Inténtalo de nuevo.');
            else if (ev.error !== 'aborted') avisoDictado('No se pudo dictar (' + ev.error + ').');
            pararDictado();
        };
        rec.onend = () => { reconocimiento = null; escuchando = false; pintarDictado(); };
        reconocimiento = rec;
        try { rec.start(); escuchando = true; pintarDictado(); } catch (e) { avisoDictado('No se pudo iniciar el micrófono.'); reconocimiento = null; }
    }

    // ---------- Firma ----------
    let trazos = { dibujando: false, hayTrazo: false, ult: null };
    function abrirFirma() {
        const m = document.getElementById('modal-firma');
        m.classList.remove('hidden'); m.classList.add('flex');
        document.getElementById('firma-error').classList.add('hidden');
        const c = document.getElementById('firma-canvas');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = c.clientWidth || 320, h = c.clientHeight || 180;
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
        const g = c.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
        g.strokeStyle = '#0f172a'; g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round';
        trazos = { dibujando: false, hayTrazo: false, ult: null };
    }
    function cerrarFirma() { const m = document.getElementById('modal-firma'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
    function posFirma(e) { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function enlazarFirma() {
        const c = document.getElementById('firma-canvas');
        c.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            try { c.setPointerCapture(e.pointerId); } catch (x) { /* sin captura */ }
            trazos.dibujando = true; trazos.ult = posFirma(e);
            const g = c.getContext('2d'); g.beginPath(); g.arc(trazos.ult.x, trazos.ult.y, 1.1, 0, Math.PI * 2); g.fillStyle = '#0f172a'; g.fill();
            trazos.hayTrazo = true;
        });
        c.addEventListener('pointermove', (e) => {
            if (!trazos.dibujando) return;
            e.preventDefault();
            const p = posFirma(e), g = c.getContext('2d');
            g.beginPath(); g.moveTo(trazos.ult.x, trazos.ult.y); g.lineTo(p.x, p.y); g.stroke();
            trazos.ult = p; trazos.hayTrazo = true;
        });
        const fin = () => { trazos.dibujando = false; };
        c.addEventListener('pointerup', fin); c.addEventListener('pointercancel', fin); c.addEventListener('pointerleave', fin);
        document.getElementById('modal-firma').addEventListener('click', (e) => {
            const b = e.target.closest('[data-firma]');
            if (e.target.id === 'modal-firma') { cerrarFirma(); return; }
            if (!b) return;
            if (b.dataset.firma === 'cancelar') cerrarFirma();
            else if (b.dataset.firma === 'borrar') abrirFirma();
            else if (b.dataset.firma === 'aceptar') {
                if (!trazos.hayTrazo) { const er = document.getElementById('firma-error'); er.textContent = 'Dibuja la firma antes de aceptar.'; er.classList.remove('hidden'); return; }
                firma = { url: c.toDataURL('image/png'), quitada: false, cambiada: true };
                cerrarFirma();
                pintarFirmaForm();
            }
        });
    }

    // ---------- Modal ----------
    function mostrarModal(titulo) {
        document.getElementById('modal-parte-titulo').textContent = titulo;
        const m = document.getElementById('modal-parte');
        m.classList.remove('hidden'); m.classList.add('flex');
    }
    function cerrarModal() {
        pararDictado(); cerrarFirma();
        const m = document.getElementById('modal-parte');
        if (!m) return;
        m.classList.add('hidden'); m.classList.remove('flex');
        modo = null; actual = null; obraAutorrellena = false; union = null;
    }

    // Al pulsar + la ventana sale AL MOMENTO (con «Cargando…» si hace falta) y nunca se queda esperando a la red:
    // - lo que ya está cargado (clientes, empleados, catálogo) se usa tal cual y se refresca por detrás;
    // - lo que aún no está se espera como mucho ESPERA_MAX y, si no llega, se abre igual y se completa al llegar.
    // Así, con poca cobertura, el botón ya no parece que «no hace nada». Un segundo toque mientras carga no abre otra.
    const ESPERA_MAX = 5000;
    let apertura = 0;        // cada apertura tiene su número: si se cierra o se abre otra, la anterior se abandona
    let abriendo = 0;        // número de la apertura que está cargando (0 = ninguna)
    const conTope = (pr, ms) => Promise.race([pr, new Promise((r) => setTimeout(r, ms))]);
    const suave = (pr) => pr.then((v) => ({ v }), (e) => ({ e }));   // no rechaza: devuelve { v } o { e }
    function htmlCargando() {
        return `${spinner}<p class="text-center text-sm text-slate-500 -mt-2">Cargando…</p>
            <div class="flex justify-end"><button type="button" data-accion="cerrar" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cancelar</button></div>`;
    }

    async function abrirFormulario(m, id, datos) {
        const p = id ? partes.find((x) => x.id === id) : null;
        if (m === 'editar' && (!p || !puedeEditar(p))) return;
        const modalEl = document.getElementById('modal-parte');
        const visible = () => !!modalEl && !modalEl.classList.contains('hidden');
        if (abriendo && visible()) return;   // doble toque mientras carga
        const yo = ++apertura;
        abriendo = yo;
        const sigue = () => yo === apertura && visible();
        try {
            // Respuesta inmediata al toque.
            modo = 'cargando'; actual = null;   // con modo puesto, Escape y el botón atrás también la cierran
            document.getElementById('form-parte').innerHTML = htmlCargando();
            mostrarModal(m === 'nuevo' ? 'Nuevo parte' : 'Editar parte');
            const cli = clientesViejos ? suave(cargarClientes()) : null;
            const emp = suave(cargarEmpleados());
            const cat = suave(cargarCatalogo());
            const fir = p ? suave(cargarFirma(p.id)) : Promise.resolve({ v: '' });
            // Solo se espera (con tope) lo que aún no estaba cargado; lo demás se refresca por detrás
            // y, al llegar, se actualizan las sugerencias del formulario si sigue abierto.
            const esperar = [];
            if (cli && !clientes.length) esperar.push(cli);
            if (!empleados.length) esperar.push(emp);
            if (!catalogo.length) esperar.push(cat);
            Promise.all([cli, emp, cat]).then(() => { if (sigue() && modo === m) actualizarDatalists(); });
            const res = esperar.length ? await conTope(Promise.all(esperar), ESPERA_MAX) : [];
            // Sin conexión se abre igual con lo que ya había (un parte nuevo se puede guardar en el móvil).
            // Otro tipo de fallo (permisos...) sí se avisa, como antes. El catálogo nunca impide abrir.
            const esRed = (ex) => !!(window.BomiOffline && window.BomiOffline.esRed(ex));
            const fallo = (res || []).find((r, i) => r && r.e && esperar[i] !== cat && !esRed(r.e));
            if (fallo) throw fallo.e;
            // La firma solo hace falta al editar (que ya exige conexión): se espera sin tope.
            const f = await fir;
            if (f.e) throw f.e;
            if (!sigue()) return;   // se cerró (o se abrió otra cosa) mientras cargaba
            firma = { url: f.v || '', quitada: false, cambiada: false };
        } catch (ex) {
            if (!sigue()) return;
            cerrarModal();
            alert('No se pudieron cargar los datos: ' + mensajeError(ex));
            return;
        } finally { if (abriendo === yo) abriendo = 0; }
        modo = m; actual = p; obraAutorrellena = false; union = null;
        clearTimeout(mapsTimer); mapsUltimo = '';
        document.getElementById('form-parte').innerHTML = htmlFormulario(p);
        mostrarModal(m === 'nuevo' ? 'Nuevo parte' : 'Editar parte');
        actualizarDatalists();
        if (!p && datos) { // nuevo parte con los datos de otro registro (p. ej. una tarea del Diario)
            document.getElementById('par-cliente').value = datos.cliente || '';
            document.getElementById('par-obra').value = datos.obra || '';
            document.getElementById('par-direccion').value = datos.direccion || '';
            document.getElementById('par-localidad').value = datos.localidad || '';
            document.getElementById('par-detalle').value = datos.detalle || '';
        }
        if (p || datos) {
            const base = p || datos;
            const cli = clientePorNombre(base.cliente);
            const obra = cli && cli.obras.find((o) => norm(o.nombre) === norm(base.obra));
            if (obra) { document.getElementById('par-direccion').readOnly = true; document.getElementById('par-localidad').readOnly = true; obraAutorrellena = true; }
        }
        sincronizar('inicio');
        pintarFirmaForm();
        // style en vez de la clase hidden: el botón ya trae "flex" y ambas clases competirían.
        document.getElementById('par-dictar').style.display = soporteDictado() ? '' : 'none';
        document.getElementById(p ? 'par-detalle' : 'par-cliente').focus();
    }

    // ---------- Ver ----------
    function tablaOperarios(p) {
        const os = ops(p);
        if (!os.length) return '<p class="text-sm text-slate-500">Sin operarios.</p>';
        return `<ul class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl">${os.map((o) => `<li class="flex justify-between gap-3 p-3 text-sm"><span class="break-words min-w-0">${esc(o.operario_nombre)}</span><strong class="shrink-0">${esc(o.horas || '—')}</strong></li>`).join('')}</ul>`;
    }
    function tablaMateriales(p) {
        const ms = mats(p);
        if (!ms.length) return '<p class="text-sm text-slate-500">Sin material.</p>';
        const varios = variosAportan(p);
        return `<ul class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl">${ms.map((m) => `<li class="flex gap-3 p-3 text-sm"><strong class="shrink-0 min-w-[3rem]">${esc(cant(m.unidades))}</strong><span class="min-w-0 break-words">${esc(m.material)}${m.referencia ? `<span class="block text-xs text-slate-500">Ref.: ${esc(m.referencia)}</span>` : ''}${varios && aportadoDe(p, m) ? `<span class="block text-xs text-slate-500">Añadido por ${esc(aportadoDe(p, m))}</span>` : ''}</span></li>`).join('')}</ul>`;
    }
    function autoriaHtml(p) {
        const l = [`Creado por <strong>${esc(p.created_by || 'desconocido')}</strong>`];
        if (modificado(p)) l.push(`Modificado por <strong>${esc(p.updated_by || 'desconocido')}</strong> · ${esc(fechaHora(p.updated_at))}`);
        if (p.bloqueado) l.push(`Bloqueado por <strong>${esc(p.bloqueado_por || 'un administrador')}</strong>${p.bloqueado_at ? ' · ' + esc(fechaHora(p.bloqueado_at)) : ''}`);
        return l.map((x) => `<p class="text-xs text-slate-500">${x}</p>`).join('');
    }

    // Solo Admin y SuperAdmin: el número guardado en el parte (bloqueado) o, si aún no está bloqueado, el de la obra.
    function htmlPedido(p) {
        if (!esAdmin()) return '';
        const guardado = pedidoParte(p);
        const n = guardado || (p.bloqueado ? '' : pedidoObra(p));
        if (!n) return p.bloqueado ? '' : '<p class="text-xs text-slate-500 flex items-center gap-1" data-pedido><span class="material-symbols-outlined text-[16px]">tag</span>La obra aún no tiene N.º de pedido: se pedirá al bloquear.</p>';
        return `<p class="text-sm flex items-center gap-1" data-pedido><span class="material-symbols-outlined text-[18px] text-slate-500">tag</span>N.º de pedido: <strong>${esc(n)}</strong>${guardado ? '' : '<span class="text-xs text-slate-500">(de la obra)</span>'}</p>`;
    }

    async function abrirVista(id) {
        const p = partes.find((x) => x.id === id);
        if (!p) return;
        if (window.refrescarPerfil) await window.refrescarPerfil(); // por si le cambiaron el rol con la app abierta
        modo = 'ver'; actual = p;
        let imgFirma = '';
        try { imgFirma = await cargarFirma(id); } catch (ex) { /* se muestra sin firma */ }
        if (modo !== 'ver' || actual !== p) return;
        document.getElementById('form-parte').innerHTML = `
            ${fuera(p) ? '<div class="flex items-center gap-2 bg-orange-500 text-white rounded-xl px-3 py-2.5 font-bold tracking-wide" data-fuera-presupuesto><span class="material-symbols-outlined">warning</span>FUERA DE PRESUPUESTO</div>' : ''}
            <div class="flex flex-col gap-1">
                <p class="text-xs font-semibold text-blue-700 dark:text-blue-300 flex items-center gap-1"><span class="material-symbols-outlined text-[16px]">event</span>${esc(fechaES(p.fecha))}${chipSemana(p)}${p.bloqueado ? ' <span class="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300 ml-1"><span class="material-symbols-outlined text-[16px]">lock</span>Bloqueado</span>' : ''}</p>
                <h3 class="font-bold text-lg break-words">${esc(p.cliente || 'Sin cliente')}</h3>
                <p class="font-semibold flex items-center gap-1"><span class="material-symbols-outlined text-[18px] text-blue-600 dark:text-blue-400">construction</span><span class="break-words">${esc(p.obra || 'Sin obra')}</span></p>
                ${direccionHtml(p.direccion, p.localidad)}
                ${htmlPedido(p)}
            </div>
            <div class="flex flex-col gap-1"><span class="text-xs font-medium">Operarios y horas</span>${tablaOperarios(p)}</div>
            <div class="flex flex-col gap-1"><span class="text-xs font-medium">Trabajo realizado</span>${p.detalle_trabajo ? `<p class="text-sm whitespace-pre-wrap break-words">${esc(p.detalle_trabajo)}</p>` : '<p class="text-sm text-slate-500">Sin descripción.</p>'}</div>
            <div class="flex flex-col gap-1"><span class="text-xs font-medium">Material utilizado</span>${tablaMateriales(p)}</div>
            ${imgFirma ? `<div class="flex flex-col gap-1"><span class="text-xs font-medium">Firma del cliente</span><img src="${esc(imgFirma)}" alt="Firma del cliente" class="max-h-40 max-w-full object-contain bg-white rounded-xl border border-slate-200 dark:border-zinc-700 self-start"></div>` : ''}
            <div class="flex flex-col gap-0.5 border-t border-slate-200 dark:border-zinc-800 pt-3">${autoriaHtml(p)}<div id="par-nube">${htmlNube(p)}</div></div>
            <p id="par-error" class="hidden text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-xl p-3" role="alert"></p>
            <div class="flex flex-wrap justify-end gap-2">
                <button type="button" data-accion="cerrar" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cerrar</button>
                <button type="button" data-accion="compartir" data-id="${esc(p.id)}" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">share</span> Compartir</button>
                ${esAdmin() && !p.bloqueado ? `<button type="button" data-accion="bloquear" data-id="${esc(p.id)}" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">lock</span> Bloquear</button>` : ''}
                ${puedeEditar(p) ? `<button type="button" data-accion="eliminar-desde-ver" data-id="${esc(p.id)}" class="${BTN_SEC} text-red-600 dark:text-red-400"><span class="material-symbols-outlined text-[18px]">delete</span> Eliminar</button>` : ''}
                ${puedeEditar(p) ? `<button type="button" data-accion="editar-desde-ver" data-id="${esc(p.id)}" class="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-full font-medium text-sm flex items-center gap-1.5"><span class="material-symbols-outlined text-[18px]">edit</span> Editar</button>` : ''}
            </div>`;
        mostrarModal('Parte de trabajo');
    }

    // El bloqueo es definitivo: un parte bloqueado ya no se puede editar, eliminar ni desbloquear.
    // Antes de bloquear hace falta el N.º de pedido: si la obra ya tiene, se usa ese; si no, se pide y se guarda también
    // en la obra. El número queda copiado en el parte (y en el PDF que se guarda en la nube).
    async function bloquear(id) {
        if (window.refrescarPerfil) await window.refrescarPerfil(true);
        if (!esAdmin()) return;
        const p = partes.find((x) => x.id === id);
        if (!p || p.bloqueado) return;
        const err = document.getElementById('par-error');
        const msg = 'No se pudo bloquear: no tienes permiso o el parte ya no existe.';
        const AVISO = 'Una vez bloqueado NO se podrá editar, eliminar ni desbloquear.';
        const P = Ped();
        if (P) await P.cargar(true);
        const conPedido = !!P && P.disponible();
        try {
            if (conPedido) {
                const idObra = P.obraId(p.cliente, p.obra);
                let numero = idObra ? P.deObra(idObra) : '';
                if (numero) {
                    if (!(await BomiDialogo.confirmar(`¿Bloquear este parte?\n\nN.º de pedido de la obra: ${numero}\n\n${AVISO}`))) return;
                } else {
                    numero = await P.pedir({ texto: (idObra
                        ? `La obra «${p.obra || 'sin obra'}» no tiene N.º de pedido. Escríbelo para bloquear el parte; se guardará también en la obra.`
                        : 'Escribe el N.º de pedido para bloquear el parte. (No encuentro esta obra en Clientes, así que solo se guardará en el parte.)') + '\n\n' + AVISO });
                    if (!numero) return;
                }
                await P.bloquearParte(id, numero, idObra, miNombre());
            } else {
                // Aún no se ha ejecutado en Supabase el SQL del número de pedido: se bloquea como antes.
                if (!(await BomiDialogo.confirmar('¿Bloquear este parte?\n\n' + AVISO))) return;
                try {
                    await exigir(db().from('partes_trabajo').update({ bloqueado: true, bloqueado_por: miNombre(), bloqueado_at: new Date().toISOString() }).eq('id', id).select('id'), msg);
                } catch (ex) {
                    if (!columnaFalta(ex)) throw ex;
                    await exigir(db().from('partes_trabajo').update({ bloqueado: true }).eq('id', id).select('id'), msg);
                }
            }
            await cargar();
            await abrirVista(id);
            guardarEnNube(id);   // copia automática del PDF en Google Drive / disco de la oficina
        } catch (ex) { if (err) fallo(err, mensajeError(ex)); else alert(mensajeError(ex)); }
    }

    // ---------- Guardado ----------
    // Decide qué hay que crear (cliente y/o obra nuevos) sin tocar la base de datos: devuelve los pasos a ejecutar.
    function resolverObra(f) {
        const cli = clientePorNombre(f.cliente);
        const obra = cli && cli.obras.find((o) => norm(o.nombre) === norm(f.obra));
        if (obra) return { cliente: cli.nombre, obra: obra.nombre, direccion: obra.direccion, localidad: obra.localidad, creados: false, pasos: [] };
        if (!f.cliente) throw new Error('Indica el cliente de la obra.');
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
        const err = document.getElementById('par-error');
        const btn = document.getElementById('par-guardar');
        // Obra vacía: se usa la dirección como nombre de la obra (pedido de Alex, 16/12/2026).
        const f = { cliente: val('par-cliente'), obra: val('par-obra') || val('par-direccion'), direccion: val('par-direccion'), localidad: val('par-localidad'), fecha: val('par-fecha'), detalle: val('par-detalle'), fuera: !!document.getElementById('par-fuera')?.checked };
        if (!val('par-obra') && f.obra) document.getElementById('par-obra').value = f.obra;
        err.classList.add('hidden');
        const operarios = leerOperarios();
        const materiales = leerMateriales();
        if (!f.obra) return fallo(err, 'Indica la dirección y la localidad.');
        if (!f.fecha) return fallo(err, 'Indica la fecha.');
        if (modo === 'nuevo' && union && !union.bloqueado && !union.eleccion) return fallo(err, 'Ya figuras en el parte de ese día en esta obra: elige si modificar ese parte, crear uno nuevo o cancelar.');
        if (!operarios.length || operarios.some((o) => !o.nombre)) return fallo(err, 'Indica el nombre de cada operario (o quita las líneas vacías).');
        // Horas: solo números (8, 5,5 o 6,5) para que siempre se puedan sumar. Se guardan con coma.
        for (const o of operarios) {
            if (!o.horas) continue;
            const n = /^\d{1,2}([.,]\d{1,2})?$/.test(o.horas) ? Number(o.horas.replace(',', '.')) : NaN;
            if (!isFinite(n) || n <= 0 || n > 24) return fallo(err, `Horas de ${o.nombre}: escribe solo un número, por ejemplo 8, 5,5 o 6,5 (como mucho 24).`);
            o.horas = String(n).replace('.', ',');
        }
        const yoEstoy = operarios.some((o) => norm(o.nombre) === norm(miNombre()));
        if (modo === 'editar' && !esAdmin() && actual.created_by_id !== yo().id && !yoEstoy) return fallo(err, 'Tu nombre debe seguir figurando entre los operarios para poder guardar el parte.');
        const items = [];
        for (const [i, m] of materiales.entries()) {
            const n = Number(String(m.cantidad).replace(',', '.'));
            if (!m.material) return fallo(err, `Material ${i + 1}: indica el material.`);
            if (!m.cantidad || !isFinite(n) || n <= 0) return fallo(err, `Material ${i + 1}: indica la cantidad (un número mayor que 0).`);
            items.push({ unidades: n, material: m.material, referencia: m.referencia || null, aportado_por: m.aportado });
        }
        pararDictado();
        guardando = true; btn.disabled = true; btn.textContent = 'Guardando...';
        const O = window.BomiOffline;
        const quien = miNombre();
        // PDF con lo que hay escrito (por si no se puede guardar).
        const pdfActual = () => ({
            items: itemsPdf({ fecha: f.fecha, cliente: f.cliente, obra: f.obra, direccion: f.direccion, localidad: f.localidad, detalle_trabajo: f.detalle, fuera_presupuesto: f.fuera,
                created_by: quien, created_at: new Date().toISOString(),
                partes_operarios: operarios.map((o) => ({ operario_nombre: o.nombre, horas: o.horas })),
                partes_materiales: items.map((it) => ({ unidades: it.unidades, material: it.material, referencia: it.referencia })) },
                firma.quitada ? '' : firma.url),
            nombre: nombrePdf({ fecha: f.fecha, cliente: f.cliente, obra: f.obra }),
        });
        try {
            const igual = modo === 'editar' && ['cliente', 'obra', 'direccion', 'localidad'].every((k) => norm(f[k]) === norm(actual[k]));
            const datos = igual ? { cliente: actual.cliente, obra: actual.obra, direccion: actual.direccion, localidad: actual.localidad, creados: false, pasos: [] } : resolverObra(f);
            const creados = datos.creados;
            const fila = { cliente: datos.cliente, obra: datos.obra, direccion: datos.direccion, localidad: datos.localidad, fecha: f.fecha, detalle_trabajo: f.detalle || null };
            if (conFuera) fila.fuera_presupuesto = f.fuera;
            if (firma.quitada) fila.firma_digital = null; else if (firma.cambiada && firma.url) fila.firma_digital = firma.url;   // sin tocar, se conserva la guardada
            const filasOp = (parteId) => operarios.map((o) => { const emp = empleados.find((x) => norm(x.nombre) === norm(o.nombre)); return { id: O.uuid(), parte_id: parteId, operario_nombre: emp ? emp.nombre : o.nombre, operario_id: emp ? emp.id : null, horas: o.horas }; });

            if (modo === 'nuevo') {
                // Un parte nuevo se puede guardar sin conexión: queda en el móvil y se envía solo.
                // Lo guarda crear_parte en el servidor: si ese día ya hay un parte sin bloquear en la misma obra, se añade a él
                // (se decide al enviarse, también para los guardados sin conexión).
                const parteId = O.uuid();
                const filaParte = { id: parteId, ...fila, bloqueado: false, created_by: quien, created_by_id: yo().id, updated_by: quien };
                const opsParte = filasOp(parteId);
                // Por si aún no se ha ejecutado la migración en Supabase: el guardado de siempre, sin unir.
                const deSiempre = [
                    { k: 'insert', tabla: 'partes_trabajo', deshacer: true, filas: [filaParte] },
                    { k: 'insert', tabla: 'partes_operarios', deshacer: true, filas: opsParte }];
                if (items.length) deSiempre.push({ k: 'insert', tabla: 'partes_materiales', deshacer: true, filas: items.map(({ aportado_por, ...it }) => ({ id: O.uuid(), ...it, parte_id: parteId })) });
                const pasoParte = { k: 'rpc', nombre: 'crear_parte', siNoExiste: deSiempre,
                    args: { p_parte: filaParte, p_operarios: opsParte.map(({ id, parte_id, ...r }) => r), p_materiales: items, p_unir: !(union && union.eleccion === 'nuevo') } };
                const r = await O.guardar({ tipo: 'parte', etiqueta: `Parte del ${fechaES(f.fecha)} · ${datos.cliente} · ${datos.obra}`, pasos: [...datos.pasos, pasoParte], clientes: creados, pdf: pdfActual() });
                cerrarModal();
                if (r.estado === 'enviado') {
                    const res = pasoParte.resultado;
                    const sumadas = res && Array.isArray(res.sumadas) ? res.sumadas : [];
                    if (res && res.unido) O.toast(`Añadido al parte de ${res.autor || 'otro operario'}: ya había un parte ese día en esta obra.`
                        + (sumadas.length ? ' Horas sumadas: ' + sumadas.map((x) => `${x.nombre} ${x.antes} + ${x.nuevas} = ${x.total} h`).join('; ') + '.' : ''), 'ok');
                    else if (res && res.motivo === 'firma') O.toast('Se ha creado un parte nuevo: el que ya había ese día en esta obra tiene la firma del cliente.', 'ok');
                    await cargar();
                    if (creados) { clientesViejos = true; window.dispatchEvent(new CustomEvent('clientesActualizados')); }
                }
                return;
            }

            // Editar (requiere conexión): primero lo nuevo, después se sustituye lo antiguo.
            if (datos.pasos.length) await O.correr(datos.pasos);
            const parteId = actual.id;
            await exigir(db().from('partes_trabajo').update({ ...fila, updated_by: quien, updated_at: new Date().toISOString() }).eq('id', parteId).select('id'), 'No se pudo guardar: el parte está bloqueado, no tienes permiso o ya no existe.');
            let insertadosOp = [], insertadosMat = [];
            try {
                insertadosOp = (await exigir(db().from('partes_operarios').insert(filasOp(parteId).map(({ id, ...r }) => r)).select('id'), 'No se pudieron guardar los operarios.')).map((x) => x.id);
                if (items.length) {
                    const filasMat = items.map((it) => (conAportado ? { ...it, parte_id: parteId } : { unidades: it.unidades, material: it.material, referencia: it.referencia, parte_id: parteId }));
                    insertadosMat = (await exigir(db().from('partes_materiales').insert(filasMat).select('id'), 'No se pudo guardar el material.')).map((x) => x.id);
                }
            } catch (ex) {
                // Se deshace lo insertado para no dejar el parte con líneas duplicadas.
                if (insertadosOp.length) { try { await db().from('partes_operarios').delete().in('id', insertadosOp); } catch (x) { /* sin más */ } }
                if (insertadosMat.length) { try { await db().from('partes_materiales').delete().in('id', insertadosMat); } catch (x) { /* sin más */ } }
                throw ex;
            }
            const viejosOp = ops(actual).map((o) => o.id), viejosMat = mats(actual).map((m) => m.id);
            if (viejosOp.length) await exigir(db().from('partes_operarios').delete().in('id', viejosOp).select('id'), 'No se pudieron sustituir los operarios anteriores.');
            if (viejosMat.length) await exigir(db().from('partes_materiales').delete().in('id', viejosMat).select('id'), 'No se pudo sustituir el material anterior.');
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
        const p = partes.find((x) => x.id === id);
        if (!p || !puedeEditar(p)) return;
        if (!(await BomiDialogo.confirmar(`¿Eliminar el parte del ${fechaES(p.fecha)} de «${p.cliente || 'sin cliente'} · ${p.obra || 'sin obra'}»? Esta acción no se puede deshacer.`))) return;
        try {
            await exigir(db().from('partes_trabajo').delete().eq('id', id).select('id'), 'No se pudo eliminar: el parte está bloqueado, no tienes permiso o ya no existe.');
            cerrarModal();
            await cargar();
        } catch (ex) { alert('No se pudo eliminar: ' + mensajeError(ex)); cargar(); }
    }

    // ---------- PDF ----------
    // Contenido del PDF del parte (lo dibuja BomiPdf)
    function itemsPdf(p, imgFirma) {
        const it = [
            { t: 'title', text: 'Parte de trabajo', sub: 'Fecha: ' + fechaES(p.fecha) + (semanaDe(p) ? ' · Semana ' + semanaDe(p) + ' (S' + semanaDe(p) + ')' : '') + (p.bloqueado ? ' · Bloqueado' : '') },
            { t: 'kv', label: 'Cliente', value: p.cliente },
            { t: 'kv', label: 'Obra', value: p.obra },
            { t: 'kv', label: 'Dirección', value: p.direccion || '—' },
            { t: 'kv', label: 'Localidad', value: p.localidad || '—' },
            ...(pedidoParte(p) ? [{ t: 'kv', label: 'N.º de pedido', value: pedidoParte(p) }] : []),
            { t: 'h', text: 'Operarios' },
            { t: 'table', cols: [{ title: 'Operario', w: 4 }, { title: 'Horas', w: 1 }], rows: ops(p).map((o) => [o.operario_nombre, o.horas || '']) },
            { t: 'h', text: 'Trabajo realizado' },
            { t: 'p', text: p.detalle_trabajo || '—' },
        ];
        if (fuera(p)) it.splice(1, 0, { t: 'banner', text: 'FUERA DE PRESUPUESTO' });
        if (mats(p).length) {
            it.push({ t: 'h', text: 'Material utilizado' });
            if (variosAportan(p)) it.push({ t: 'table', cols: [{ title: 'Cant.', w: 1, align: 'right' }, { title: 'Material', w: 4.5 }, { title: 'Referencia', w: 2 }, { title: 'Añadido por', w: 2.5 }], rows: mats(p).map((m) => [cant(m.unidades), m.material, m.referencia || '', aportadoDe(p, m)]) });
            else it.push({ t: 'table', cols: [{ title: 'Cant.', w: 1, align: 'right' }, { title: 'Material', w: 5 }, { title: 'Referencia', w: 2.5 }], rows: mats(p).map((m) => [cant(m.unidades), m.material, m.referencia || '']) });
        }
        if (imgFirma) { it.push({ t: 'h', text: 'Firma del cliente' }); it.push({ t: 'img', src: imgFirma, maxW: 240, maxH: 110 }); }
        it.push({ t: 'note', text: 'Creado por ' + (p.created_by || 'desconocido')
            + (modificado(p) ? '\nModificado por ' + (p.updated_by || 'desconocido') + ' · ' + fechaHora(p.updated_at) : '')
            + (p.bloqueado ? '\nBloqueado por ' + (p.bloqueado_por || 'un administrador') : '') });
        return it;
    }

    function compartir(id) {
        const p = partes.find((x) => x.id === id);
        if (!p || !window.BomiCompartir) return;
        window.BomiCompartir.abrir({
            titulo: 'Parte del ' + fechaES(p.fecha) + ' · ' + (p.cliente || 'sin cliente') + (p.obra ? ' · ' + p.obra : ''),
            nombre: nombrePdf(p),
            items: async () => { let f = ''; try { f = await cargarFirma(id); } catch (ex) { /* sin firma */ } return itemsPdf(p, f); },
        });
    }

    // ---------- Montaje ----------
    function construirVista() {
        document.getElementById('view-partes').innerHTML = `
            <div class="flex justify-between items-center">
                <h2 class="text-lg font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-blue-600">assignment</span> Partes</h2>
                <span id="partes-count" class="text-xs bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-200 px-3 py-1 rounded-full font-medium"></span>
            </div>
            <div class="flex gap-1 bg-slate-100 dark:bg-zinc-800 rounded-full p-1" role="group" aria-label="Qué partes ver">
                <button type="button" data-filtro="todos" class="flex-1 py-2 rounded-full text-sm font-medium">Todos los partes</button>
                <button type="button" data-filtro="mios" class="flex-1 py-2 rounded-full text-sm font-medium">Mis partes</button>
            </div>
            <div id="partes-filtro-bloqueo" class="hidden gap-1 -mt-1" role="group" aria-label="Ver partes bloqueados o sin bloquear">
                <button type="button" data-bloqueo="todos">Todos</button>
                <button type="button" data-bloqueo="abiertos"><span class="material-symbols-outlined text-[16px]">lock_open_right</span>Sin bloquear</button>
                <button type="button" data-bloqueo="bloqueados"><span class="material-symbols-outlined text-[16px]">lock</span>Bloqueados</button>
            </div>
            <div id="partes-horas" class="hidden bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-sm p-3 flex flex-col gap-2"></div>
            <div class="sticky top-0 z-10 bg-slate-50 dark:bg-black pt-1 pb-2">
                <div class="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-full flex items-center px-4 py-2 shadow-sm">
                    <span class="material-symbols-outlined text-slate-400 mr-2">search</span>
                    <input type="text" id="search-partes" aria-label="Buscar partes" placeholder="Buscar cliente, obra, dirección, localidad, operario, semana (S25)..." autocomplete="off" class="bg-transparent border-none outline-none w-full text-sm placeholder:text-slate-400">
                </div>
            </div>
            <div id="partes-lista" class="flex flex-col gap-3 pb-6"></div>
            <button type="button" id="fab-nuevo-parte" aria-label="Nuevo parte" class="fixed bottom-20 right-4 sm:right-8 bg-blue-600 hover:bg-blue-700 text-white p-4 rounded-2xl shadow-2xl z-30 flex items-center justify-center transition-transform active:scale-95"><span class="material-symbols-outlined">add</span></button>`;

        document.body.insertAdjacentHTML('beforeend', `
            <datalist id="par-clientes-dl"></datalist>
            <datalist id="par-obras-dl"></datalist>
            <datalist id="par-operarios-dl"></datalist>
            <datalist id="par-materiales-dl"></datalist>
            <datalist id="par-referencias-dl"></datalist>
            <div id="modal-parte" class="hidden fixed inset-0 z-50 justify-center items-end sm:items-center sm:p-4 bg-black/50 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="modal-parte-titulo">
                <div class="bg-white dark:bg-zinc-900 w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh]">
                    <div class="flex justify-between items-center px-6 pt-5 pb-3 border-b border-slate-200 dark:border-zinc-800 shrink-0">
                        <h3 id="modal-parte-titulo" class="font-semibold text-lg"></h3>
                        <button type="button" data-accion="cerrar" aria-label="Cerrar" class="${BTN_ICON}"><span class="material-symbols-outlined">close</span></button>
                    </div>
                    <form id="form-parte" class="flex flex-col gap-4 p-6 overflow-y-auto"></form>
                </div>
            </div>
            <div id="modal-firma" class="hidden fixed inset-0 z-[60] justify-center items-center p-4 bg-black/60" role="dialog" aria-modal="true" aria-label="Firma del cliente">
                <div class="bg-white dark:bg-zinc-900 w-full max-w-md rounded-3xl shadow-2xl flex flex-col gap-3 p-5">
                    <h3 class="font-semibold">Firma del cliente</h3>
                    <canvas id="firma-canvas" style="touch-action:none;width:100%;height:180px" class="bg-white rounded-xl border border-slate-300 dark:border-zinc-600"></canvas>
                    <p id="firma-error" class="hidden text-sm text-red-600 dark:text-red-400" role="alert"></p>
                    <div class="flex justify-between gap-2">
                        <button type="button" data-firma="borrar" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">ink_eraser</span> Borrar</button>
                        <div class="flex gap-2">
                            <button type="button" data-firma="cancelar" class="px-4 py-2 rounded-full font-medium text-slate-600 dark:text-slate-300">Cancelar</button>
                            <button type="button" data-firma="aceptar" class="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-full font-medium">Aceptar</button>
                        </div>
                    </div>
                </div>
            </div>`);
    }

    function enlazarEventos() {
        const vista = document.getElementById('view-partes');
        vista.addEventListener('click', (e) => {
            const hs = e.target.closest('[data-horas-semana]');
            if (hs || e.target.closest('[data-abrir-anio]')) return;   // lo atiende el propio cuadro de horas
            const fl = e.target.closest('[data-filtro]');
            if (fl) {
                const nuevo = fl.dataset.filtro === 'mios';
                if (nuevo !== soloMios) { soloMios = nuevo; guardarSoloMios(nuevo); }
                pintarInterruptor(); pintarLista();
                return;
            }
            const bq = e.target.closest('[data-bloqueo]');
            if (bq) {
                if (bq.dataset.bloqueo !== bloqueo) { bloqueo = bq.dataset.bloqueo; guardarBloqueo(bloqueo); }
                pintarInterruptor(); pintarLista();
                return;
            }
            const btn = e.target.closest('[data-accion]');
            if (!btn) return;
            const { accion, id } = btn.dataset;
            if (accion === 'ver') abrirVista(id);
            else if (accion === 'editar') abrirFormulario('editar', id);
            else if (accion === 'eliminar') eliminar(id);
            else if (accion === 'reintentar') cargar();
        });
        document.getElementById('fab-nuevo-parte').addEventListener('click', () => abrirFormulario('nuevo'));
        enlazarCuadroHoras(document.getElementById('partes-horas'));
        document.getElementById('search-partes').addEventListener('input', (e) => { busqueda = e.target.value; pintarLista(); });

        const modal = document.getElementById('modal-parte');
        modal.addEventListener('click', (e) => {
            if (e.target === modal) { cerrarModal(); return; }
            const btn = e.target.closest('[data-accion]');
            if (!btn) return;
            const a = btn.dataset.accion, id = btn.dataset.id;
            if (a === 'cerrar') cerrarModal();
            else if (a === 'añadir-operario') {
                document.getElementById('par-operarios').insertAdjacentHTML('beforeend', htmlOperario(null));
                const fs = document.querySelectorAll('#par-operarios [data-operario]');
                fs[fs.length - 1].querySelector('[data-campo=nombre]').focus();
            } else if (a === 'quitar-operario') {
                const fs = document.querySelectorAll('#par-operarios [data-operario]');
                const f = btn.closest('[data-operario]');
                if (fs.length > 1) f.remove(); else f.querySelectorAll('input').forEach((i) => { i.value = ''; });
            } else if (a === 'añadir-material') {
                document.getElementById('par-materiales').insertAdjacentHTML('beforeend', htmlMaterial(null));
                const fs = document.querySelectorAll('#par-materiales [data-material]');
                fs[fs.length - 1].querySelector('[data-campo=cantidad]').focus();
            } else if (a === 'quitar-material') btn.closest('[data-material]').remove();
            else if (a === 'dictar') alternarDictado();
            else if (a === 'pegar-maps') pegarMaps();
            else if (a === 'firmar') {
                if (firmaChoca()) {
                    BomiDialogo.confirmar('Ese parte ya tiene la firma del cliente.\n\nSi añades una firma, se creará un parte nuevo en vez de añadirlo a ese. ¿Continuar?', { aceptar: 'Continuar' }).then((ok) => {
                        if (!ok || !union) return;
                        union.eleccion = 'nuevo'; pintarUnion();
                        abrirFirma();
                    });
                } else abrirFirma();
            } else if (a.startsWith('union-')) elegirUnion(a);
            else if (a === 'quitar-firma') { firma = { url: '', quitada: true, cambiada: false }; pintarFirmaForm(); }
            else if (a === 'editar-desde-ver') { cerrarModal(); abrirFormulario('editar', id); }
            else if (a === 'eliminar-desde-ver') eliminar(id);
            else if (a === 'compartir') compartir(id);
            else if (a === 'bloquear') bloquear(id);
            else if (a === 'guardar-nube') guardarEnNube(id);
        });
        const alCambiar = (e) => {
            const t = e.target;
            if (t.id === 'par-cliente') sincronizar('cliente');
            else if (t.id === 'par-obra') sincronizar('obra');
            else if (t.id === 'par-maps') {
                if (e.type !== 'input') return;
                clearTimeout(mapsTimer);
                const v = t.value;
                if (!v.trim()) { mapsUltimo = ''; estadoMaps(''); return; }
                mapsTimer = setTimeout(() => leerMaps(v), 400);
            }
            else if (t.id === 'par-fecha' || t.id === 'par-fuera') avisarUnion();
            else if (t.dataset && (t.dataset.campo === 'nombre' || t.dataset.campo === 'horas')) { if (union && union.eleccion === 'unir') pintarUnion(); }
            else if (t.dataset && t.dataset.campo === 'material') materialCambiado(t);
            else if (t.dataset && t.dataset.campo === 'referencia') referenciaCambiada(t);
        };
        modal.addEventListener('input', alCambiar);
        modal.addEventListener('change', alCambiar);
        document.getElementById('form-parte').addEventListener('submit', enviar);
        enlazarFirma();
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            if (anioAbierto()) { cerrarAnio(); return; }
            if (document.getElementById('modal-firma').classList.contains('flex')) cerrarFirma();
            else if (modo) cerrarModal();
        });
        window.addEventListener('clientesActualizados', () => { clientesViejos = true; });
        window.addEventListener('pedidosActualizados', () => { if (iniciado && partes.length) pintarLista(); });
        window.addEventListener('bomiSincronizado', () => { if (iniciado) cargar().catch(() => {}); });
    }

    // Clic en una semana, «Ver todo el año» y el selector de operario (Admin) de un cuadro de horas.
    function enlazarCuadroHoras(cont) {
        if (!cont || cont.dataset.horasEnlazado) return;
        cont.dataset.horasEnlazado = '1';
        cont.addEventListener('click', (e) => {
            const hs = e.target.closest('[data-horas-semana]');
            if (hs) { semanaElegida = Number(hs.dataset.horasSemana); repintarHoras(); return; }
            if (e.target.closest('[data-abrir-anio]')) abrirAnio();
        });
        cont.addEventListener('change', (e) => { if (e.target.matches('[data-horas-operario]')) { horasDe = e.target.value; repintarHoras(); } });
    }
    // Pinta el mismo cuadro de horas de Partes en otro sitio (lo usa «Mi día»). Con los datos que ya haya.
    function horasEn(cont) {
        if (!cont) return;
        cuadrosHoras.add(cont);
        enlazarCuadroHoras(cont);
        pintarHoras(cont);
    }
    // Pide al servidor las horas de las últimas semanas (y los empleados, para reconocer a cada operario).
    async function cargarHorasMiDia() {
        await Promise.all([
            empleados.length ? null : cargarEmpleados().catch(() => {}),
            cargarHoras().catch(() => {}),
        ]);
        horasAnio.clear();
        repintarHoras();
    }

    function iniciar() {
        if (iniciado) return;
        iniciado = true;
        construirVista();
        enlazarEventos();
    }

    if (window.BomiAuto) window.BomiAuto.registrar({ cliente: 'par-cliente', obra: 'par-obra', fuente: () => clientes });

    // ---------- Historial de una obra (se abre desde Clientes) ----------
    // Los partes abiertos desde allí pueden ser más antiguos que los que carga la lista: se guardan aparte ("fijados")
    // para que ver, editar, bloquear y eliminar los encuentren aunque la lista se vuelva a cargar.
    const fijados = new Set();
    function fijar(filas) {
        for (const f of filas) {
            fijados.add(f.id);
            const i = partes.findIndex((x) => x.id === f.id);
            if (i >= 0) partes[i] = f; else partes.push(f);
        }
    }
    async function conFijados(filas) {
        const faltan = [...fijados].filter((id) => !filas.some((f) => f.id === id));
        if (!faltan.length) return filas;
        const { data, error } = await consultar((c) => db().from('partes_trabajo').select(c).in('id', faltan));
        if (error) return filas;
        const vivos = new Set((data || []).map((f) => f.id));
        faltan.forEach((id) => { if (!vivos.has(id)) fijados.delete(id); });
        return filas.concat(data || []);
    }
    async function asegurar(id) {
        if (partes.some((x) => x.id === id)) return true;
        const { data, error } = await consultar((c) => db().from('partes_trabajo').select(c).eq('id', id).limit(1));
        if (error || !data || !data.length) { alert('No se encontró el parte. Puede que se haya eliminado.'); return false; }
        fijar(data);
        return true;
    }
    const patronObra = (t) => '%' + String(t ?? '').trim().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const historial = {
        async buscar(o) {
            const [res] = await Promise.all([
                consultar((c) => db().from('partes_trabajo').select(c).ilike('obra', patronObra(o.obra)).limit(LIMITE)),
                cargarNube().catch(() => {}),
            ]);
            if (res.error) throw res.error;
            const filas = (res.data || []).filter((p) => norm(p.obra) === norm(o.obra) && norm(p.cliente) === norm(o.cliente));
            fijar(filas);
            return filas.map((p) => ({
                id: p.id,
                fecha: fechaES(p.fecha),
                orden: (p.fecha || '') + '|' + (p.created_at || ''),
                titulo: ops(p).map((x) => x.operario_nombre).filter(Boolean).join(', ') || 'Sin operarios',
                detalle: p.detalle_trabajo || '',
                etiquetas: [semanaDe(p) ? { texto: 'S' + semanaDe(p), tono: 'azul' } : null, fuera(p) ? { texto: 'Fuera de presupuesto', tono: 'naranja', icono: 'warning' } : null, p.bloqueado ? { texto: 'Bloqueado', tono: 'ambar', icono: 'lock' } : null].filter(Boolean),
                puedeEditar: puedeEditar(p),
                puedeEliminar: puedeEditar(p),
            }));
        },
        async ver(id) { iniciar(); if (await asegurar(id)) abrirVista(id); },
        async editar(id) { iniciar(); if (await asegurar(id)) abrirFormulario('editar', id); },
        async eliminar(id) { iniciar(); if (await asegurar(id)) eliminar(id); },
    };

    // ---------- Resumen de la obra (solo Admin y SuperAdmin) ----------
    // Sale de los partes de la obra: horas de cada operario por día con el trabajo realizado, totales por operario
    // y de la obra, y todo el material apuntado en los partes sumado (sin dividir por días).
    // El material se junta por referencia; si no tiene, por nombre (sin distinguir mayúsculas ni acentos).
    const DIA_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
    const diaLargo = (f) => { const d = new Date(String(f).slice(0, 10) + 'T12:00:00'); return isNaN(d) ? fechaES(f) : DIA_SEMANA[d.getDay()] + ' ' + fechaES(f); };
    // Dos contabilidades separadas: la normal y la de fuera de presupuesto (esta solo si hay partes marcados así).
    let resumen = null;   // { cliente, obra, cargando, error, grupos: { normal, fuera }, vista: 'normal' | 'fuera', datos: grupos[vista] }

    function calcularResumen(filas) {
        const claveOp = (o) => o.operario_id || 'n:' + norm(o.operario_nombre);
        const dias = new Map();       // fecha -> { fecha, ops: Map(clave -> { nombre, horas, sinNumero }), trabajos: [] }
        const totales = new Map();    // clave -> { nombre, horas, dias: Set }
        const material = new Map();   // clave -> { material, referencia, unidades, partes: Set }
        let sinNumero = 0;
        filas.slice().sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')) || String(a.created_at || '').localeCompare(String(b.created_at || ''))).forEach((p) => {
            const f = String(p.fecha || '').slice(0, 10);
            if (!dias.has(f)) dias.set(f, { fecha: f, ops: new Map(), trabajos: [] });
            const d = dias.get(f);
            const txt = String(p.detalle_trabajo || '').trim();
            if (txt && !d.trabajos.includes(txt)) d.trabajos.push(txt);
            ops(p).forEach((o) => {
                if (!String(o.operario_nombre || '').trim()) return;
                const k = claveOp(o);
                const n = numHoras(o.horas);
                if (n == null && String(o.horas ?? '').trim()) sinNumero++;
                const od = d.ops.get(k) || { nombre: o.operario_nombre, horas: 0, sinNumero: false };
                od.horas += n || 0;
                if (n == null && String(o.horas ?? '').trim()) od.sinNumero = true;
                d.ops.set(k, od);
                const t = totales.get(k) || { nombre: o.operario_nombre, horas: 0, dias: new Set() };
                t.nombre = o.operario_nombre;   // el nombre más reciente
                t.horas += n || 0;
                t.dias.add(f);
                totales.set(k, t);
            });
            mats(p).forEach((m) => {
                const ref = String(m.referencia || '').trim();
                const k = ref ? 'r:' + norm(ref) : 'm:' + norm(m.material);
                if (k === 'm:') return;
                const x = material.get(k) || { material: String(m.material || '').trim(), referencia: ref, unidades: 0, partes: new Set() };
                if (!x.material && m.material) x.material = String(m.material).trim();
                x.unidades += Number(m.unidades) || 0;
                x.partes.add(p.id);
                material.set(k, x);
            });
        });
        const listaDias = [...dias.values()].map((d) => ({ ...d, ops: [...d.ops.values()], horas: [...d.ops.values()].reduce((a, o) => a + o.horas, 0) }));
        const listaTotales = [...totales.values()].sort((a, b) => b.horas - a.horas || a.nombre.localeCompare(b.nombre, 'es'));
        const listaMat = [...material.values()].sort((a, b) => a.material.localeCompare(b.material, 'es', { sensitivity: 'base' }));
        return { dias: listaDias, totales: listaTotales, total: listaTotales.reduce((a, t) => a + t.horas, 0), material: listaMat, partes: filas.length, sinNumero };
    }

    function htmlResumen() {
        if (!resumen || resumen.cargando) return spinner;
        if (resumen.error) return `<p class="text-sm text-red-600 dark:text-red-400 text-center py-6">No se pudo cargar el resumen: ${esc(resumen.error)}</p>`;
        const g = resumen.grupos;
        if (!g.normal.partes && !g.fuera.partes) return '<p class="text-sm text-slate-500 text-center py-6">Esta obra todavía no tiene partes.</p>';
        const r = resumen.datos;
        const enFuera = resumen.vista === 'fuera';
        const pestana = (v, txt, d) => {
            const activa = resumen.vista === v;
            // Sin seleccionar, la de fuera de presupuesto lleva un naranja muy claro para que se vea (sin parecer elegida).
            const color = activa ? (v === 'fuera' ? 'bg-orange-500 text-white shadow' : 'bg-white dark:bg-zinc-900 text-blue-700 dark:text-blue-300 shadow')
                : (v === 'fuera' ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200' : 'text-slate-600 dark:text-slate-300');
            return `<button type="button" data-resumen="vista" data-vista="${v}" aria-pressed="${activa}" class="flex-1 min-w-0 py-2 px-2 rounded-full text-sm font-medium leading-tight ${color}">${txt}<span class="block text-[11px] font-normal opacity-80">${esc(fmtHoras(d.total))} · ${d.partes} ${d.partes === 1 ? 'parte' : 'partes'}</span></button>`;
        };
        const pestanas = g.fuera.partes ? `
            <div class="flex gap-1 bg-slate-100 dark:bg-zinc-800 rounded-full p-1" role="group" aria-label="Qué contabilidad ver" data-resumen-pestanas>
                ${pestana('normal', 'Normal', g.normal)}${pestana('fuera', 'Fuera de presupuesto', g.fuera)}
            </div>
            ${enFuera ? '<div class="flex items-center gap-2 bg-orange-500 text-white rounded-xl px-3 py-2 text-sm font-bold" data-fuera-presupuesto><span class="material-symbols-outlined text-[18px]">warning</span>Solo trabajos FUERA DE PRESUPUESTO</div>' : '<p class="text-xs text-slate-500 dark:text-slate-400">Solo los partes normales. Los de fuera de presupuesto se cuentan aparte, en su pestaña.</p>'}` : '';
        if (!r.partes) return pestanas + '<p class="text-sm text-slate-500 text-center py-6">Esta obra no tiene partes normales: todos son de fuera de presupuesto.</p>';
        const tarjeta = 'bg-slate-50 dark:bg-zinc-800 rounded-2xl p-3';
        const titulo = (icono, t) => `<h4 class="text-sm font-semibold flex items-center gap-1.5 mt-1"><span class="material-symbols-outlined text-[18px] text-blue-600 dark:text-blue-400">${icono}</span>${t}</h4>`;
        return pestanas + `
            <div class="grid grid-cols-3 gap-2 text-center">
                <div class="${tarjeta}"><p class="text-lg font-bold text-blue-700 dark:text-blue-300" data-resumen-total>${esc(fmtHoras(r.total))}</p><p class="text-[11px] text-slate-500 dark:text-slate-400">horas en total</p></div>
                <div class="${tarjeta}"><p class="text-lg font-bold">${r.dias.length}</p><p class="text-[11px] text-slate-500 dark:text-slate-400">${r.dias.length === 1 ? 'día' : 'días'}</p></div>
                <div class="${tarjeta}"><p class="text-lg font-bold">${r.partes}</p><p class="text-[11px] text-slate-500 dark:text-slate-400">${r.partes === 1 ? 'parte' : 'partes'}</p></div>
            </div>
            ${r.sinNumero ? `<p class="text-xs text-amber-700 dark:text-amber-300">${r.sinNumero === 1 ? 'Hay 1 apunte' : `Hay ${r.sinNumero} apuntes`} de horas que no son un número y no se han sumado.</p>` : ''}
            ${titulo('calendar_month', 'Horas por día')}
            <ul class="flex flex-col gap-2" data-resumen-dias>
                ${r.dias.map((d) => `
                <li class="${tarjeta} flex flex-col gap-1.5" data-resumen-dia="${esc(d.fecha)}">
                    <div class="flex justify-between items-center gap-2">
                        <span class="text-xs font-semibold text-blue-700 dark:text-blue-300 capitalize">${esc(diaLargo(d.fecha))}</span>
                        <span class="text-xs font-semibold">${esc(fmtHoras(d.horas))}</span>
                    </div>
                    ${d.ops.length ? `<ul class="flex flex-wrap gap-1.5">${d.ops.map((o) => `<li class="text-xs bg-white dark:bg-zinc-900 rounded-full px-2.5 py-1">${esc(o.nombre)} · <strong>${esc(fmtHoras(o.horas))}</strong>${o.sinNumero ? ' <span class="text-amber-700 dark:text-amber-300">(+?)</span>' : ''}</li>`).join('')}</ul>` : '<p class="text-xs text-slate-500">Sin operarios apuntados.</p>'}
                    <p class="text-sm whitespace-pre-line break-words">${d.trabajos.length ? esc(d.trabajos.join('\n\n')) : '<span class="text-slate-500">Sin descripción del trabajo.</span>'}</p>
                </li>`).join('')}
            </ul>
            ${titulo('schedule', 'Total de horas por operario')}
            <ul class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl" data-resumen-operarios>
                ${r.totales.map((t) => `<li class="flex justify-between gap-3 px-3 py-2 text-sm"><span class="min-w-0 break-words">${esc(t.nombre)} <span class="text-xs text-slate-500">· ${t.dias.size} ${t.dias.size === 1 ? 'día' : 'días'}</span></span><strong class="shrink-0">${esc(fmtHoras(t.horas))}</strong></li>`).join('')}
                <li class="flex justify-between gap-3 px-3 py-2 text-sm bg-blue-50 dark:bg-blue-950 rounded-b-xl"><span class="font-semibold">${enFuera ? 'Total fuera de presupuesto' : 'Total de la obra'}</span><strong class="shrink-0 text-blue-700 dark:text-blue-300">${esc(fmtHoras(r.total))}</strong></li>
            </ul>
            ${titulo('inventory_2', 'Material gastado')}
            ${r.material.length ? `<ul class="flex flex-col divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-xl" data-resumen-material>
                ${r.material.map((m) => `<li class="flex gap-3 px-3 py-2 text-sm"><strong class="shrink-0 min-w-[3rem] text-right">${esc(cant(m.unidades))}</strong><span class="min-w-0 break-words">${esc(m.material || '(sin nombre)')}${m.referencia ? `<span class="block text-xs text-slate-500">Ref.: ${esc(m.referencia)}</span>` : ''}${m.partes.size > 1 ? `<span class="block text-xs text-slate-500">Sumado de ${m.partes.size} partes</span>` : ''}</span></li>`).join('')}
            </ul>` : '<p class="text-sm text-slate-500">No se ha apuntado material en los partes de esta obra.</p>'}
            <div class="flex justify-end pt-1">
                <button type="button" data-resumen="compartir" class="${BTN_SEC}"><span class="material-symbols-outlined text-[18px]">share</span> Compartir</button>
            </div>`;
    }

    function itemsResumen() {
        const r = resumen.datos;
        const enFuera = resumen.vista === 'fuera';
        const it = [
            { t: 'title', text: 'Resumen de la obra', sub: 'Del ' + fechaES(r.dias[0].fecha) + ' al ' + fechaES(r.dias[r.dias.length - 1].fecha) + ' · ' + r.partes + (r.partes === 1 ? ' parte' : ' partes') },
            { t: 'kv', label: 'Cliente', value: resumen.cliente },
            { t: 'kv', label: 'Obra', value: resumen.obra },
            { t: 'kv', label: 'Total de horas', value: fmtHoras(r.total) },
            { t: 'h', text: 'Horas por día' },
            { t: 'table', cols: [{ title: 'Día', w: 1.4 }, { title: 'Operarios y horas', w: 2.6 }, { title: 'Trabajo realizado', w: 5 }],
                rows: r.dias.map((d) => [diaLargo(d.fecha), d.ops.map((o) => o.nombre + ': ' + fmtHoras(o.horas)).join('\n') || '—', d.trabajos.join('\n') || '—']) },
            { t: 'h', text: 'Total de horas por operario' },
            { t: 'table', cols: [{ title: 'Operario', w: 4 }, { title: 'Días', w: 1, align: 'right' }, { title: 'Horas', w: 1.2, align: 'right' }],
                rows: r.totales.map((t) => [t.nombre, String(t.dias.size), fmtHoras(t.horas)]).concat([[enFuera ? 'TOTAL FUERA DE PRESUPUESTO' : 'TOTAL DE LA OBRA', '', fmtHoras(r.total)]]) },
            { t: 'h', text: 'Material gastado' },
        ];
        if (r.material.length) it.push({ t: 'table', cols: [{ title: 'Cant.', w: 1, align: 'right' }, { title: 'Material', w: 5 }, { title: 'Referencia', w: 2.5 }], rows: r.material.map((m) => [cant(m.unidades), m.material, m.referencia || '']) });
        else it.push({ t: 'p', text: 'Sin material apuntado en los partes.' });
        if (r.sinNumero) it.push({ t: 'note', text: (r.sinNumero === 1 ? 'Hay 1 apunte' : `Hay ${r.sinNumero} apuntes`) + ' de horas que no son un número y no se han sumado.' });
        if (enFuera) it.splice(1, 0, { t: 'banner', text: 'FUERA DE PRESUPUESTO' });
        else if (resumen.grupos.fuera.partes) it.push({ t: 'note', text: 'Solo trabajos normales (dentro de presupuesto). Los de fuera de presupuesto van en su propio resumen.' });
        return it;
    }

    function pintarResumen() { const c = document.getElementById('resumen-obra-cuerpo'); if (c) c.innerHTML = htmlResumen(); }
    function cerrarResumen() { const m = document.getElementById('modal-resumen-obra'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } resumen = null; }
    const resumenAbierto = () => { const m = document.getElementById('modal-resumen-obra'); return !!m && m.classList.contains('flex'); };

    async function abrirResumen(o) {
        if (!esAdmin()) return;
        let m = document.getElementById('modal-resumen-obra');
        if (!m) {
            document.body.insertAdjacentHTML('beforeend', `
                <div id="modal-resumen-obra" class="hidden fixed inset-0 z-50 justify-center items-end sm:items-center sm:p-4 bg-black/50 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="resumen-obra-titulo">
                    <div class="bg-white dark:bg-zinc-900 w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh]">
                        <div class="flex justify-between items-start gap-2 px-6 pt-5 pb-3 border-b border-slate-200 dark:border-zinc-800 shrink-0">
                            <div class="min-w-0"><h3 id="resumen-obra-titulo" class="font-semibold text-lg">Resumen de horas y material</h3><p id="resumen-obra-sub" class="text-xs text-slate-500 dark:text-slate-400 break-words"></p></div>
                            <button type="button" data-resumen="cerrar" aria-label="Cerrar" class="${BTN_ICON}"><span class="material-symbols-outlined">close</span></button>
                        </div>
                        <div id="resumen-obra-cuerpo" class="flex flex-col gap-3 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] overflow-y-auto"></div>
                    </div>
                </div>`);
            m = document.getElementById('modal-resumen-obra');
            m.addEventListener('click', (e) => {
                if (e.target === m) { cerrarResumen(); return; }
                const b = e.target.closest('[data-resumen]');
                if (!b) return;
                if (b.dataset.resumen === 'cerrar') cerrarResumen();
                else if (b.dataset.resumen === 'vista' && resumen && resumen.grupos) {
                    resumen.vista = b.dataset.vista === 'fuera' ? 'fuera' : 'normal';
                    resumen.datos = resumen.grupos[resumen.vista];
                    pintarResumen();
                } else if (b.dataset.resumen === 'compartir' && resumen && resumen.datos && window.BomiCompartir) {
                    const fp = resumen.vista === 'fuera';
                    window.BomiCompartir.abrir({ titulo: 'Resumen de la obra' + (fp ? ' (fuera de presupuesto)' : '') + ' · ' + resumen.cliente + ' · ' + resumen.obra, nombre: 'Resumen-' + (fp ? 'Fuera-de-presupuesto-' : '') + limpioArchivo(resumen.cliente) + '-' + limpioArchivo(resumen.obra) + '.pdf', items: itemsResumen() });
                }
            });
            document.addEventListener('keydown', (e) => {
                // La hoja de Compartir, si está encima, se queda con el Escape antes (fase de captura).
                if (e.key === 'Escape' && resumenAbierto()) cerrarResumen();
            });
        }
        resumen = { cliente: o.cliente, obra: o.obra, cargando: true };
        document.getElementById('resumen-obra-sub').textContent = [o.cliente, o.obra].filter(Boolean).join(' · ');
        m.classList.remove('hidden'); m.classList.add('flex');
        pintarResumen();
        const actual = resumen;
        try {
            const filas = [];
            for (let desde = 0; ; desde += 1000) {
                const { data, error } = await consultar((c) => db().from('partes_trabajo').select(c).ilike('obra', patronObra(o.obra)).order('fecha', { ascending: true }).range(desde, desde + 999));
                if (error) throw error;
                filas.push(...(data || []));
                if (!data || data.length < 1000) break;
            }
            if (resumen !== actual) return;
            const deLaObra = filas.filter((p) => norm(p.obra) === norm(o.obra) && norm(p.cliente) === norm(o.cliente));
            actual.grupos = { normal: calcularResumen(deLaObra.filter((p) => !fuera(p))), fuera: calcularResumen(deLaObra.filter(fuera)) };
            actual.vista = actual.grupos.normal.partes || !actual.grupos.fuera.partes ? 'normal' : 'fuera';
            actual.datos = actual.grupos[actual.vista];
        } catch (ex) {
            if (resumen !== actual) return;
            actual.error = mensajeError(ex);
        }
        actual.cargando = false;
        pintarResumen();
    }

    window.BomiPartes = {
        historial,
        // Resumen de horas y material de una obra ({ cliente, obra }). Solo Admin y SuperAdmin.
        resumenObra: (o) => abrirResumen(o),
        calcularResumen,
        // Cuadro «Mis horas · últimas 4 semanas» con «Ver todo el año», para mostrarlo fuera de Partes.
        horasEn,
        cargarHoras: cargarHorasMiDia,
        abrir() { iniciar(); return cargar(); },
        recargar() { return iniciado ? cargar() : Promise.resolve(); },
        // Abre "Nuevo parte" con cliente, obra, dirección y localidad ya rellenos.
        nuevoConDatos(datos) { iniciar(); return abrirFormulario('nuevo', null, datos || {}); },
    };
})();
