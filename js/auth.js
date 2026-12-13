// js/auth.js
document.addEventListener('DOMContentLoaded', () => {
    const viewAuth = document.getElementById('view-auth');
    const mainContent = document.getElementById('main-content');
    const appHeader = document.getElementById('app-header');
    const bottomNav = document.getElementById('bottom-nav');
    
    const formAuth = document.getElementById('form-auth');
    const authTitle = document.getElementById('auth-title');
    const authSubtitle = document.getElementById('auth-subtitle');
    const btnAuthSubmit = document.getElementById('btn-auth-submit');
    const btnToggleAuth = document.getElementById('btn-toggle-auth');
    const btnBackLogin = document.getElementById('btn-back-login');
    const registerFields = document.getElementById('register-fields');
    const authError = document.getElementById('auth-error');
    const authSuccess = document.getElementById('auth-success');
    
    const authEmail = document.getElementById('auth-email');
    const authPassword = document.getElementById('auth-password');
    const authNombre = document.getElementById('auth-nombre');
    const authApellido = document.getElementById('auth-apellido');
    
    const userRoleBadge = document.getElementById('user-role-badge');
    const btnLogout = document.getElementById('btn-logout');

    let isRegistering = false;

    if (btnToggleAuth) {
        btnToggleAuth.addEventListener('click', () => {
            toggleAuthMode(true);
        });
    }

    if (btnBackLogin) {
        btnBackLogin.addEventListener('click', () => {
            toggleAuthMode(false);
        });
    }

    // Botón "Ver tutorial mientras esperas" (cuentas pendientes de aprobación)
    function mostrarBotonTutorial(ver) {
        let b = document.getElementById('btn-tutorial-pendiente');
        if (!b && ver && formAuth) {
            b = document.createElement('button');
            b.type = 'button';
            b.id = 'btn-tutorial-pendiente';
            b.className = 'w-full py-3 rounded-full font-medium text-sm border border-blue-600 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950 flex items-center justify-center gap-2';
            b.innerHTML = '<span class="material-symbols-outlined text-[18px]">visibility</span> Ver tutorial mientras esperas';
            b.addEventListener('click', () => { if (window.BomiTutorial) window.BomiTutorial.abrir('pendiente'); });
            formAuth.appendChild(b);
        }
        if (b) b.classList.toggle('hidden', !ver);
    }

    function toggleAuthMode(registering) {
        isRegistering = registering;
        if (authError) authError.classList.add('hidden');
        if (authSuccess) authSuccess.classList.add('hidden');
        if (formAuth) formAuth.reset();

        if (isRegistering) {
            if (authTitle) authTitle.textContent = "Registro de Operario";
            if (authSubtitle) authSubtitle.textContent = "Crea tu cuenta para solicitar acceso";
            if (btnAuthSubmit) btnAuthSubmit.textContent = "Registrarse";
            if (btnToggleAuth) btnToggleAuth.classList.add('hidden'); 
            const btnOlvide = document.getElementById('btn-olvide'); if (btnOlvide) btnOlvide.classList.add('hidden');
            if (registerFields) { registerFields.classList.remove('hidden'); registerFields.classList.add('flex'); }
            if (btnBackLogin) { btnBackLogin.classList.remove('hidden'); btnBackLogin.classList.add('flex'); }
            if (authNombre) authNombre.required = true;
            if (authApellido) authApellido.required = true;
        } else {
            if (authTitle) authTitle.textContent = "Iniciar Sesión";
            if (authSubtitle) authSubtitle.textContent = "Acceso para operarios";
            if (btnAuthSubmit) btnAuthSubmit.textContent = "Ingresar";
            if (btnToggleAuth) btnToggleAuth.classList.remove('hidden');
            const btnOlvide = document.getElementById('btn-olvide'); if (btnOlvide) btnOlvide.classList.remove('hidden');
            if (registerFields) { registerFields.classList.add('hidden'); registerFields.classList.remove('flex'); }
            if (btnBackLogin) { btnBackLogin.classList.add('hidden'); btnBackLogin.classList.remove('flex'); }
            if (authNombre) authNombre.required = false;
            if (authApellido) authApellido.required = false;
        }
    }

    if (formAuth) {
        formAuth.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (authError) authError.classList.add('hidden');
            if (authSuccess) authSuccess.classList.add('hidden');
            if (btnAuthSubmit) btnAuthSubmit.disabled = true;

            const email = authEmail.value.trim();
            const password = authPassword.value;

            if (isRegistering) {
                const nombre = authNombre.value.trim();
                const apellido = authApellido.value.trim();
                const username = email.split('@')[0].toLowerCase();

                if (btnAuthSubmit) btnAuthSubmit.textContent = "Registrando...";
                const { data, error } = await supabaseClient.auth.signUp({ email, password });
                
                if (error) {
                    if (authError) { authError.textContent = error.message; authError.classList.remove('hidden'); }
                    if (btnAuthSubmit) { btnAuthSubmit.disabled = false; btnAuthSubmit.textContent = "Registrarse"; }
                    return;
                }

                if (data && data.user) {
                    await supabaseClient.from('perfiles').insert([{
                        id: data.user.id,
                        email: email,
                        nombre: nombre,
                        apellido: apellido,
                        username: username,
                        rol: 'Operario',
                        activo: false
                    }]);

                    if (authSuccess) {
                        authSuccess.textContent = "¡Registro exitoso! Cuenta pendiente de aprobación.";
                        authSuccess.classList.remove('hidden');
                    }
                    if (formAuth) formAuth.reset();
                    if (btnAuthSubmit) { btnAuthSubmit.disabled = false; btnAuthSubmit.textContent = "Registrarse"; }
                    // Mientras espera la aprobación puede practicar con el tutorial (datos de ejemplo).
                    mostrarBotonTutorial(true);
                    if (window.BomiTutorial && window.BomiTutorial.debeMostrarse()) window.BomiTutorial.abrir('pendiente');
                }
            } else {
                if (btnAuthSubmit) btnAuthSubmit.textContent = "Ingresando...";
                const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
                
                if (error) {
                    if (authError) { authError.textContent = error.message; authError.classList.remove('hidden'); }
                    if (btnAuthSubmit) { btnAuthSubmit.disabled = false; btnAuthSubmit.textContent = "Ingresar"; }
                    return;
                }

                if (data && data.user) {
                    await checkUserProfileAndLogin(data.user.id);
                }
            }
        });
    }

    // Mi perfil completo (con mi rol). El rol de los demás no se puede leer: la columna `rol` de `perfiles`
    // solo llega por la función mi_perfil() (el mío) y roles_perfiles() (todos, solo Admin/SuperAdmin).
    // Si la función aún no existe en la base de datos (migración sin ejecutar), se lee como antes.
    async function leerMiPerfil(userId) {
        const r = await supabaseClient.rpc('mi_perfil').maybeSingle();
        if (!r.error && r.data && r.data.id === userId) return r;
        if (r.error && window.BomiOffline && window.BomiOffline.esRed(r.error)) return r;
        if (!r.error && !r.data) return { data: null, error: { message: 'Sin perfil' } };
        return supabaseClient.from('perfiles').select('*').eq('id', userId).single();
    }
    window.leerMiPerfil = leerMiPerfil;

    async function checkUserProfileAndLogin(userId) {
        let { data: profile, error } = await leerMiPerfil(userId);

        // Sin conexión al abrir la app: se usa el último perfil conocido en vez de expulsar al usuario.
        if (error && window.BomiOffline && window.BomiOffline.esRed(error)) {
            try {
                const guardado = JSON.parse(localStorage.getItem('bomi_perfil') || 'null');
                if (guardado && guardado.id === userId && guardado.activo && guardado.en_papelera !== true) { profile = guardado; error = null; }
            } catch (e) { /* sin copia local */ }
        } else if (!error && profile) {
            try { localStorage.setItem('bomi_perfil', JSON.stringify(profile)); } catch (e) { /* sin espacio */ }
        }

        if (error || !profile) {
            if (authError) { authError.textContent = "No se encontró el perfil de usuario."; authError.classList.remove('hidden'); }
            await supabaseClient.auth.signOut();
            if (btnAuthSubmit) { btnAuthSubmit.disabled = false; btnAuthSubmit.textContent = "Ingresar"; }
            return;
        }

        if (profile.en_papelera === true) {
            if (authError) { authError.textContent = "Tu cuenta está desactivada. Contacta con un administrador."; authError.classList.remove('hidden'); }
            await supabaseClient.auth.signOut();
            if (btnAuthSubmit) { btnAuthSubmit.disabled = false; btnAuthSubmit.textContent = "Ingresar"; }
            return;
        }

        if (!profile.activo) {
            if (authError) { authError.textContent = "Tu cuenta está pendiente de aprobación."; authError.classList.remove('hidden'); }
            mostrarBotonTutorial(true);
            await supabaseClient.auth.signOut();
            if (btnAuthSubmit) { btnAuthSubmit.disabled = false; btnAuthSubmit.textContent = "Ingresar"; }
            return;
        }

        window.currentUserProfile = profile;
        if (window.BomiCuenta) window.BomiCuenta.letraDesdePerfil(profile);
        showAppInterface();
    }

    // Si un administrador cambia el rol de alguien mientras tiene la app abierta, el perfil en memoria se queda viejo.
    // Esto lo vuelve a leer (al volver a la app y antes de acciones de administrador) y actualiza la etiqueta de rol.
    let perfilLeidoEn = 0;
    window.refrescarPerfil = async function (forzar) {
        const yo = window.currentUserProfile;
        if (!yo || !yo.id) return yo;
        if (!forzar && Date.now() - perfilLeidoEn < 15000) return yo;
        try {
            const { data } = await leerMiPerfil(yo.id);
            perfilLeidoEn = Date.now();
            if (data && data.activo !== false) {
                window.currentUserProfile = data;
                if (userRoleBadge) userRoleBadge.textContent = data.rol;
                if (data.rol !== yo.rol) window.dispatchEvent(new CustomEvent('rolActualizado'));
            }
        } catch (e) { /* sin conexión: se sigue con lo que hay */ }
        return window.currentUserProfile;
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) window.refrescarPerfil(); });

    function showAppInterface() {
        if (viewAuth) viewAuth.classList.add('hidden');
        if (appHeader) { appHeader.classList.remove('hidden'); appHeader.classList.add('flex'); }
        if (mainContent) mainContent.classList.remove('hidden');
        if (bottomNav) { bottomNav.classList.remove('hidden'); bottomNav.classList.add('flex'); }

        if (userRoleBadge && window.currentUserProfile) {
            userRoleBadge.textContent = window.currentUserProfile.rol;
        }

        window.dispatchEvent(new CustomEvent('userLoggedIn'));
        if (window.ocultarSplash) window.ocultarSplash();
    }

    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            await supabaseClient.auth.signOut();
            window.currentUserProfile = null;
            try { localStorage.removeItem('bomi_perfil'); } catch (e) { /* sin más */ }
            location.reload();
        });
    }

    async function checkExistingSession() {
        // Llegó desde el enlace de "olvidé mi contraseña": primero debe crear la nueva, no entrar directamente.
        if (window.__recuperacion && (window.__recuperacion.modo || window.__recuperacion.error)) return;
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session && session.user) {
            await checkUserProfileAndLogin(session.user.id);
        }
    }

    // Pase lo que pase (sesión, sin sesión, error), al terminar se quita la pantalla de carga.
    checkExistingSession().catch(() => {}).finally(() => { if (window.ocultarSplash) window.ocultarSplash(); });
});
