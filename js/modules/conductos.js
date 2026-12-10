// js/modules/conductos.js — «Taller de conductos» (menú de tu nombre, para todos los roles).
// Es la web de Alex para fabricar conductos CLIMAVER, adaptada a los colores de BOMI (conductos.html, generada con
// tools/adaptar-conductos.py). Va dentro de un marco para que su código y sus estilos no choquen con los de la app.
// El marco ocupa justo el hueco entre la cabecera y la barra de abajo: así el selector de figura queda fijo arriba
// mientras se baja por los pasos.
(function () {
    const $ = (id) => document.getElementById(id);
    let cargado = false;

    function ajustarAlto() {
        const vista = $('view-conductos'), marco = $('conductos-frame');
        if (!vista || !marco || vista.classList.contains('hidden')) return;
        const nav = $('bottom-nav');
        const abajo = nav && nav.getClientRects().length ? nav.getBoundingClientRect().top : window.innerHeight;
        const alto = Math.max(320, Math.floor(abajo - marco.getBoundingClientRect().top - 8));
        marco.style.height = alto + 'px';
    }

    // Mientras se ve esta pantalla, el contenido principal no deja el hueco de abajo (lo necesitan las listas, no el marco)
    function hueco(quitar) {
        const main = $('main-content');
        if (main) main.style.paddingBottom = quitar ? '0' : '';
    }

    // Mismo modo claro u oscuro que la app (por si se cambió en Mi Perfil después de abrirlo)
    function copiarTema() {
        try {
            const doc = $('conductos-frame').contentDocument;
            if (doc) doc.documentElement.classList.toggle('dark', document.documentElement.classList.contains('dark'));
        } catch (e) { /* el marco aún no ha cargado */ }
    }

    function abrir() {
        const marco = $('conductos-frame');
        if (!marco) return;
        hueco(true);
        const main = $('main-content');
        if (main) main.scrollTop = 0;
        if (!cargado) {
            cargado = true;
            marco.addEventListener('load', copiarTema);
            marco.src = 'conductos.html';
        } else copiarTema();
        requestAnimationFrame(ajustarAlto);
    }

    window.addEventListener('resize', ajustarAlto);
    document.addEventListener('DOMContentLoaded', () => {
        const vista = $('view-conductos');
        if (!vista) return;
        // Al salir a otra pantalla, vuelve el hueco de abajo
        new MutationObserver(() => { if (vista.classList.contains('hidden')) hueco(false); else ajustarAlto(); })
            .observe(vista, { attributes: true, attributeFilter: ['class'] });
    });

    window.BomiConductos = { abrir };
})();
