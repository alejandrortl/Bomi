-- Agenda (solo Admin y SuperAdmin): no hay tabla de citas aparte, los elementos de la agenda son las tareas del Diario.
-- * tipo: 'trabajo' (lo de siempre, también presupuestos) o 'cita' (hay que llamar al cliente para concertar la cita,
--   p. ej. cambio de filtros de aire u ósmosis). Al cerrar la cita pasa a 'trabajo' y ya se le asigna operario.
-- * hora: opcional para todo; lo importante es el día.
-- * cita_telefono / cita_email: a quién llamar, escribir por WhatsApp o mandar un email para pedir la cita.
-- * completada_el: día en que se marcó hecha (hora de España). La agenda pone la tarea en ese día si se terminó
--   después de su fecha (p. ej. una tarea que pasó al día siguiente y se acabó entonces).
-- Una cita por pedir puede no tener fecha (o llevar «llamar a partir del» en fecha), así que fecha deja de ser obligatoria.
alter table public.tareas add column if not exists tipo text not null default 'trabajo';
alter table public.tareas drop constraint if exists tareas_tipo_check;
alter table public.tareas add constraint tareas_tipo_check check (tipo in ('trabajo', 'cita'));
alter table public.tareas add column if not exists hora time;
alter table public.tareas add column if not exists cita_telefono text;
alter table public.tareas add column if not exists cita_email text;
alter table public.tareas add column if not exists completada_el date;
alter table public.tareas alter column fecha drop not null;

-- Se apunta el día en que se marca hecha y se borra si vuelve a pendiente.
create or replace function public.tarea_completada_el() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(new.completada, false) then
    if tg_op = 'INSERT' or not coalesce(old.completada, false) then
      new.completada_el := (now() at time zone 'Europe/Madrid')::date;
    else
      new.completada_el := old.completada_el;   -- ya estaba hecha: no cambia (las antiguas se quedan sin día)
    end if;
  else
    new.completada_el := null;
  end if;
  return new;
end $$;
drop trigger if exists trg_tarea_completada_el on public.tareas;
create trigger trg_tarea_completada_el before insert or update on public.tareas for each row execute function public.tarea_completada_el();

-- Igual que antes, pero sin contar completada_el (lo pone el sistema al marcar hecha): el operario asignado
-- sigue pudiendo marcar la tarea y los trabajos de la lista.
create or replace function public.proteger_tarea() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if current_setting('bomi.cascada', true) = '1' then return new; end if;
  if public.es_admin() or old.user_id = auth.uid() then return new; end if;
  if (to_jsonb(new) - 'completada' - 'subtareas' - 'completada_el') is distinct from (to_jsonb(old) - 'completada' - 'subtareas' - 'completada_el')
     or public.subtareas_sin_marcas(new.subtareas) is distinct from public.subtareas_sin_marcas(old.subtareas) then
    raise exception 'Solo un administrador o quien creó la tarea puede modificarla' using errcode = '42501';
  end if;
  return new;
end $$;
