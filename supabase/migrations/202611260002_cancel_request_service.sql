-- Permite al cliente cancelar una solicitud abierta o un servicio no finalizado.
-- Solo el cliente dueño de la solicitud/servicio puede cancelar.
-- Estados no cancellables: completed, cancelled, expired (requests) / completed, cancelled (services).

create or replace function public.cancel_service(
  p_service_id uuid,
  p_client_id uuid
)
returns public.services
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_service public.services;
  v_request_id uuid;
begin
  select * into v_service
  from public.services
  where id = p_service_id and client_id = p_client_id
  for update;

  if not found then
    raise exception 'SERVICE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_service.status not in ('scheduled', 'in_progress') then
    raise exception 'SERVICE_NOT_CANCELLABLE' using errcode = '22023';
  end if;

  v_request_id := v_service.request_id;

  update public.services
  set status = 'cancelled'
  where id = p_service_id
  returning * into v_service;

  update public.repair_requests
  set status = 'cancelled'
  where id = v_request_id;

  insert into public.service_cancellations (service_id, cancelled_by, reason)
  values (p_service_id, p_client_id, 'Cancelado por el cliente')
  on conflict (service_id) do nothing;

  insert into public.service_events (
    service_id,
    actor_id,
    event_type,
    details
  )
  values (
    p_service_id,
    p_client_id,
    'service_cancelled',
    jsonb_build_object('reason', 'Cancelado por el cliente')
  );

  return v_service;
end;
$$;

create or replace function public.cancel_request(
  p_request_id uuid,
  p_client_id uuid
)
returns public.repair_requests
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_request public.repair_requests;
  v_service_id uuid;
  v_service_status public.service_status;
begin
  select * into v_request
  from public.repair_requests
  where id = p_request_id and client_id = p_client_id
  for update;

  if not found then
    raise exception 'REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_request.status not in ('open', 'in_service') then
    raise exception 'REQUEST_NOT_CANCELLABLE' using errcode = '22023';
  end if;

  update public.repair_requests
  set status = 'cancelled'
  where id = p_request_id
  returning * into v_request;

  select id, status into v_service_id, v_service_status
  from public.services
  where request_id = p_request_id;

  if v_service_id is not null then
    if v_service_status not in ('scheduled', 'in_progress') then
      raise exception 'REQUEST_NOT_CANCELLABLE' using errcode = '22023';
    end if;

    update public.services
    set status = 'cancelled'
    where id = v_service_id;

    insert into public.service_cancellations (service_id, cancelled_by, reason)
    values (v_service_id, p_client_id, 'Solicitud cancelada por el cliente')
    on conflict (service_id) do nothing;

    insert into public.service_events (
      service_id,
      actor_id,
      event_type,
      details
    )
    values (
      v_service_id,
      p_client_id,
      'service_cancelled',
      jsonb_build_object('reason', 'Solicitud cancelada por el cliente')
    );
  end if;

  return v_request;
end;
$$;

revoke all on function public.cancel_service(uuid, uuid) from public, anon, authenticated;
revoke all on function public.cancel_request(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cancel_service(uuid, uuid) to service_role;
grant execute on function public.cancel_request(uuid, uuid) to service_role;
