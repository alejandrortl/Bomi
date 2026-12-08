// js/modules/cuenta.js
// Pantallas del menú superior: "Mi Perfil" (todos), "Logotipo y empresa" (Admin/SuperAdmin) y "Almacenamiento" (SuperAdmin).
// Script clásico: expone window.BomiCuenta. Depende de `supabaseClient` y `window.currentUserProfile`.
(function () {
    'use strict';

    const INPUT = 'w-full bg-slate-50 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 rounded-xl p-3 text-sm';
    const MAX_LOGO = 2 * 1024 * 1024;
    const db = () => supabaseClient;
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const yo = () => window.currentUserProfile || null;
    const esAdmin = () => ['admin', 'superadmin'].includes(String(yo()?.rol ?? '').trim().toLowerCase());
    const campo = (id, etiqueta, valor, extra = '') =>
        `<div class="flex flex-col gap-1"><label for="${id}" class="text-xs font-medium">${etiqueta}</label><input id="${id}" value="${esc(valor)}" ${extra} class="${INPUT}"></div>`;
    // Tallas de ropa de trabajo (columna de `perfiles` -> etiqueta)
    const TALLAS = [
        ['talla_camiseta', 'Camiseta', 'Ej.: M'],
        ['talla_polo', 'Polo', 'Ej.: M'],
        ['talla_sudadera', 'Sudadera', 'Ej.: L'],
        ['talla_pantalon', 'Pantalón', 'Ej.: 42'],
        ['talla_bermudas', 'Bermudas', 'Ej.: 42'],
        ['talla_chaqueta', 'Chaqueta', 'Ej.: L'],
        ['talla_chaleco', 'Chaleco', 'Ej.: L'],
        ['talla_zapatos', 'Zapatos', 'Ej.: 43'],
    ];
    const solo = (etiqueta, valor) =>
        `<div class="flex flex-col gap-1"><span class="text-xs font-medium">${etiqueta}</span><p class="text-sm text-slate-500 px-1 break-words">${esc(valor || '—')}</p></div>`;
    const cabecera = (icono, titulo) =>
        `<h2 class="text-lg font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-blue-600">${icono}</span> ${titulo}</h2>`;
    const tarjeta = 'bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-sm p-5 flex flex-col gap-4';
    const BTN = 'bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-full font-medium self-end';

    function mensaje(id, texto, ok) {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = texto;
        el.className = 'text-sm rounded-xl p-3 ' + (ok
            ? 'text-emerald-800 bg-emerald-50 dark:text-emerald-200 dark:bg-emerald-950'
            : 'text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-950');
    }
    const ocultar = (id) => { const el = document.getElementById(id); if (el) { el.textContent = ''; el.className = 'hidden'; } };

    // ---------- Preferencias de notificaciones ----------
    // Cada tipo se puede desactivar; una clave ausente cuenta como activada.
    const TIPOS_AVISO = [
        { clave: 'aprobaciones', titulo: 'Aprobación de nuevos empleados', desc: 'Cuando alguien se registra y espera aprobación.', soloAdmin: true },
        { clave: 'tareas', titulo: 'Tareas asignadas a mí', desc: 'Cuando alguien me asigna una tarea en el Diario.' },
        { clave: 'material', titulo: 'Solicitudes de material', desc: 'Cuando alguien pide material, o se marca como pedido o recibido.' },
        { clave: 'generales', titulo: 'Mensajes y avisos generales', desc: 'Cuando un compañero me envía un mensaje.' },
    ];

    function htmlPreferencias(p) {
        // Si la base de datos aún no tiene la columna, el perfil no la trae: se muestra bloqueado y se explica.
        const disponible = p.preferencias_notificaciones !== undefined;
        const prefs = (disponible && p.preferencias_notificaciones) || {};
        const filas = TIPOS_AVISO.filter((t) => !t.soloAdmin || esAdmin()).map((t) => `
            <label class="flex items-start justify-between gap-4 cursor-pointer">
                <span class="flex flex-col"><span class="text-sm font-medium">${esc(t.titulo)}</span><span class="text-xs text-slate-500">${esc(t.desc)}</span></span>
                <input type="checkbox" role="switch" data-clave="${t.clave}" ${prefs[t.clave] === false ? '' : 'checked'} ${disponible ? '' : 'disabled'} class="mt-1 w-5 h-5 shrink-0 accent-blue-600">
            </label>`).join('');
        return `
            <form id="form-notif" class="${tarjeta}" onsubmit="return false">
                <h3 class="font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-blue-600">notifications</span> Notificaciones que quiero recibir</h3>
                ${filas}
                ${disponible ? '' : '<p class="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950 rounded-xl p-3">Estas opciones necesitan una actualización de la base de datos que aún no se ha aplicado. Mientras tanto recibes todos los avisos.</p>'}
                <p id="notif-msg" class="hidden" role="status"></p>
            </form>`;
    }

    async function cambiarPreferencia(e) {
        const caja = e.target;
        const clave = caja.dataset && caja.dataset.clave;
        if (!clave) return;
        const p = yo();
        const form = document.getElementById('form-notif');
        const cajas = [...form.querySelectorAll('input[type=checkbox]')];
        const nuevo = { ...(p.preferencias_notificaciones || {}), [clave]: caja.checked };
        ocultar('notif-msg');
        cajas.forEach((c) => { c.disabled = true; });
        try {
            const { data, error } = await db().from('perfiles').update({ preferencias_notificaciones: nuevo }).eq('id', p.id).select('id');
            if (error) throw error;
            if (!data || !data.length) throw new Error('No se pudo guardar tu preferencia.');
            p.preferencias_notificaciones = nuevo;
            mensaje('notif-msg', 'Preferencia guardada.', true);
        } catch (ex) {
            caja.checked = !caja.checked;   // vuelve a como estaba
            mensaje('notif-msg', ex.message || 'No se pudo guardar.', false);
        } finally {
            cajas.forEach((c) => { c.disabled = false; });
        }
    }

    // ---------- Tamaño de letra ----------
    // Se guarda en este dispositivo (bomi_letra, lo lee index.html antes de pintar) y en el perfil, para que siga al usuario.
    const CLAVE_LETRA = 'bomi_letra';
    const TAMANOS_LETRA = [
        ['pequena', 'Pequeña', 'text-xs'],
        ['normal', 'Normal', 'text-sm'],
        ['grande', 'Grande', 'text-base'],
        ['muy-grande', 'Muy grande', 'text-lg'],
    ];
    const letraValida = (v) => TAMANOS_LETRA.some(([k]) => k === v);
    function letraActual() {
        const v = document.documentElement.dataset.letra;
        return letraValida(v) ? v : 'normal';
    }
    function aplicarLetra(v) {
        if (!letraValida(v)) v = 'normal';
        if (v === 'normal') delete document.documentElement.dataset.letra;
        else document.documentElement.dataset.letra = v;
        try { localStorage.setItem(CLAVE_LETRA, v); } catch (e) { /* sin almacenamiento local */ }
    }
    // Al entrar: si el perfil trae una elección, manda sobre la del dispositivo
    function letraDesdePerfil(p) {
        const v = p && p.ui_preferencias && p.ui_preferencias.tamano_letra;
        if (letraValida(v)) aplicarLetra(v);
    }
    function htmlLetra() {
        const act = letraActual();
        return `
            <div id="letra-tarjeta" class="${tarjeta}">
                <h3 class="font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-blue-600">format_size</span> Tamaño de letra</h3>
                <p class="text-xs text-slate-500">Se recuerda la próxima vez que abras la app.</p>
                <div class="grid grid-cols-2 min-[400px]:grid-cols-4 gap-2" role="group" aria-label="Tamaño de letra">
                    ${TAMANOS_LETRA.map(([k, et, cl]) => `<button type="button" data-tam-letra="${k}" aria-pressed="${k === act}" class="flex flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-2 ${k === act ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-slate-200'}"><span class="${cl} font-semibold leading-none">Aa</span><span class="text-xs">${et}</span></button>`).join('')}
                </div>
            </div>`;
    }
    async function cambiarLetra(v) {
        aplicarLetra(v);
        const t = document.getElementById('letra-tarjeta');
        if (t) t.outerHTML = htmlLetra();
        enlazarLetra();
        const p = yo();
        if (!p) return;
        p.ui_preferencias = { ...(p.ui_preferencias || {}), tamano_letra: v };
        try { await db().from('perfiles').update({ ui_preferencias: p.ui_preferencias }).eq('id', p.id); } catch (e) { /* queda en el dispositivo */ }
    }
    function enlazarLetra() {
        document.querySelectorAll('#letra-tarjeta [data-tam-letra]').forEach((b) => b.addEventListener('click', () => {
            if (b.dataset.tamLetra !== letraActual()) cambiarLetra(b.dataset.tamLetra);
        }));
    }

    // ---------- Aspecto (claro / oscuro) ----------
    // Antes era un desplegable en la barra de arriba. Se guarda en este dispositivo.
    const TEMAS = [
        ['auto', 'Automático', 'contrast'],
        ['claro', 'Claro', 'light_mode'],
        ['oscuro', 'Oscuro', 'dark_mode'],
    ];
    const temaActual = () => (window.BomiTema ? window.BomiTema.actual() : 'auto');
    function htmlTema() {
        const act = temaActual();
        return `
            <div id="tema-tarjeta" class="${tarjeta}">
                <h3 class="font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-blue-600">contrast</span> Aspecto</h3>
                <p class="text-xs text-slate-500">«Automático» sigue al móvil: claro de día y oscuro si lo tienes activado.</p>
                <div class="grid grid-cols-3 gap-2" role="group" aria-label="Aspecto">
                    ${TEMAS.map(([k, et, ic]) => `<button type="button" data-tema="${k}" aria-pressed="${k === act}" class="flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 ${k === act ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-slate-200'}"><span class="material-symbols-outlined text-[22px]">${ic}</span><span class="text-xs">${et}</span></button>`).join('')}
                </div>
            </div>`;
    }
    function enlazarTema() {
        document.querySelectorAll('#tema-tarjeta [data-tema]').forEach((b) => b.addEventListener('click', () => {
            if (!window.BomiTema || b.dataset.tema === temaActual()) return;
            window.BomiTema.aplicar(b.dataset.tema);
            const t = document.getElementById('tema-tarjeta');
            if (t) t.outerHTML = htmlTema();
            enlazarTema();
        }));
    }

    // ---------- Mi Perfil ----------
    function abrirPerfil() {
        const p = yo();
        const vista = document.getElementById('view-perfil');
        if (!vista || !p) return;
        vista.innerHTML = `
            ${cabecera('person', 'Mi perfil')}
            <form id="form-perfil" class="${tarjeta}">
                ${campo('perfil-nombre', 'Nombre', p.nombre, 'type="text" required autocomplete="given-name"')}
                ${campo('perfil-apellido', 'Apellido', p.apellido, 'type="text" autocomplete="family-name"')}
                ${campo('perfil-telefono', 'Teléfono', p.telefono, 'type="tel" inputmode="tel" maxlength="15" autocomplete="tel"')}
                ${solo('Correo', p.email)}
                <div class="flex flex-col gap-2 border-t border-slate-200 dark:border-zinc-800 pt-4">
                    <h3 class="text-sm font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-blue-600">checkroom</span> Mis tallas</h3>
                    <p class="text-xs text-slate-500">Ropa de trabajo. Solo las ven los administradores.</p>
                    <div class="grid grid-cols-2 gap-3">
                        ${TALLAS.map(([k, et, ej]) => campo('perfil-' + k.replace('_', '-'), et, p[k], `type="text" maxlength="10" placeholder="${ej}" autocomplete="off"`)).join('')}
                    </div>
                </div>
                <p id="perfil-msg" class="hidden" role="status"></p>
                <button type="submit" id="perfil-guardar" class="${BTN}">Guardar</button>
            </form>
            ${htmlLetra()}
            ${htmlTema()}
            ${htmlPreferencias(p)}
            <div id="push-tarjeta" class="${tarjeta}"></div>
            <form id="form-password" class="${tarjeta}" autocomplete="off">
                <h3 class="font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-blue-600">lock</span> Cambiar contraseña</h3>
                ${campo('pass-nueva', 'Nueva contraseña', '', 'type="password" required minlength="6" autocomplete="new-password"')}
                ${campo('pass-repite', 'Repite la nueva contraseña', '', 'type="password" required minlength="6" autocomplete="new-password"')}
                <p id="pass-msg" class="hidden" role="status"></p>
                <button type="submit" id="pass-guardar" class="${BTN}">Cambiar contraseña</button>
            </form>
            <div class="${tarjeta}">
                <h3 class="font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-blue-600">visibility</span> Tutorial</h3>
                <p class="text-xs text-slate-500">Un recorrido rápido por la app con datos de ejemplo.</p>
                <button type="button" id="perfil-ver-tutorial" class="${BTN}">Ver tutorial</button>
            </div>`;
        document.getElementById('form-perfil').addEventListener('submit', guardarPerfil);
        document.getElementById('form-password').addEventListener('submit', cambiarPassword);
        document.getElementById('perfil-ver-tutorial').addEventListener('click', () => { if (window.BomiTutorial) window.BomiTutorial.abrir('perfil'); });
        const fn = document.getElementById('form-notif');
        if (fn) fn.addEventListener('change', cambiarPreferencia);
        enlazarLetra();
        enlazarTema();
        pintarPush();
    }

    // ---------- Avisos en este dispositivo (push) ----------
    async function pintarPush(msgTxt, msgOk) {
        const cont = document.getElementById('push-tarjeta');
        if (!cont) return;
        const est = window.BomiPush ? await window.BomiPush.estado() : 'no-soportado';
        const textos = {
            activo: 'Este dispositivo recibe los avisos aunque la app esté cerrada.',
            inactivo: 'Activa los avisos para recibir una notificación en el móvil, como en cualquier otra aplicación, aunque la app esté cerrada.',
            bloqueado: 'Los avisos están bloqueados en este dispositivo. Actívalos en los ajustes del navegador o del móvil y vuelve aquí.',
            instalar: 'En iPhone/iPad primero añade la app a la pantalla de inicio (Compartir → Añadir a pantalla de inicio), ábrela desde ese icono y vuelve aquí para activar los avisos.',
            'no-soportado': 'Este navegador no permite avisos push.',
        };
        cont.innerHTML = `
            <h3 class="font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-[20px] text-blue-600">phonelink_ring</span> Avisos en este dispositivo</h3>
            <p class="text-sm text-slate-600 dark:text-slate-300">${esc(textos[est] || textos['no-soportado'])}</p>
            ${est === 'inactivo' ? `<button type="button" data-push="activar" class="${BTN}">Activar avisos</button>` : ''}
            ${est === 'activo' ? `<button type="button" data-push="desactivar" class="text-sm text-slate-600 dark:text-slate-300 underline self-end">Desactivar en este dispositivo</button>` : ''}
            <p id="push-msg" class="${msgTxt ? '' : 'hidden'} text-sm ${msgOk ? 'text-green-700 dark:text-green-300' : 'text-red-600 dark:text-red-400'}" role="status">${esc(msgTxt || '')}</p>`;
        cont.querySelectorAll('[data-push]').forEach((b) => b.addEventListener('click', async () => {
            b.disabled = true;
            try {
                if (b.dataset.push === 'activar') { await window.BomiPush.activar(); await pintarPush('Avisos activados en este dispositivo.', true); }
                else { await window.BomiPush.desactivar(); await pintarPush('Avisos desactivados en este dispositivo.', true); }
            } catch (ex) { await pintarPush(ex.message || 'No se pudo completar.', false); }
        }));
    }

    async function guardarPerfil(e) {
        e.preventDefault();
        const p = yo();
        const btn = document.getElementById('perfil-guardar');
        const cambios = {
            nombre: document.getElementById('perfil-nombre').value.trim(),
            apellido: document.getElementById('perfil-apellido').value.trim(),
            telefono: document.getElementById('perfil-telefono').value.trim(),
        };
        TALLAS.forEach(([k]) => { cambios[k] = document.getElementById('perfil-' + k.replace('_', '-')).value.trim() || null; });
        ocultar('perfil-msg');
        if (!cambios.nombre) { mensaje('perfil-msg', 'El nombre es obligatorio.', false); return; }
        btn.disabled = true;
        btn.textContent = 'Guardando...';
        try {
            const { data, error } = await db().from('perfiles').update(cambios).eq('id', p.id).select('id');
            if (error) throw error;
            if (!data || !data.length) throw new Error('No se pudo guardar tu perfil.');
            Object.assign(p, cambios);
            mensaje('perfil-msg', 'Cambios guardados.', true);
            window.dispatchEvent(new CustomEvent('perfilActualizado'));
        } catch (ex) {
            mensaje('perfil-msg', ex.message || 'No se pudo guardar.', false);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Guardar';
        }
    }

    function traducirErrorPassword(m) {
        const t = String(m || '').toLowerCase();
        if (t.includes('different from the old')) return 'La nueva contraseña debe ser distinta de la actual.';
        if (t.includes('at least') || t.includes('weak') || t.includes('too short')) return 'La contraseña es demasiado débil o corta. Usa al menos 6 caracteres.';
        if (t.includes('reauth') || t.includes('session') || t.includes('jwt')) return 'Tu sesión ha caducado. Cierra sesión, vuelve a entrar e inténtalo otra vez.';
        return m || 'No se pudo cambiar la contraseña.';
    }

    async function cambiarPassword(e) {
        e.preventDefault();
        const btn = document.getElementById('pass-guardar');
        const nueva = document.getElementById('pass-nueva').value;
        const repite = document.getElementById('pass-repite').value;
        ocultar('pass-msg');
        if (nueva.length < 6) { mensaje('pass-msg', 'La contraseña debe tener al menos 6 caracteres.', false); return; }
        if (nueva !== repite) { mensaje('pass-msg', 'Las contraseñas no coinciden.', false); return; }
        btn.disabled = true;
        btn.textContent = 'Cambiando...';
        try {
            const { error } = await db().auth.updateUser({ password: nueva });
            if (error) throw error;
            document.getElementById('form-password').reset();
            mensaje('pass-msg', 'Contraseña cambiada correctamente.', true);
        } catch (ex) {
            mensaje('pass-msg', traducirErrorPassword(ex.message), false);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Cambiar contraseña';
        }
    }

    // ---------- Logotipo y empresa ----------
    let empresaId = null;
    let logoUrl = '';
    let logoNuevo = null;

    const logoHtml = (url) => url
        ? `<img id="empresa-logo-img" src="${esc(url)}" alt="Logotipo de la empresa" class="max-h-28 max-w-full object-contain rounded-lg bg-white p-2 border border-slate-200 dark:border-zinc-700">`
        : '<p id="empresa-logo-vacio" class="text-sm text-slate-500">Todavía no hay logotipo.</p>';

    async function abrirEmpresa() {
        const vista = document.getElementById('view-empresa');
        if (!vista) return;
        if (!esAdmin()) { vista.innerHTML = `${cabecera('business', 'Logotipo y empresa')}<p class="text-slate-500">Solo un administrador puede ver esta sección.</p>`; return; }
        vista.innerHTML = '<div class="text-center p-4"><span class="material-symbols-outlined animate-spin text-blue-600 text-3xl">sync</span></div>';
        const { data, error } = await db().from('configuracion_empresa').select('*').order('id', { ascending: true }).limit(1);
        if (error) { vista.innerHTML = `<p class="text-red-500 text-center">Error al cargar los datos: ${esc(error.message)}</p>`; return; }
        const c = (data && data[0]) || {};
        empresaId = c.id ?? null;
        logoUrl = c.logo_url || '';
        logoNuevo = null;
        vista.innerHTML = `
            ${cabecera('business', 'Logotipo y empresa')}
            <form id="form-empresa" class="${tarjeta}">
                <div class="flex flex-col gap-2">
                    <span class="text-xs font-medium">Logotipo</span>
                    <div id="empresa-logo" class="flex items-center">${logoHtml(logoUrl)}</div>
                    <input id="empresa-logo-file" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" aria-label="Elegir logotipo" class="text-sm file:mr-3 file:rounded-full file:border-0 file:bg-slate-100 dark:file:bg-zinc-800 file:px-4 file:py-2 file:text-sm file:font-medium">
                    <p class="text-xs text-slate-500">PNG, JPG, WebP o SVG, máximo 2 MB.</p>
                </div>
                ${campo('empresa-nombre', 'Nombre de la empresa', c.nombre_fiscal, 'type="text" required')}
                ${campo('empresa-cif', 'CIF / NIF', c.cif, 'type="text"')}
                ${campo('empresa-direccion', 'Dirección', c.direccion, 'type="text"')}
                ${campo('empresa-telefono', 'Teléfono', c.telefono, 'type="text"')}
                ${campo('empresa-email', 'Correo', c.email, 'type="email"')}
                <p id="empresa-msg" class="hidden" role="status"></p>
                <button type="submit" id="empresa-guardar" class="${BTN}">Guardar</button>
            </form>`;
        document.getElementById('empresa-logo-file').addEventListener('change', elegirLogo);
        document.getElementById('form-empresa').addEventListener('submit', guardarEmpresa);
    }

    function elegirLogo(e) {
        const f = e.target.files && e.target.files[0];
        ocultar('empresa-msg');
        if (!f) { logoNuevo = null; return; }
        if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type)) { e.target.value = ''; logoNuevo = null; mensaje('empresa-msg', 'El logotipo debe ser una imagen PNG, JPG, WebP o SVG.', false); return; }
        if (f.size > MAX_LOGO) { e.target.value = ''; logoNuevo = null; mensaje('empresa-msg', 'El logotipo supera los 2 MB.', false); return; }
        logoNuevo = f;
        document.getElementById('empresa-logo').innerHTML = logoHtml(URL.createObjectURL(f));
    }

    // ---------- Iconos de la app (acceso directo / instalación) a partir del logotipo ----------
    const TAM_ICONOS = [180, 192, 512];
    const marcaDe = (url) => { const m = /\/logo_(\d+)\.[a-z0-9]+(?:\?.*)?$/i.exec(url || ''); return m ? m[1] : ''; };

    function cargarImagen(blob) {
        return new Promise((ok, ko) => {
            const u = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => { URL.revokeObjectURL(u); ok(img); };
            img.onerror = () => { URL.revokeObjectURL(u); ko(new Error('No se pudo leer la imagen del logotipo.')); };
            img.src = u;
        });
    }

    // Recuadro del logotipo sin los márgenes blancos o transparentes que traiga la imagen
    function recorteLogo(img) {
        const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
        const todo = { x: 0, y: 0, w: w0, h: h0 };
        try {
            const k = Math.min(1, 400 / Math.max(w0, h0));    // se analiza en pequeño: es rápido y basta
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
            const g = c.getContext('2d');
            g.drawImage(img, 0, 0, c.width, c.height);
            const d = g.getImageData(0, 0, c.width, c.height).data;
            let x1 = c.width, y1 = c.height, x2 = -1, y2 = -1;
            for (let y = 0; y < c.height; y++) {
                for (let x = 0; x < c.width; x++) {
                    const i = (y * c.width + x) * 4;
                    if (d[i + 3] > 16 && (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240)) {
                        if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
                    }
                }
            }
            if (x2 < 0) return todo;   // imagen en blanco: se deja como está
            return { x: x1 / k, y: y1 / k, w: Math.min(w0, (x2 - x1 + 1) / k), h: Math.min(h0, (y2 - y1 + 1) / k) };
        } catch (e) { return todo; }
    }

    // Cuadrado con fondo blanco y el logotipo (sin márgenes propios) centrado.
    // ocupa: parte del lado que puede llenar el logo. Los iconos "adaptables" (pantalla de inicio de Android)
    // necesitan margen porque el móvil recorta los bordes; el normal, que usa la pantalla de carga, va casi a sangre.
    function dibujarIcono(img, lado, ocupa) {
        const c = document.createElement('canvas');
        c.width = c.height = lado;
        const g = c.getContext('2d');
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, lado, lado);
        const r = recorteLogo(img);
        const k = Math.min((lado * ocupa) / r.w, (lado * ocupa) / r.h);
        const w = r.w * k, h = r.h * k;
        g.drawImage(img, r.x, r.y, r.w, r.h, (lado - w) / 2, (lado - h) / 2, w, h);
        return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('No se pudo crear el icono.'))), 'image/png'));
    }

    // icono_any: logo grande (pantalla de carga, pestaña del navegador) · icono_mask: con margen (icono adaptable)
    const TIPOS_ICONO = [['any', 0.92], ['mask', 0.78]];
    async function generarIconos(blob, marca) {
        const img = await cargarImagen(blob);
        for (const [tipo, ocupa] of TIPOS_ICONO) {
            for (const t of TAM_ICONOS) {
                const png = await dibujarIcono(img, t, ocupa);
                const { error } = await db().storage.from('empresa').upload(`icono_${tipo}${t}_${marca}.png`, png, { contentType: 'image/png', upsert: false });
                // Si ya existía (otro administrador lo generó a la vez) no es un problema.
                if (error && !/exist|duplicate/i.test(error.message || '')) throw error;
            }
        }
    }

    // Si el logotipo guardado aún no tiene iconos (p. ej. se subió antes de esta mejora), se generan.
    async function asegurarIconos() {
        try {
            if (!esAdmin()) return;
            let url = logoUrl;
            if (!url) {
                const { data } = await db().from('configuracion_empresa').select('logo_url').order('id', { ascending: true }).limit(1);
                url = data && data[0] && data[0].logo_url;
            }
            const marca = marcaDe(url);
            if (!marca) return;
            const base = url.replace(/\/logo_\d+\.[a-z0-9]+(?:\?.*)?$/i, '');
            const existe = await fetch(`${base}/icono_any512_${marca}.png`, { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
            if (existe) return;
            const r = await fetch(url);
            if (!r.ok) return;
            await generarIconos(await r.blob(), marca);
        } catch (e) { /* los iconos son un extra: nunca deben estorbar */ }
    }

    async function subirLogo(f) {
        const ext = (f.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
        const marca = String(Date.now());
        const ruta = `logo_${marca}.${ext}`;
        const { error } = await db().storage.from('empresa').upload(ruta, f, { contentType: f.type, upsert: false });
        if (error) throw error;
        try { await generarIconos(f, marca); } catch (ex) { /* se reintentará al abrir esta pantalla */ }
        return db().storage.from('empresa').getPublicUrl(ruta).data.publicUrl;
    }

    async function guardarEmpresa(e) {
        e.preventDefault();
        if (!esAdmin()) return;
        const btn = document.getElementById('empresa-guardar');
        const v = (id) => document.getElementById(id).value.trim();
        const nombre = v('empresa-nombre');
        ocultar('empresa-msg');
        if (!nombre) { mensaje('empresa-msg', 'El nombre de la empresa es obligatorio.', false); return; }
        btn.disabled = true;
        btn.textContent = 'Guardando...';
        try {
            let url = logoUrl;
            if (logoNuevo) url = await subirLogo(logoNuevo);
            const fila = { nombre_fiscal: nombre, cif: v('empresa-cif'), direccion: v('empresa-direccion'), telefono: v('empresa-telefono'), email: v('empresa-email'), logo_url: url || null };
            const consulta = empresaId == null
                ? db().from('configuracion_empresa').insert([fila]).select('id')
                : db().from('configuracion_empresa').update(fila).eq('id', empresaId).select('id');
            const { data, error } = await consulta;
            if (error) throw error;
            if (!data || !data.length) throw new Error('No se pudieron guardar los datos: no tienes permiso.');
            empresaId = data[0].id;
            logoUrl = url || '';
            logoNuevo = null;
            mensaje('empresa-msg', 'Cambios guardados.', true);
            window.dispatchEvent(new CustomEvent('empresaActualizada', { detail: { nombre, logo_url: logoUrl } }));
        } catch (ex) {
            mensaje('empresa-msg', ex.message || 'No se pudo guardar.', false);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Guardar';
        }
    }


    // ---------- Almacenamiento (solo SuperAdmin) ----------
    // Lo mide la función `fotos-obra` (acción «almacenamiento»): Cloudflare R2 y el Drive de las copias.
    const esSuper = () => String(yo()?.rol ?? '').trim().toLowerCase() === 'superadmin';
    const ALMACENES = {
        r2: { icono: 'cloud', titulo: 'Cloudflare R2', sub: 'Fotos y pizarras de la app', base: 1e9, margen: 'Aviso cuando falten 2 GB.',
            alLimite: 'Al pasar de 10 GB la app sigue funcionando, pero Cloudflare cobra cada GB de más (unos 0,015 $ al mes por GB).' },
        drive: { icono: 'add_to_drive', titulo: 'Google Drive', sub: 'Copias de partes, fotos y pizarras', base: 2 ** 30, margen: 'Aviso cuando falte 1 GB.',
            alLimite: 'Google cuenta junto Drive, Gmail y Google Fotos. Si se llena no cobra solo: las copias dejan de guardarse en Drive hasta liberar espacio o ampliarlo.' },
    };
    const numGb = (b, base) => (b / base).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
    const fechaHora = (v) => v ? new Date(v).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

    function htmlAlmacen(id, f) {
        const a = ALMACENES[id];
        const usado = f && f.usado_bytes != null ? Number(f.usado_bytes) : null;
        const limite = f && f.limite_bytes != null ? Number(f.limite_bytes) : null;
        const aviso = f && f.aviso_bytes != null ? Number(f.aviso_bytes) : null;
        let cuerpo = '';
        if (usado != null) {
            const pct = limite ? Math.min(100, (usado / limite) * 100) : 0;
            const cerca = aviso != null && usado >= aviso;
            const lleno = limite && usado >= limite;
            const color = lleno ? 'bg-red-600' : cerca ? 'bg-amber-500' : 'bg-emerald-600';
            cuerpo += `
                <div class="flex items-baseline justify-between gap-2">
                    <span class="text-2xl font-semibold" data-usado="${id}">${numGb(usado, a.base)} GB</span>
                    <span class="text-sm text-slate-500">${limite ? 'de ' + numGb(limite, a.base) + ' GB' + (id === 'r2' ? ' gratis' : '') : 'sin límite'}</span>
                </div>
                ${limite ? `<div class="h-3 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><div class="h-full ${color}" style="width:${Math.max(pct, 1).toFixed(1)}%"></div></div>
                <p class="text-sm ${cerca ? 'text-amber-700 dark:text-amber-300 font-medium' : 'text-slate-600 dark:text-slate-300'}" data-queda="${id}">${lleno ? 'Límite superado.' : 'Quedan ' + numGb(limite - usado, a.base) + ' GB (' + pct.toFixed(1).replace('.', ',') + ' % usado).'}</p>` : ''}
                ${f.archivos != null ? `<p class="text-xs text-slate-500">${Number(f.archivos).toLocaleString('es-ES')} archivos</p>` : ''}`;
        } else {
            cuerpo += '<p class="text-sm text-slate-500">Todavía no hay ninguna medida.</p>';
        }
        if (f && f.error) cuerpo += `<p class="text-sm rounded-xl p-3 text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-950">${esc(f.error)}</p>`;
        cuerpo += `<p class="text-xs text-slate-500">${esc(a.margen)} ${esc(a.alLimite)}</p>
                   <p class="text-xs text-slate-400">Comprobado: ${fechaHora(f && f.comprobado_at)}${f && f.avisado_at ? ' · Último aviso: ' + fechaHora(f.avisado_at) : ''}</p>`;
        return `<div class="${tarjeta}" data-almacen="${id}">
            <div class="flex items-center gap-3"><span class="material-symbols-outlined text-blue-600">${a.icono}</span>
                <div class="flex flex-col"><span class="font-semibold">${a.titulo}</span><span class="text-xs text-slate-500">${a.sub}</span></div></div>
            ${cuerpo}</div>`;
    }

    async function abrirAlmacenamiento() {
        const vista = document.getElementById('view-almacenamiento');
        if (!vista) return;
        const titulo = cabecera('cloud', 'Almacenamiento');
        if (!esSuper()) { vista.innerHTML = `${titulo}<p class="text-slate-500">Solo un SuperAdmin puede ver esta sección.</p>`; return; }
        vista.innerHTML = `${titulo}<p class="text-sm text-slate-500" id="almacen-cargando">Midiendo el espacio usado… (puede tardar unos segundos)</p>`;
        let filas = [], fallo = '';
        try {
            const { data, error } = await db().functions.invoke('fotos-obra', { body: { accion: 'almacenamiento' } });
            if (error) {
                let msg = error.message;
                try { const d = await error.context.json(); if (d && d.error) msg = d.error; } catch (e) { /* sin detalle */ }
                throw new Error(msg);
            }
            if (data && data.error) throw new Error(data.error);
            filas = (data && data.estado) || [];
        } catch (ex) {
            const m = String(ex.message || ex);
            fallo = /desconocida|almacenamiento_estado|relation|does not exist/i.test(m)
                ? 'Falta activarlo en Supabase (ejecutar el SQL y actualizar la función «fotos-obra»).'
                : /fetch|network|conexi/i.test(m) ? 'Sin conexión: no se puede medir ahora.' : m;
        }
        const de = (id) => filas.find((f) => f.id === id) || null;
        vista.innerHTML = `${titulo}
            <p class="text-sm text-slate-500">Solo lo ven los SuperAdmin. Se comprueba solo cada mañana y, si se acerca al límite, os llega un aviso.</p>
            ${fallo ? `<p id="almacen-error" class="text-sm rounded-xl p-3 text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-950">${esc(fallo)}</p>` : ''}
            ${htmlAlmacen('r2', de('r2'))}
            ${htmlAlmacen('drive', de('drive'))}
            <button type="button" id="almacen-actualizar" class="${BTN} flex items-center gap-2"><span class="material-symbols-outlined text-[18px]">refresh</span> Actualizar</button>`;
        document.getElementById('almacen-actualizar').addEventListener('click', abrirAlmacenamiento);
    }

    window.addEventListener('userLoggedIn', () => { asegurarIconos(); });
    window.BomiCuenta = { abrirPerfil, abrirEmpresa, abrirAlmacenamiento, asegurarIconos, letraDesdePerfil };
})();
