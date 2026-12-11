-- Grupo 4 (HU-07, HU-21, HU-22): trazabilidad del horario y regla para iniciar servicios.

-- 1. Guardar el horario acordado y registrar el cambio en el historial
--    dentro de una sola transacción (o se guardan las dos cosas o ninguna).
create or replace function public.agree_service_schedule(
  p_service_id uuid,
  p_actor_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns public.services
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_service public.services;
  v_previous_start timestamptz;
  v_previous_end timestamptz;
begin
  -- Bloquea la fila para que dos personas no cambien el horario a la vez.
  select * into v_service
  from public.services
  where id = p_service_id
    and (client_id = p_actor_id or worker_id = p_actor_id)
  for update;

  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;
  if v_service.status <> 'scheduled' then
    raise exception 'service_not_scheduled' using errcode = '22023';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'invalid_schedule_range' using errcode = '23514';
  end if;

  v_previous_start := v_service.scheduled_start;
  v_previous_end := v_service.scheduled_end;

  -- Si el horario se cruza con otro servicio del trabajador, la restricción
  -- services_worker_schedule_no_overlap lanza el error 23P01.
  update public.services
  set scheduled_start = p_starts_at,
      scheduled_end = p_ends_at
  where id = p_service_id
  returning * into v_service;

  insert into public.service_events (service_id, actor_id, event_type, details)
  values (
    p_service_id,
    p_actor_id,
    case when v_previous_start is null then 'schedule_agreed' else 'schedule_updated' end,
    jsonb_build_object(
      'startsAt', p_starts_at,
      'endsAt', p_ends_at,
      'previousStartsAt', v_previous_start,
      'previousEndsAt', v_previous_end
    )
  );

  return v_service;
end;
$$;

revoke all on function public.agree_service_schedule(uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.agree_service_schedule(uuid, uuid, timestamptz, timestamptz)
  to service_role;

-- 2. Regla de negocio: un servicio solo puede iniciarse cuando ya tiene
--    un horario acordado (HU-07). Así ningún servicio "en curso" queda sin
--    horario y la verificación de superposición sigue siendo válida.
create or replace function public.transition_service_status(
  p_service_id uuid,
  p_actor_id uuid,
  p_new_status public.service_status
)
returns public.services
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service public.services;
begin
  select * into v_service
  from public.services
  where id = p_service_id
  for update;

  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;
  if v_service.worker_id <> p_actor_id then
    raise exception 'service_forbidden' using errcode = '42501';
  end if;
  if not ((v_service.status = 'scheduled' and p_new_status = 'in_progress')
       or (v_service.status = 'in_progress' and p_new_status = 'completed')) then
    raise exception 'invalid_service_transition' using errcode = '22023';
  end if;
  if p_new_status = 'in_progress' and v_service.scheduled_start is null then
    raise exception 'schedule_required' using errcode = 'P0001';
  end if;

  update public.services
  set status = p_new_status,
      started_at = case when p_new_status = 'in_progress' then now() else started_at end,
      completed_at = case when p_new_status = 'completed' then now() else completed_at end
  where id = p_service_id
  returning * into v_service;

  insert into public.service_events(service_id, actor_id, event_type, details)
  values (p_service_id, p_actor_id, p_new_status::text,
          jsonb_build_object('previous_status', case when p_new_status = 'in_progress' then 'scheduled' else 'in_progress' end));
  return v_service;
end;
$$;

revoke all on function public.transition_service_status(uuid, uuid, public.service_status)
  from public, anon, authenticated;
grant execute on function public.transition_service_status(uuid, uuid, public.service_status)
  to service_role;
