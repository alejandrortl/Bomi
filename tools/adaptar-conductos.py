#!/usr/bin/env python3
"""Genera conductos.html (pantalla «Taller de conductos» de BOMI) a partir de la web de Alex.

Cuando Alex cambie su web de conductos (artefacto «Taller de conductos»), se baja su index.html y se vuelve a ejecutar:
    python3 tools/adaptar-conductos.py RUTA/index.html
El script NO toca los cálculos ni los dibujos: solo cambia la letra, los colores y los iconos para que se vea como BOMI,
y quita la fuente de Google (la app usa la letra del sistema). Si falla una sustitución, es que la web cambió por esa
parte: hay que revisar el texto que se busca aquí abajo.
Después hay que regenerar la fuente de iconos (tools/generar-iconos.py), porque esta pantalla usa algunos propios."""
import re, sys, os

CSS = r'''
@font-face{font-family:'Material Symbols Outlined';font-style:normal;font-weight:400;font-display:block;src:url(/icons/material-symbols.woff) format('woff')}
.material-symbols-outlined{font-family:'Material Symbols Outlined';font-weight:normal;font-style:normal;font-size:24px;line-height:1;letter-spacing:normal;text-transform:none;display:inline-block;white-space:nowrap;word-wrap:normal;direction:ltr;-webkit-font-smoothing:antialiased;font-feature-settings:'liga'}
i.material-symbols-outlined{font-style:normal}
/* Colores de BOMI (Tailwind slate / zinc / blue) */
:root{color-scheme:light;--bg:light-dark(#f8fafc,#000);--card:light-dark(#fff,#18181b);--line:light-dark(#e2e8f0,#27272a);--ink:light-dark(#0f172a,#f1f5f9);--mut:light-dark(#64748b,#94a3b8);--blue:light-dark(#2563eb,#60a5fa);--soft:light-dark(#f1f5f9,#27272a);--field:light-dark(#f8fafc,#27272a);--fieldb:light-dark(#cbd5e1,#3f3f46);--head:var(--card)}
:root.dark{color-scheme:dark}
body{font:16px/1.5 system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased;padding:2px 2px 24px}
h1,h2,h3{font-weight:600;line-height:1.2}
:focus-visible{outline:2px solid var(--blue)}
/* Selector de figura: tarjeta blanca como el selector de día del Diario */
.bar{position:sticky;top:0;z-index:20;background:var(--bg);color:var(--ink);padding:0 0 12px;margin-top:0}
.bar>.nav,.bar>.pick{box-shadow:0 1px 2px rgba(0,0,0,.05)}
.nav{min-width:44px;min-height:44px;border:0;border-radius:999px;background:var(--soft);color:var(--ink);display:grid;place-items:center}
.nav:hover{border:0;background:light-dark(#e2e8f0,#3f3f46)}
.pick{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:16px;min-height:56px;padding:6px 10px}
.pick:hover,.pick[aria-expanded=true]{border-color:var(--blue)}
.pick small{color:var(--blue);font-size:12px;font-weight:600}
.pick b{font-family:inherit;font-size:17px;font-weight:600;line-height:1.2}
.pick .car{display:flex;align-items:center;gap:2px;color:var(--blue);font-size:13px;font-weight:600}
@media(max-width:600px){.pick b{font-size:16px}.pick .car{font-size:13px}}
.pick svg.ic{width:42px;height:28px;color:var(--ink)}
.menu{top:calc(100% - 4px);border:1px solid var(--line);border-radius:24px;box-shadow:0 20px 25px -5px rgba(0,0,0,.15);background:var(--card);padding:16px;max-height:65dvh}
.msearch{border-radius:999px;background:var(--field);border:1px solid var(--line);padding:8px 16px;font-size:14px}
.mg h3{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);font-weight:600}
.mi{border-radius:12px;font-size:15px}
.mi:hover,.mi:focus-visible{background:var(--soft);border-color:transparent}
.mi[aria-current=true]{background:light-dark(#dbeafe,#172554);color:light-dark(#1e40af,#bfdbfe);font-weight:600}
/* Columnas */
.wrap{padding:0;gap:16px}
@media(min-width:861px){.wrap{grid-template-columns:minmax(0,300px) minmax(0,1fr)}}
.mtrk{border-radius:16px;border-color:var(--fieldb)}.mtrk input{accent-color:var(--blue)}
.altb{border:0;border-radius:999px;background:var(--blue);color:light-dark(#fff,#0f172a);font-weight:500}
.panel{background:var(--card);border:1px solid var(--line);border-radius:24px;padding:20px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.panel h2{font-size:18px;font-weight:600;margin-bottom:2px}
.panel .sub{font-size:14px}
.fld label{font-size:13px;font-weight:500}
.fld small{font-size:12px}
.fld input,.fld select{background:var(--field);border:1px solid var(--fieldb);border-radius:12px;font-size:15px}
.fld input:focus,.fld select:focus{outline:2px solid var(--blue);outline-offset:0;border-color:transparent}
.reset{display:inline-flex;align-items:center;gap:6px;color:var(--blue);font-weight:500;font-size:14px}
.reset .material-symbols-outlined{font-size:18px}
.res h3{font-size:15px;font-weight:600;color:var(--blue)}
.big{font-family:inherit;font-weight:700;font-size:32px;letter-spacing:-.02em}
.big small{font-size:15px;font-weight:500;letter-spacing:0}
.kv{font-size:14px;border-bottom:1px solid var(--line)}
.kv span{color:var(--mut)}
.alert{border-radius:12px;border-left-width:0;padding:10px 12px;background:light-dark(#fff7ed,#431407);color:light-dark(#9a3412,#fdba74)}
.okk{background:light-dark(#ecfdf5,#022c22);color:light-dark(#047857,#6ee7b7)}
/* Escenario */
.stage{gap:12px}
.fig{background:var(--card);border-radius:24px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.fig .tag{border-radius:999px;font-size:12px;background:var(--soft);padding:2px 10px}
.ctrl{gap:8px}
.btn{white-space:nowrap;border:0;border-radius:999px;background:var(--soft);font-weight:500;font-size:14px;padding:8px 14px;gap:4px;color:var(--ink)}
.btn:hover{border:0;background:light-dark(#e2e8f0,#3f3f46)}
.btn .material-symbols-outlined{font-size:20px}
.btn.pri{background:var(--blue);color:light-dark(#fff,#0f172a);box-shadow:0 4px 6px -1px rgba(37,99,235,.3);padding:8px 18px}
.btn.pri:hover{background:light-dark(#1d4ed8,#93c5fd)}
.scrub{accent-color:var(--blue)}
.ctrl select{border:0;border-radius:999px;background:var(--soft);padding:0 10px;font-size:14px}
.cnt{font-size:13px}
@media(max-width:600px){.btn .lbl{display:none}.ctrl{display:grid;grid-template-columns:auto 1fr auto auto;}.btn.pri{justify-content:center}.scrub{grid-column:1/-2}.cnt{grid-column:1/-1;text-align:center}}
.now{background:var(--card);border-radius:24px;padding:16px;gap:12px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.num{font-family:inherit;font-weight:700;font-size:26px;line-height:1;background:var(--blue);color:light-dark(#fff,#0f172a);border-radius:16px;padding:10px 0;min-width:52px}
@media(max-width:600px){.num{font-size:22px;min-width:44px;padding:9px 0}}
.now h3{font-size:16px;font-weight:600}
.now p{font-size:14px;color:light-dark(#334155,#cbd5e1)}
.tl{font-size:12px;font-weight:500;background:var(--soft);border-color:transparent;padding:3px 10px}
.steps{background:var(--card);border:1px solid var(--line);border-radius:24px;padding:8px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.steps button{border-radius:14px;font-size:14px}
.steps button:hover{background:var(--soft)}
.steps button i{font-family:inherit;font-size:13px;font-weight:600;border-color:var(--fieldb)}
.steps .done i{background:light-dark(#dbeafe,#172554);color:var(--blue);border-color:transparent}
.steps .cur{background:light-dark(#eff6ff,#172554);color:light-dark(#1e40af,#bfdbfe)}
.steps .cur i{background:var(--blue);color:light-dark(#fff,#0f172a);border-color:var(--blue)}
.src{font-size:12px;padding:0 4px}
'''

src = sys.argv[1]
raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
h = open(src, encoding='utf8').read()

def rep(old, new):
    global h
    assert old in h, 'No encuentro: ' + old[:90]
    h = h.replace(old, new, 1)

# 1. Letra del sistema, como el resto de BOMI
h = re.sub(r'<link rel="preconnect" href="https://fonts\.googleapis\.com">\s*', '', h)
h = re.sub(r'<link href="https://fonts\.googleapis\.com[^>]*>\s*', '', h)
h = h.replace('"Barlow Condensed",Barlow,sans-serif', 'system-ui,-apple-system,sans-serif')
h = h.replace('"Barlow Condensed"', 'system-ui')
h = h.replace('Barlow,system-ui,sans-serif', 'system-ui,-apple-system,sans-serif')
h = h.replace('font-family="Barlow"', 'font-family="system-ui"')

# 2. Modo claro/oscuro y tamaño de letra elegidos en Mi Perfil (se aplican antes de pintar)
rep('<title>', """<script>
(function(){try{var t=localStorage.getItem('theme')||'auto';if(t==='oscuro'||(t==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}})();
</script>
<title>""")

# 3. Selector de figura: flechas e iconos de BOMI
rep('aria-label="Figura anterior">‹</button>', 'aria-label="Figura anterior"><span class="material-symbols-outlined">chevron_left</span></button>')
rep('aria-label="Figura siguiente">›</button>', 'aria-label="Figura siguiente"><span class="material-symbols-outlined">chevron_right</span></button>')
rep('<span class="car"><span class="ct">Cambiar figura </span>▾</span>', '<span class="car"><span class="ct">Cambiar</span><span class="material-symbols-outlined">expand_more</span></span>')

# 4. Botones de la animación
rep('<svg viewBox="0 0 16 16"><path d="M10.5 2 4 8l6.5 6z"/></svg>Anterior', '<span class="material-symbols-outlined">skip_previous</span><span class="lbl">Anterior</span>')
rep('<svg viewBox="0 0 16 16" id="iplay"><path d="M4 2v12l10-6z"/></svg>', '<span class="material-symbols-outlined" id="iplay">play_arrow</span>')
rep('Siguiente<svg viewBox="0 0 16 16"><path d="M5.5 2 12 8l-6.5 6z"/></svg>', '<span class="lbl">Siguiente</span><span class="material-symbols-outlined">skip_next</span>')
rep('title="Repetir este paso">↻ Repetir</button>', 'title="Repetir este paso" aria-label="Repetir este paso"><span class="material-symbols-outlined">replay</span></button>')
rep('<span id="lplay">Reproducir todo</span>', '<span id="lplay">Reproducir</span>')
rep("""$('#lplay').textContent=S.play?'Pausa':'Reproducir todo';$('#iplay').innerHTML=S.play?'<path d="M3 2h4v12H3zM9 2h4v12H9z"/>':'<path d="M4 2v12l10-6z"/>'""",
    """$('#lplay').textContent=S.play?'Pausa':'Reproducir';$('#iplay').textContent=S.play?'pause':'play_arrow'""")
rep('<button class="reset" id="reset" type="button">Restaurar medidas de ejemplo</button>', '<button class="reset" id="reset" type="button"><span class="material-symbols-outlined">restart_alt</span> Medidas de ejemplo</button>')

# 5. Colores, bordes y botones de BOMI (van al final para mandar sobre los de la web)
rep('</body>', '<style>\n' + CSS + '\n</style>\n</body>')

open(os.path.join(raiz, 'conductos.html'), 'w', encoding='utf8').write(
    h.replace('<html lang="es">', '<html lang="es">\n<!-- conductos.html: GENERADO con tools/adaptar-conductos.py a partir de la web «Taller de conductos» de Alex. No editar a mano. -->', 1))
print('conductos.html generado')
