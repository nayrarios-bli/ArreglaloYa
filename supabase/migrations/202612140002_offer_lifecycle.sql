-- HU-24: serializa creación, retiro y selección de ofertas
-- mediante el bloqueo de la solicitud.
--
-- Para solicitudes preexistentes con ofertas submitted, se usa la fecha
-- más antigua de esas ofertas como aproximación del comienzo de la pausa.

update public.repair_requests rr
set priority_paused_at = (
  select min(o.created_at)
  from public.offers o
  where o.request_id = rr.id
    and o.status = 'submitted'
)
where rr.status = 'open'
  and rr.priority_paused_at is null
  and exists (
    select 1
    from public.offers o
    where o.request_id = rr.id
      and o.status = 'submitted'
  );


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
  v_elapsed_days integer;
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

  v_elapsed_days :=
    (statement_timestamp() at time zone 'America/La_Paz')::date
    - (v_request.published_at at time zone 'America/La_Paz')::date;

  -- Una solicitud con ofertas activas sigue protegida. Sin ofertas activas,
  -- una solicitud que ya cumplió 30 días expira y no acepta otra oferta.
  if v_submitted_count = 0 and v_elapsed_days >= 30 then
    update public.repair_requests
    set status = 'expired',
        priority_paused_at = null,
        updated_at = now()
    where id = p_request_id;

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
    -- La nueva oferta inicia la pausa en su instante de creación.
    update public.repair_requests
    set priority_paused_at = coalesce(
          priority_paused_at,
          v_offer.created_at
        ),
        updated_at = now()
    where id = p_request_id;
  elsif v_request.priority_paused_at is null then
    -- Recuperación defensiva para solicitudes que ya tenían ofertas activas
    -- pero todavía no tenían registrada la pausa.
    update public.repair_requests
    set priority_paused_at = v_first_submitted_at,
        updated_at = now()
    where id = p_request_id;
  end if;

  return jsonb_build_object('offer', to_jsonb(v_offer));
end;
$$;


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
  v_elapsed_days integer;
begin
  -- Esta lectura inicial solo identifica el padre. El bloqueo se toma
  -- primero en repair_requests para mantener el mismo orden que los otros RPC.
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
    v_elapsed_days := null;

    if v_request.published_at is not null then
      v_elapsed_days :=
        (statement_timestamp() at time zone 'America/La_Paz')::date
        - (v_request.published_at at time zone 'America/La_Paz')::date;
    end if;

    update public.repair_requests rr
    set priority_paused_at = null,
        status = case
          when rr.status = 'open'
            and v_elapsed_days >= 30
            then 'expired'::public.request_status
          else rr.status
        end,
        updated_at = now()
    where rr.id = v_request_id
    returning * into v_request;
  else
    -- Si quedan ofertas activas, la pausa continúa. Recupera su inicio
    -- si el registro aún no lo tenía.
    update public.repair_requests rr
    set priority_paused_at = coalesce(
          rr.priority_paused_at,
          v_first_remaining_at
        ),
        updated_at = now()
    where rr.id = v_request_id
    returning * into v_request;
  end if;

  return jsonb_build_object(
    'offer', to_jsonb(v_offer),
    'request_status', v_request.status,
    'remaining_submitted_offers', v_remaining_count
  );
end;
$$;


-- La selección se mantiene transaccional. La oferta elegida debe seguir
-- submitted; su existencia protege la solicitud incluso si expires_at pasó.
create or replace function public.select_offer_for_client(
  p_request_id uuid,
  p_offer_id uuid,
  p_client_id uuid
)
returns table (
  offer_id uuid,
  service_id uuid,
  final_amount numeric,
  requires_visit boolean
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_request_client_id uuid;
  v_request_status public.request_status;
  v_worker_id uuid;
  v_amount numeric(12, 2);
  v_requires_visit boolean;
  v_service_id uuid;
begin
  select rr.client_id, rr.status
  into v_request_client_id, v_request_status
  from public.repair_requests rr
  where rr.id = p_request_id
  for update;

  if not found then
    raise exception 'REQUEST_NOT_FOUND';
  end if;

  if v_request_client_id <> p_client_id then
    raise exception 'NOT_REQUEST_OWNER';
  end if;

  if v_request_status <> 'open' then
    raise exception 'REQUEST_NOT_OPEN';
  end if;

  select o.worker_id, o.estimated_amount, o.requires_visit
  into v_worker_id, v_amount, v_requires_visit
  from public.offers o
  where o.id = p_offer_id
    and o.request_id = p_request_id
    and o.status = 'submitted'
  for update;

  if not found then
    raise exception 'OFFER_NOT_AVAILABLE';
  end if;

  update public.offers
  set status = 'rejected'
  where request_id = p_request_id
    and status = 'submitted'
    and id <> p_offer_id;

  update public.offers
  set status = 'selected'
  where id = p_offer_id;

  insert into public.services (
    request_id,
    offer_id,
    client_id,
    worker_id,
    status,
    final_amount
  )
  values (
    p_request_id,
    p_offer_id,
    p_client_id,
    v_worker_id,
    'scheduled',
    case
      when v_requires_visit then null
      else v_amount
    end
  )
  returning id into v_service_id;

  update public.repair_requests
  set status = 'in_service',
      priority_paused_at = null,
      updated_at = now()
  where id = p_request_id;

  return query
  select
    p_offer_id,
    v_service_id,
    case when v_requires_visit then null else v_amount end,
    v_requires_visit;
end;
$$;


revoke all on function public.create_offer_atomically(
  uuid, uuid, numeric, boolean, text
) from public, anon, authenticated;

revoke all on function public.withdraw_offer_atomically(uuid, uuid)
  from public, anon, authenticated;

revoke all on function public.select_offer_for_client(uuid, uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.create_offer_atomically(
  uuid, uuid, numeric, boolean, text
) to service_role;

grant execute on function public.withdraw_offer_atomically(uuid, uuid)
  to service_role;

grant execute on function public.select_offer_for_client(uuid, uuid, uuid)
  to service_role;