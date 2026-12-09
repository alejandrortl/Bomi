-- N.º de pedido de cada obra (máx. 10 caracteres, opcional).
-- Reglas (Alex, 09/12/2026):
--   * Solo lo ven y lo escriben Admin y SuperAdmin. Los Operarios no pueden ni leerlo ni escribirlo.
--   * Al bloquear un parte se pide el número si la obra aún no tiene; se guarda en la obra y se copia al parte
--     antes de bloquearlo, para que quede registrado (también en el PDF que se guarda en la nube).
-- Va en tablas aparte (no como columna de obras / partes_trabajo) porque obras y partes los leen todos los usuarios
-- aprobados; así la protección es por RLS de la tabla entera y no se puede escapar con un select(*).

-- 1) Número de la obra
create table if not exists public.obras_pedido (
  obra_id uuid primary key references public.obras(id) on delete cascade,
  numero_pedido text not null check (char_length(btrim(numero_pedido)) between 1 and 10),
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.obras_pedido enable row level security;

drop policy if exists "obras_pedido admin ver" on public.obras_pedido;
drop policy if exists "obras_pedido admin crear" on public.obras_pedido;
drop policy if exists "obras_pedido admin editar" on public.obras_pedido;
drop policy if exists "obras_pedido admin borrar" on public.obras_pedido;
create policy "obras_pedido admin ver" on public.obras_pedido for select to authenticated
  using ((select public.es_activo()) and (select public.es_admin()));
create policy "obras_pedido admin crear" on public.obras_pedido for insert to authenticated
  with check ((select public.es_activo()) and (select public.es_admin()));
create policy "obras_pedido admin editar" on public.obras_pedido for update to authenticated
  using ((select public.es_activo()) and (select public.es_admin()))
  with check ((select public.es_activo()) and (select public.es_admin()));
create policy "obras_pedido admin borrar" on public.obras_pedido for delete to authenticated
  using ((select public.es_activo()) and (select public.es_admin()));
revoke all on public.obras_pedido from anon;
grant select, insert, update, delete on public.obras_pedido to authenticated;

-- 2) Número copiado al parte en el momento de bloquearlo (definitivo, como el bloqueo)
create table if not exists public.partes_pedido (
  parte_id uuid primary key references public.partes_trabajo(id) on delete cascade,
  numero_pedido text not null check (char_length(btrim(numero_pedido)) between 1 and 10),
  guardado_por text,
  guardado_at timestamptz not null default now()
);
alter table public.partes_pedido enable row level security;

drop policy if exists "partes_pedido admin ver" on public.partes_pedido;
create policy "partes_pedido admin ver" on public.partes_pedido for select to authenticated
  using ((select public.es_activo()) and (select public.es_admin()));
-- Nadie lo escribe directamente desde la app: solo la función bloquear_parte() de abajo.
revoke all on public.partes_pedido from anon;
revoke insert, update, delete on public.partes_pedido from authenticated;
grant select on public.partes_pedido to authenticated;

-- 3) Bloquear un parte con su número de pedido, todo de una vez (si algo falla, no se bloquea).
--    p_obra: la obra del parte si la app la ha encontrado (los partes guardan cliente y obra como texto).
--    Si la obra no tenía número, se le pone el que se ha escrito.
create or replace function public.bloquear_parte(p_parte uuid, p_numero text, p_obra uuid default null, p_por text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_num text := btrim(coalesce(p_numero, ''));
  v_obra text;
begin
  if not (public.es_activo() and public.es_admin()) then
    raise exception 'Solo un administrador puede bloquear un parte' using errcode = '42501';
  end if;
  if not exists (select 1 from public.partes_trabajo where id = p_parte) then
    raise exception 'El parte ya no existe' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.partes_trabajo where id = p_parte and coalesce(bloqueado, false)) then
    raise exception 'Un parte bloqueado ya no se puede modificar ni desbloquear' using errcode = '42501';
  end if;

  if p_obra is not null then
    select numero_pedido into v_obra from public.obras_pedido where obra_id = p_obra;
    if v_obra is not null and btrim(v_obra) <> '' then
      v_num := btrim(v_obra);                       -- la obra ya tenía número: manda el de la obra
    elsif v_num <> '' and char_length(v_num) <= 10 and exists (select 1 from public.obras where id = p_obra) then
      insert into public.obras_pedido (obra_id, numero_pedido, updated_by)
      values (p_obra, v_num, p_por)
      on conflict (obra_id) do nothing;
    end if;
  end if;

  if v_num = '' then
    raise exception 'Falta el número de pedido' using errcode = '22023';
  end if;
  if char_length(v_num) > 10 then
    raise exception 'El número de pedido tiene como máximo 10 caracteres' using errcode = '22001';
  end if;

  insert into public.partes_pedido (parte_id, numero_pedido, guardado_por)
  values (p_parte, v_num, p_por)
  on conflict (parte_id) do update set numero_pedido = excluded.numero_pedido, guardado_por = excluded.guardado_por, guardado_at = now();

  update public.partes_trabajo
     set bloqueado = true, bloqueado_por = p_por, bloqueado_at = now()
   where id = p_parte;

  return v_num;
end $$;

revoke all on function public.bloquear_parte(uuid, text, uuid, text) from public, anon;
grant execute on function public.bloquear_parte(uuid, text, uuid, text) to authenticated;

-- 4) Los partes ya bloqueados antes de esto se quedan sin número (no se inventa ninguno).

notify pgrst, 'reload schema';
