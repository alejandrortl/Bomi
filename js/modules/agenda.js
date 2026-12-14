// js/modules/agenda.js — «Agenda» (solo Admin y SuperAdmin; se abre desde el menú de tu nombre o desde el Diario).
// No tiene datos propios: sus elementos son las tareas del Diario (window.BomiDiario, en js/app.js).
//   · Arriba, «Citas por pedir»: tareas de tipo «Pedir cita» (hay que llamar al cliente para quedar), con botones
//     Llamar, WhatsApp y Email, y «Cita cerrada», que la pasa a Trabajo con su día para asignarle operario.
//   · Debajo, la semana (lunes a sábado; el domingo solo si ese día hay algo) o un día, con cada tarea del color
//     de su estado: hecha, a medias (lista de trabajos sin terminar), pendiente de otro día, sin asignar o por hacer.
//   · Lo importante es el día; la hora es opcional y, si la hay, ordena las tareas del día.
//   · Lo no terminado de días pasados sale HOY como pendiente (sin operario, lo quita la base de datos), igual que en
//     el Diario. Lo que se terminó otro día distinto al suyo sale el día en que se terminó (completada_el).
//   · Tocar una tarea abre la misma ficha del Diario (desde ahí se edita y se asigna el operario).
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    const D = () => window.BomiDiario;
    const esAdmin = () => ['admin', 'superadmin'].includes(norm((window.currentUserProfile || {}).rol));
    const CLAVE_MODO = 'bomi_agenda_modo';

    let modo = 'semana';
    try { if (localStorage.getItem(CLAVE_MODO) === 'dia') modo = 'dia'; } catch (e) { /* sin almacenamiento local */ }
    let refDia = null;        // día que se está viendo (en semana: cualquier día de esa semana)
    let verTodasCitas = false;

    // ---------- Fechas (ISO AAAA-MM-DD, hora local) ----------
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const deIso = (s) => { const [a, m, d] = String(s).split('-').map(Number); return new Date(a, m - 1, d, 12); };
    const hoy = () => iso(new Date());
    const sumar = (s, n) => { const d = deIso(s); d.setDate(d.getDate() + n); return iso(d); };
    const lunesDe = (s) => { const d = deIso(s); return sumar(s, -((d.getDay() || 7) - 1)); };
    const esDomingo = (s) => deIso(s).getDay() === 0;
    const ddmm = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? `${m[3]}/${m[2]}` : ''; };
    function semanaIso(s) {
        const f = deIso(s);
        const d = new Date(Date.UTC(f.getFullYear(), f.getMonth(), f.getDate() + 3 - ((f.getDay() + 6) % 7)));
        const ene4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
        return 1 + Math.round(((d - ene4) / 864e5 - 3 + ((ene4.getUTCDay() + 6) % 7)) / 7);
    }
    const nombreDia = (s, opc) => { const t = deIso(s).toLocaleDateString('es-ES', opc || { weekday: 'long', day: 'numeric', month: 'short' }); return t.charAt(0).toUpperCase() + t.slice(1); };
    const fechaDe = (t) => String(t.fecha || '').slice(0, 10);

    // ---------- En qué día sale cada tarea y de qué color ----------
    function diaEnAgenda(t) {
        if (t.tipo === 'cita') return '';
        const f = fechaDe(t);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return '';
        const h = hoy();
        if (t.completada) { const c = String(t.completada_el || '').slice(0, 10); return c && c > f ? c : f; }
        return f < h ? h : f;   // sin terminar de un día pasado: hoy, como pendiente
    }
    function estadoAgenda(t) {
        const f = fechaDe(t);
        const desde = String(t.pendiente_desde || f).slice(0, 10);
        const arrastrada = !t.completada && (f < hoy() || (!!t.pendiente_desde && desde < f));
        let clave;
        if (t.completada) clave = 'hecha';
        else if (D().estado(t) === 'falta') clave = 'falta';
        else if (arrastrada) clave = 'pendiente';
        else if (!String(t.operario_asignado || '').trim()) clave = 'sinasignar';
        else clave = 'porhacer';
        return { clave, arrastrada, desde };
    }
    const ESTILOS = {
        hecha: { nombre: 'Hecho', borde: 'border-l-emerald-500', fondo: 'bg-emerald-50 dark:bg-emerald-950/30', chip: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200', icono: 'check_circle' },
        falta: { nombre: 'A medias', borde: 'border-l-violet-500', fondo: 'bg-violet-50 dark:bg-violet-950/30', chip: 'bg-violet-100 text-violet-800 dark:bg-violet-900/50 dark:text-violet-200', icono: 'timelapse' },
        pendiente: { nombre: 'Pendiente', borde: 'border-l-amber-500', fondo: 'bg-amber-50 dark:bg-amber-950/30', chip: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200', icono: 'schedule' },
        sinasignar: { nombre: 'Sin asignar', borde: 'border-l-slate-400', fondo: 'bg-white dark:bg-zinc-900', chip: 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-slate-300', icono: 'person_off' },
        porhacer: { nombre: 'Por hacer', borde: 'border-l-blue-500', fondo: 'bg-white dark:bg-zinc-900', chip: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200', icono: 'engineering' },
    };
    function chipEstado(t, e) {
        const s = ESTILOS[e.clave];
        let txt = s.nombre;
        if (e.clave === 'falta') {
            const q = D().pendientesLista(t);
            txt += ` · ${q === 1 ? 'queda 1' : 'quedan ' + q}` + (e.arrastrada ? ' · desde el ' + ddmm(e.desde) : '');
        }
        if (e.clave === 'pendiente') txt += ' desde el ' + ddmm(e.desde);
        return `<span class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${s.chip}" data-estado-agenda="${e.clave}"><span class="material-symbols-outlined text-[14px]">${s.icono}</span>${esc(txt)}</span>`;
    }
    function leyendaHtml() {
        return '<div class="flex flex-wrap gap-1.5" aria-label="Colores">' + ['porhacer', 'sinasignar', 'pendiente', 'falta', 'hecha'].map((k) =>
            `<span class="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${ESTILOS[k].chip}"><span class="material-symbols-outlined text-[14px]">${ESTILOS[k].icono}</span>${ESTILOS[k].nombre}</span>`).join('') + '</div>';
    }

    // ---------- Tarjetas ----------
    function tarjetaTarea(t, grande) {
        const e = estadoAgenda(t);
        const s = ESTILOS[e.clave];
        const hora = D().horaCorta(t.hora);
        const op = String(t.operario_asignado || '').trim();
        const total = D().totalLista(t);
        const lugar = [t.direccion, t.localidad].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
        const notas = String(t.notas || '').split('\n')[0].trim();
        return `<button type="button" data-agenda-tarea="${esc(t.id)}" class="w-full text-left rounded-xl border border-slate-200 dark:border-zinc-800 border-l-4 ${s.borde} ${s.fondo} ${t.completada ? 'opacity-80' : ''} px-3 py-2 flex flex-col gap-1 shadow-sm hover:shadow active:scale-[.99] transition">
            <span class="flex flex-wrap items-center gap-1.5">${hora ? `<span class="text-xs font-bold text-slate-700 dark:text-slate-200">${esc(hora)}</span>` : ''}${chipEstado(t, e)}</span>
            <span class="text-sm font-semibold ${grande ? '' : 'truncate'} ${t.completada ? 'line-through text-slate-500' : ''}">${esc(t.cliente || 'Sin cliente')}${t.obra ? ' · ' + esc(t.obra) : ''}</span>
            <span class="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1 min-w-0"><span class="material-symbols-outlined text-[14px] shrink-0">${op ? 'engineering' : 'person_off'}</span><span class="truncate">${esc(op || 'Sin operario')}${!op && t.operario_original ? ' (estaba con ' + esc(t.operario_original) + ')' : ''}</span></span>
            ${grande && lugar ? `<span class="text-xs text-slate-500 flex items-start gap-1"><span class="material-symbols-outlined text-[14px] shrink-0">location_on</span><span>${esc(lugar)}</span></span>` : ''}
            ${grande && total ? `<span class="text-xs text-slate-500 flex items-center gap-1"><span class="material-symbols-outlined text-[14px]">checklist</span>${total - D().pendientesLista(t)} de ${total} trabajos hechos</span>` : ''}
            ${grande && notas ? `<span class="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">${esc(notas)}</span>` : ''}
        </button>`;
    }
    function ordenarDia(lista) {
        const orden = { pendiente: 0, falta: 1, sinasignar: 2, porhacer: 2, hecha: 3 };
        return lista.slice().sort((a, b) => {
            const ea = estadoAgenda(a), eb = estadoAgenda(b);
            if (!!a.completada !== !!b.completada) return a.completada ? 1 : -1;
            const ha = D().horaCorta(a.hora) || '99', hb = D().horaCorta(b.hora) || '99';
            if (ha !== hb) return ha < hb ? -1 : 1;
            return orden[ea.clave] - orden[eb.clave] || String(a.cliente || '').localeCompare(String(b.cliente || ''), 'es');
        });
    }

    // ---------- Citas por pedir ----------
    function citasPorPedir() {
        return D().tareas().filter((t) => t.tipo === 'cita' && !t.completada)
            .sort((a, b) => (fechaDe(a) || '0000') < (fechaDe(b) || '0000') ? -1 : (fechaDe(a) || '0000') > (fechaDe(b) || '0000') ? 1 : String(a.cliente || '').localeCompare(String(b.cliente || ''), 'es'));
    }
    function tarjetaCita(t) {
        const f = fechaDe(t);
        const yaToca = !f || f <= hoy();
        const lugar = [t.obra, t.localidad].map((x) => String(x || '').trim()).filter(Boolean).join(' · ');
        const que = String(t.notas || '').split('\n')[0].trim();
        const tel = D().enlacesCita(t).telefono;
        return `<div data-agenda-cita="${esc(t.id)}" class="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/20 p-3 flex flex-col gap-2">
            <button type="button" data-agenda-tarea="${esc(t.id)}" class="text-left flex flex-col gap-0.5">
                <span class="flex flex-wrap items-center gap-1.5"><span class="text-sm font-semibold">${esc(t.cliente || 'Sin cliente')}</span>${lugar ? `<span class="text-xs text-slate-500">${esc(lugar)}</span>` : ''}</span>
                ${que ? `<span class="text-xs text-slate-700 dark:text-slate-300 line-clamp-2">${esc(que)}</span>` : ''}
                <span class="text-xs ${yaToca ? 'text-amber-800 dark:text-amber-300 font-semibold' : 'text-slate-500'} flex items-center gap-1"><span class="material-symbols-outlined text-[14px]">${yaToca ? 'phone_in_talk' : 'event'}</span>${yaToca ? 'Para llamar ya' : 'Llamar a partir del ' + esc(ddmm(f))}${tel ? ' · ' + esc(tel) : ' · falta el teléfono'}</span>
            </button>
            ${D().botonesCitaHtml(t, true)}
        </div>`;
    }
    function citasHtml() {
        const citas = citasPorPedir();
        const MAX = 4;
        const vistas = verTodasCitas ? citas : citas.slice(0, MAX);
        return `<div class="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-4 flex flex-col gap-3 shadow-sm" id="agenda-citas">
            <div class="flex items-center justify-between gap-2">
                <h3 class="font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-amber-600">phone_in_talk</span>Citas por pedir <span class="text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 px-2 py-0.5 rounded-full">${citas.length}</span></h3>
                <button type="button" id="agenda-nueva-cita" class="shrink-0 text-sm bg-amber-500 hover:bg-amber-600 text-white px-3 py-1.5 rounded-full font-medium flex items-center gap-1"><span class="material-symbols-outlined text-[18px]">add</span>Cita</button>
            </div>
            ${citas.length ? `<div class="flex flex-col gap-2">${vistas.map(tarjetaCita).join('')}</div>` : '<p class="text-sm text-slate-500">No hay citas por pedir. Para avisar al cliente de un cambio de filtros, una revisión, etc., crea una con «+ Cita».</p>'}
            ${citas.length > MAX ? `<button type="button" id="agenda-ver-citas" class="self-center text-sm text-blue-700 dark:text-blue-300 font-medium">${verTodasCitas ? 'Ver menos' : 'Ver todas (' + citas.length + ')'}</button>` : ''}
        </div>`;
    }

    // ---------- Semana y día ----------
    function porDia() {
        const m = new Map();
        D().tareas().forEach((t) => { const d = diaEnAgenda(t); if (!d) return; if (!m.has(d)) m.set(d, []); m.get(d).push(t); });
        return m;
    }
    function navHtml() {
        const h = hoy();
        let titulo, sub, enHoy;
        if (modo === 'semana') {
            const lun = lunesDe(refDia), sab = sumar(lun, 5);
            titulo = `Semana ${semanaIso(lun)}`;
            sub = `${deIso(lun).getDate()} ${deIso(lun).toLocaleDateString('es-ES', { month: 'short' })} – ${deIso(sab).getDate()} ${deIso(sab).toLocaleDateString('es-ES', { month: 'short' })}`;
            enHoy = lun === lunesDe(h);
        } else {
            titulo = refDia === h ? 'Hoy' : refDia === sumar(h, 1) ? 'Mañana' : refDia === sumar(h, -1) ? 'Ayer' : nombreDia(refDia, { weekday: 'long' });
            sub = nombreDia(refDia, { day: 'numeric', month: 'long', year: 'numeric' });
            enHoy = refDia === h;
        }
        const pill = (m, icono, txt) => `<button type="button" data-agenda-modo="${m}" aria-pressed="${modo === m}" class="flex-1 py-1.5 rounded-full text-sm font-medium flex items-center justify-center gap-1 ${modo === m ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'}"><span class="material-symbols-outlined text-[18px]">${icono}</span>${txt}</button>`;
        return `<div class="flex flex-col gap-2 sticky top-0 z-10 bg-slate-50 dark:bg-black pt-1 pb-2">
            <div class="flex gap-1 bg-slate-100 dark:bg-zinc-800 rounded-full p-1" role="group" aria-label="Ver por">${pill('semana', 'view_week', 'Semana')}${pill('dia', 'view_day', 'Día')}</div>
            <div class="flex items-center gap-1 bg-white dark:bg-zinc-900 p-1.5 rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-sm">
                <button type="button" id="agenda-anterior" aria-label="${modo === 'semana' ? 'Semana anterior' : 'Día anterior'}" class="shrink-0 p-2.5 rounded-full bg-slate-100 dark:bg-zinc-800 flex items-center active:scale-95"><span class="material-symbols-outlined">chevron_left</span></button>
                <div class="flex-1 min-w-0 flex flex-col items-center">
                    <span class="flex items-center gap-2"><span class="text-xs font-semibold text-blue-600 dark:text-blue-400" id="agenda-titulo">${esc(titulo)}</span>${enHoy ? '' : '<button type="button" id="agenda-hoy" class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300">Volver a hoy</button>'}</span>
                    <span class="text-sm font-medium" id="agenda-sub">${esc(sub)}</span>
                </div>
                <button type="button" id="agenda-siguiente" aria-label="${modo === 'semana' ? 'Semana siguiente' : 'Día siguiente'}" class="shrink-0 p-2.5 rounded-full bg-slate-100 dark:bg-zinc-800 flex items-center active:scale-95"><span class="material-symbols-outlined">chevron_right</span></button>
            </div>
        </div>`;
    }
    function cabeceraDia(d, n, enSemana) {
        const esHoy = d === hoy();
        return `<div class="flex items-center gap-2">
            <button type="button" ${enSemana ? `data-agenda-ir-dia="${d}"` : 'disabled'} class="flex-1 min-w-0 text-left flex items-center gap-2 ${enSemana ? 'hover:underline' : ''}">
                <span class="text-sm font-semibold ${esHoy ? 'text-blue-600 dark:text-blue-400' : ''}">${esc(nombreDia(d))}</span>
                ${esHoy ? '<span class="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-blue-600 text-white">HOY</span>' : ''}
                <span class="text-xs text-slate-500">${n ? (n === 1 ? '1 tarea' : n + ' tareas') : ''}</span>
            </button>
            <button type="button" data-agenda-nueva-dia="${d}" aria-label="Nuevo trabajo el ${esc(nombreDia(d))}" class="shrink-0 p-1.5 rounded-full text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950 flex"><span class="material-symbols-outlined text-[18px]">add</span></button>
        </div>`;
    }
    function semanaHtml() {
        const m = porDia();
        const lun = lunesDe(refDia);
        const dias = [0, 1, 2, 3, 4, 5].map((i) => sumar(lun, i));
        const dom = sumar(lun, 6);
        if ((m.get(dom) || []).length) dias.push(dom);   // no se trabaja en domingo: solo sale si hay algo
        return '<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">' + dias.map((d) => {
            const lista = ordenarDia(m.get(d) || []);
            return `<div class="bg-white/70 dark:bg-zinc-900/60 border ${d === hoy() ? 'border-blue-400 dark:border-blue-700' : 'border-slate-200 dark:border-zinc-800'} rounded-2xl p-3 flex flex-col gap-2" data-agenda-dia="${d}">
                ${cabeceraDia(d, lista.length, true)}
                ${lista.length ? lista.map((t) => tarjetaTarea(t, false)).join('') : '<p class="text-xs text-slate-400">Libre</p>'}
            </div>`;
        }).join('') + '</div>';
    }
    function diaHtml() {
        const lista = ordenarDia(porDia().get(refDia) || []);
        return `<div class="flex flex-col gap-2" data-agenda-dia="${refDia}">
            ${cabeceraDia(refDia, lista.length, false)}
            ${lista.length ? lista.map((t) => tarjetaTarea(t, true)).join('') : '<p class="text-sm text-slate-500 bg-slate-100 dark:bg-zinc-800 p-4 rounded-2xl text-center">Nada para este día.</p>'}
        </div>`;
    }

    // ---------- Pintar ----------
    function pintar() {
        const v = $('view-agenda');
        if (!v) return;
        if (!esAdmin()) { v.innerHTML = '<p class="text-slate-500 text-center mt-8">La agenda solo la ven Admin y SuperAdmin.</p>'; return; }
        if (!D()) return;
        if (!refDia) refDia = hoy();
        if (modo === 'dia' && esDomingo(refDia) && !(porDia().get(refDia) || []).length) refDia = sumar(refDia, 1);
        const cargando = !D().cargadas();
        v.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <h2 class="text-lg font-semibold flex items-center gap-2"><span class="material-symbols-outlined text-blue-600">calendar_month</span>Agenda</h2>
                <button type="button" id="agenda-nuevo-trabajo" class="text-sm bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-full font-medium flex items-center gap-1 shadow"><span class="material-symbols-outlined text-[18px]">add</span>Trabajo</button>
            </div>
            ${cargando ? '<p class="text-sm text-slate-500">Cargando tareas…</p>' : ''}
            ${citasHtml()}
            ${navHtml()}
            ${leyendaHtml()}
            ${modo === 'semana' ? semanaHtml() : diaHtml()}
            <p class="text-xs text-slate-500">Lo que no se termina pasa a hoy como pendiente y sin operario, igual que en el Diario. Toca una tarea para verla, editarla o asignar operario.</p>`;
    }

    function irA(d) { refDia = d; pintar(); }
    function mover(n) {
        if (modo === 'semana') return irA(sumar(refDia, 7 * n));
        let d = sumar(refDia, n);
        if (esDomingo(d) && !(porDia().get(d) || []).length) d = sumar(d, n);   // el domingo se salta si está libre
        irA(d);
    }
    function setModo(m) {
        modo = m === 'dia' ? 'dia' : 'semana';
        try { localStorage.setItem(CLAVE_MODO, modo); } catch (e) { /* nada */ }
        pintar();
    }

    // Un solo oyente para toda la pantalla (se repinta a menudo).
    function alTocar(e) {
        const el = (sel) => e.target.closest(sel);
        let b;
        if (el('a[href]') || el('[data-botones-cita] button')) return;   // llamar, WhatsApp, email y «Cita cerrada» van solos
        if ((b = el('[data-agenda-modo]'))) return setModo(b.dataset.agendaModo);
        if (el('#agenda-anterior')) return mover(-1);
        if (el('#agenda-siguiente')) return mover(1);
        if (el('#agenda-hoy')) return irA(hoy());
        if ((b = el('[data-agenda-ir-dia]'))) { refDia = b.dataset.agendaIrDia; return setModo('dia'); }
        if ((b = el('[data-agenda-nueva-dia]'))) return D().nueva({ tipo: 'trabajo', fecha: b.dataset.agendaNuevaDia }, volver);
        if (el('#agenda-nuevo-trabajo')) return D().nueva({ tipo: 'trabajo', fecha: modo === 'dia' ? refDia : (lunesDe(refDia) === lunesDe(hoy()) ? hoy() : lunesDe(refDia)) }, volver);
        if (el('#agenda-nueva-cita')) return D().nueva({ tipo: 'cita' }, volver);
        if (el('#agenda-ver-citas')) { verTodasCitas = !verTodasCitas; return pintar(); }
        if ((b = el('[data-agenda-tarea]'))) return D().ver(b.dataset.agendaTarea, volver);
    }

    const visible = () => { const v = $('view-agenda'); return !!v && !v.classList.contains('hidden'); };
    function volver() { const i = $('menu-item-agenda'); if (i) i.click(); }

    function abrir() {
        const v = $('view-agenda');
        if (!v) return;
        if (!v.dataset.listo) { v.dataset.listo = '1'; v.addEventListener('click', alTocar); }
        if (!refDia) refDia = hoy();
        pintar();
        // Trae lo último (y pasa a pendiente lo que se quedó sin hacer); al llegar se repinta solo.
        if (D()) D().recargar();
    }

    window.addEventListener('bomiTareasCambiadas', () => { if (visible()) pintar(); });
    window.addEventListener('clientesActualizados', () => { if (visible()) setTimeout(pintar, 600); });

    window.BomiAgenda = { abrir, visible, volver, _estado: estadoAgenda, _dia: diaEnAgenda };
})();
