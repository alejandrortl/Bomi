-- Vigilar el almacenamiento de Cloudflare R2 (fotos y pizarras) y de Google Drive (copias).
-- Solo los SuperAdmin lo ven en la app (Menú de tu nombre > Almacenamiento) y solo ellos reciben el aviso push
-- cuando faltan 2 GB para el límite gratis de R2 o 1 GB para llenar Drive.
-- La medida la hace la Edge Function `fotos-obra` (acción «almacenamiento» o «vigilar»), que es quien tiene las claves.

-- 1) Última medida de cada almacén. Sin políticas: desde la app no se lee directamente (solo la función, con su clave de servicio).
create table if not exists public.almacenamiento_estado (
  id text primary key check (id in ('r2', 'drive')),
  usado_bytes bigint,
  limite_bytes bigint,
  aviso_bytes bigint,
  archivos integer,
  error text,
  comprobado_at timestamptz,
  avisado_at timestamptz
);
alter table public.almacenamiento_estado enable row level security;
revoke all on public.almacenamiento_estado from anon, authenticated;

-- 2) Clave interna para que la comprobación diaria pueda llamar a la función sin usuario. Nadie de la app la puede leer.
create table if not exists public.ajustes_internos (
  clave text primary key,
  valor text not null
);
alter table public.ajustes_internos enable row level security;
revoke all on public.ajustes_internos from anon, authenticated;
insert into public.ajustes_internos (clave, valor)
values ('cron_almacenamiento', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (clave) do nothing;

-- 3) Comprobación automática todos los días a las 07:00 UTC (8:00 en invierno y 9:00 en verano, hora de Madrid).
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.vigilar_almacenamiento()
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  perform net.http_post(
    url := 'https://dejoetyaiwqloqeinfze.supabase.co/functions/v1/fotos-obra',
    headers := '{"Content-Type":"application/json","x-accion":"vigilar"}'::jsonb,
    body := jsonb_build_object('clave', (select valor from public.ajustes_internos where clave = 'cron_almacenamiento')),
    timeout_milliseconds := 60000
  );
end $$;
revoke all on function public.vigilar_almacenamiento() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('vigilar-almacenamiento') where exists (select 1 from cron.job where jobname = 'vigilar-almacenamiento');
  perform cron.schedule('vigilar-almacenamiento', '0 7 * * *', 'select public.vigilar_almacenamiento()');
end $$;
