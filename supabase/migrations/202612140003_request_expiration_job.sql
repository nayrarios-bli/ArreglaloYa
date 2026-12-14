-- HU-24: expiración idempotente y compartida por las operaciones de ofertas
-- y la tarea programada.
--
-- El par de advisory lock (241024, 24) queda reservado para esta tarea.
-- No lo reutilices para otra función.

create or replace function public.request_calendar_age_days(
  p_published_at timestamptz,
  p_as_of timestamptz default statement_timestamp()
)
returns integer
language sql
stable
parallel safe
set search_path = public
as $$
  select case
    when p_published_at is null then null
    else
      (p_as_of at time zone 'America/La_Paz')::date
      - (p_published_at at time zone 'America/La_Paz')::date
  end;
$$;


-- Bloquea la fila padre, vuelve a comprobar las ofertas submitted
-- y solo cambia a expired si sigue abierta, publicada y sin ofertas activas.
create or replace function public.expire_request_if_due(
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.repair_requests;
  v_active_count integer;
  v_first_active_offer_at timestamptz;
  v_age_days integer;
begin
  select *
  into v_request
  from public.repair_requests
  where id = p_request_id
  for update;

  if not found then
    return false;
  end if;

  select count(*)::integer, min(o.created_at)
  into v_active_count, v_first_active_offer_at
  from public.offers o
  where o.request_id = p_request_id
    and o.status = 'submitted';

  if v_active_count > 0 then
    -- Conserva la protección de una solicitud con ofertas activas.
    -- El COALESCE repara datos previos que no tuvieran registrada la pausa.
    if v_request.priority_paused_at is null then
      update public.repair_requests
      set priority_paused_at = v_first_active_offer_at,
          updated_at = now()
      where id = p_request_id;
    end if;

    return false;
  end if;

  -- Sin ofertas activas, la pausa deja de aplicar incluso si la solicitud
  -- no está abierta. Los demás estados no participan en la expiración.
  if v_request.priority_paused_at is not null then
    update public.repair_requests
    set priority_paused_at = null,
        updated_at = now()
    where id = p_request_id;
  end if;

  if v_request.status <> 'open' or v_request.published_at is null then
    return false;
  end if;

  v_age_days := public.request_calendar_age_days(v_request.published_at);

  if v_age_days < 30 then
    return false;
  end if;

  update public.repair_requests
  set status = 'expired',
      priority_paused_at = null,
      updated_at = now()
  where id = p_request_id
    and status = 'open';

  return found;
end;
$$;


-- El scheduler consulta todos los abiertos que ya cumplieron 30 días.
-- El advisory lock evita que dos instancias Nest procesen esta ejecución
-- al mismo tiempo; los bloqueos de fila coordinan con los RPC de ofertas.
create or replace function public.expire_stale_repair_requests()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request record;
  v_expired_count integer := 0;
  v_lock_acquired boolean;
begin
  v_lock_acquired :=
    pg_catalog.pg_try_advisory_xact_lock(241024, 24);

  if not v_lock_acquired then
    return jsonb_build_object(
      'lockAcquired', false,
      'expiredCount', 0
    );
  end if;

  for v_request in
    select rr.id
    from public.repair_requests rr
    where rr.status = 'open'
      and rr.published_at is not null
      and public.request_calendar_age_days(rr.published_at) >= 30
    order by rr.published_at, rr.id
    for update of rr skip locked
  loop
    if public.expire_request_if_due(v_request.id) then
      v_expired_count := v_expired_count + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'lockAcquired', true,
    'expiredCount', v_expired_count
  );
end;
$$;


-- Reemplaza create_offer_atomically de la migración de etapa 2.
-- El bloqueo y la validación final siguen ocurriendo en la misma operación.
create or replace function public.create_offer_atomically(
  p_request_id uuid,
  p_worker_id uuid,
  p_estimated_amount numeric,
  p_requires_visit boolean,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.repair_requests;
  v_offer public.offers;
  v_submitted_count integer;
  v_first_submitted_at timestamptz;
begin
  select *
  into v_request
  from public.repair_requests
  where id = p_request_id
  for update;

  if not found then
    return jsonb_build_object('error', 'REQUEST_NOT_FOUND');
  end if;

  if v_request.status <> 'open' then
    return jsonb_build_object('error', 'REQUEST_NOT_OPEN');
  end if;

  if v_request.published_at is null then
    return jsonb_build_object('error', 'REQUEST_NOT_PUBLISHED');
  end if;

  select count(*)::integer, min(o.created_at)
  into v_submitted_count, v_first_submitted_at
  from public.offers o
  where o.request_id = p_request_id
    and o.status = 'submitted';

  if v_submitted_count = 0
     and public.expire_request_if_due(p_request_id) then
    return jsonb_build_object('error', 'REQUEST_EXPIRED');
  end if;

  if exists (
    select 1
    from public.offers o
    where o.request_id = p_request_id
      and o.status = 'selected'
  ) then
    return jsonb_build_object('error', 'SELECTED_OFFER_EXISTS');
  end if;

  insert into public.offers (
    request_id,
    worker_id,
    estimated_amount,
    requires_visit,
    message,
    status
  )
  values (
    p_request_id,
    p_worker_id,
    p_estimated_amount,
    p_requires_visit,
    p_message,
    'submitted'
  )
  returning * into v_offer;

  if v_submitted_count = 0 then
    update public.repair_requests
    set priority_paused_at = coalesce(
          priority_paused_at,
          v_offer.created_at
        ),
        updated_at = now()
    where id = p_request_id;
  elsif v_request.priority_paused_at is null then
    update public.repair_requests
    set priority_paused_at = v_first_submitted_at,
        updated_at = now()
    where id = p_request_id;
  end if;

  return jsonb_build_object('offer', to_jsonb(v_offer));
end;
$$;


-- Reemplaza withdraw_offer_atomically de la migración de etapa 2.
-- Se conserva el orden de bloqueo: solicitud y luego oferta.
create or replace function public.withdraw_offer_atomically(
  p_offer_id uuid,
  p_worker_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request_id uuid;
  v_request public.repair_requests;
  v_offer public.offers;
  v_remaining_count integer;
  v_first_remaining_at timestamptz;
begin
  select request_id
  into v_request_id
  from public.offers
  where id = p_offer_id;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'OFFER_NOT_FOUND';
  end if;

  select *
  into v_request
  from public.repair_requests
  where id = v_request_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'REQUEST_NOT_FOUND';
  end if;

  select *
  into v_offer
  from public.offers
  where id = p_offer_id
    and request_id = v_request_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'OFFER_NOT_FOUND';
  end if;

  if v_offer.worker_id <> p_worker_id then
    raise exception using
      errcode = '42501',
      message = 'NOT_OFFER_OWNER';
  end if;

  if v_offer.status <> 'submitted' then
    raise exception using
      errcode = '22023',
      message = 'OFFER_NOT_WITHDRAWABLE';
  end if;

  update public.offers
  set status = 'withdrawn'
  where id = p_offer_id
  returning * into v_offer;

  select count(*)::integer, min(o.created_at)
  into v_remaining_count, v_first_remaining_at
  from public.offers o
  where o.request_id = v_request_id
    and o.status = 'submitted';

  if v_remaining_count = 0 then
    perform public.expire_request_if_due(v_request_id);

    select *
    into v_request
    from public.repair_requests
    where id = v_request_id;
  else
    update public.repair_requests
    set priority_paused_at = coalesce(
          priority_paused_at,
          v_first_remaining_at
        ),
        updated_at = now()
    where id = v_request_id
    returning * into v_request;
  end if;

  return jsonb_build_object(
    'offer', to_jsonb(v_offer),
    'request_status', v_request.status,
    'remaining_submitted_offers', v_remaining_count
  );
end;
$$;


revoke all on function public.request_calendar_age_days(
  timestamptz, timestamptz
) from public, anon, authenticated;

revoke all on function public.expire_request_if_due(uuid)
  from public, anon, authenticated;

revoke all on function public.expire_stale_repair_requests()
  from public, anon, authenticated;

revoke all on function public.create_offer_atomically(
  uuid, uuid, numeric, boolean, text
) from public, anon, authenticated;

revoke all on function public.withdraw_offer_atomically(uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.request_calendar_age_days(
  timestamptz, timestamptz
) to service_role;

grant execute on function public.expire_request_if_due(uuid)
  to service_role;

grant execute on function public.expire_stale_repair_requests()
  to service_role;

grant execute on function public.create_offer_atomically(
  uuid, uuid, numeric, boolean, text
) to service_role;

grant execute on function public.withdraw_offer_atomically(uuid, uuid)
  to service_role;