-- Descuento por primera contratación con un prestador.
-- Si el cliente nunca ha tenido un servicio (no cancelado) con el trabajador,
-- se aplica un 5% de descuento sobre el monto base.

alter table public.services
  add column if not exists discount_percentage numeric(5,2) not null default 0,
  add column if not exists discount_amount numeric(12,2) not null default 0;

-- Filas existentes conservan descuento 0 (sin cambios retroactivos).

drop function if exists public.select_offer_for_client(uuid, uuid, uuid);

create or replace function public.select_offer_for_client(
  p_request_id uuid,
  p_offer_id uuid,
  p_client_id uuid
)
returns table (
  offer_id uuid,
  service_id uuid,
  final_amount numeric,
  requires_visit boolean,
  discount_percentage numeric(5,2),
  discount_amount numeric(12,2)
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_request_client_id uuid;
  v_request_status text;
  v_request_expires_at timestamptz;
  v_worker_id uuid;
  v_amount numeric(12, 2);
  v_requires_visit boolean;
  v_service_id uuid;
  v_first_contract boolean;
  v_discount_percentage numeric(5,2) := 0;
  v_discount_amount numeric(12,2) := 0;
  v_final_amount numeric(12, 2);
begin
  select rr.client_id, rr.status, rr.expires_at
    into v_request_client_id, v_request_status, v_request_expires_at
  from public.repair_requests rr
  where rr.id = p_request_id
  for update;

  if not found then
    raise exception 'REQUEST_NOT_FOUND';
  end if;

  if v_request_client_id <> p_client_id then
    raise exception 'NOT_REQUEST_OWNER';
  end if;

  if v_request_status <> 'open'
     or v_request_expires_at <= now() then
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

  -- Determinar si es la primera contratación (antes de insertar el servicio actual).
  -- Se cuenta cualquier servicio previo entre este cliente y este trabajador
  -- que no esté cancelado.
  select not exists (
    select 1
    from public.services s2
    where s2.client_id = p_client_id
      and s2.worker_id = v_worker_id
      and s2.status <> 'cancelled'
  ) into v_first_contract;

  if v_first_contract and v_amount > 0 then
    v_discount_percentage := 5;
    v_discount_amount := round(v_amount * 0.05, 2);
    v_final_amount := round(v_amount - v_discount_amount, 2);
  else
    v_final_amount := v_amount;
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
    final_amount,
    discount_percentage,
    discount_amount
  ) values (
    p_request_id,
    p_offer_id,
    p_client_id,
    v_worker_id,
    'scheduled',
    case
      when v_requires_visit then null
      else v_final_amount
    end,
    case
      when v_requires_visit then 0
      else v_discount_percentage
    end,
    case
      when v_requires_visit then 0
      else v_discount_amount
    end
  ) returning id into v_service_id;

  update public.repair_requests
  set status = 'in_service'
  where id = p_request_id;

  return query
  select
    p_offer_id,
    v_service_id,
    case when v_requires_visit then null else v_final_amount end,
    v_requires_visit,
    case when v_requires_visit then 0 else v_discount_percentage end,
    case when v_requires_visit then 0 else v_discount_amount end;
end;
$$;

revoke all on function public.select_offer_for_client(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.select_offer_for_client(uuid, uuid, uuid)
  to service_role;


drop function if exists public.decide_final_service_quote(uuid, uuid, uuid, text);

create or replace function public.decide_final_service_quote(
  p_service_id uuid,
  p_quote_id uuid,
  p_client_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_client_id uuid;
  v_request_id uuid;
  v_status public.service_status;
  v_amount numeric(12, 2);
  v_quote_type text;
  v_worker_id uuid;
  v_first_contract boolean;
  v_discount_percentage numeric(5,2) := 0;
  v_discount_amount numeric(12,2) := 0;
  v_final_amount numeric(12, 2);
begin
  if p_decision not in ('accepted', 'rejected') then
    raise exception 'INVALID_DECISION';
  end if;

  select s.client_id, s.request_id, s.status, s.worker_id
    into v_client_id, v_request_id, v_status, v_worker_id
  from public.services s
  where s.id = p_service_id
  for update;

  if not found then
    raise exception 'SERVICE_NOT_FOUND';
  end if;

  if v_client_id <> p_client_id then
    raise exception 'NOT_SERVICE_CLIENT';
  end if;

  if v_status in ('cancelled', 'completed') then
    raise exception 'SERVICE_NOT_ACTIVE';
  end if;

  select q.amount, q.quote_type
    into v_amount, v_quote_type
  from public.service_quotes q
  where q.id = p_quote_id
    and q.service_id = p_service_id;

  if not found or v_quote_type <> 'final' then
    raise exception 'FINAL_QUOTE_NOT_FOUND';
  end if;

  if exists (
    select 1
    from public.service_events e
    where e.service_id = p_service_id
      and e.event_type in (
        'final_quote_accepted',
        'final_quote_rejected'
      )
      and e.details ->> 'quoteId' = p_quote_id::text
  ) then
    raise exception 'QUOTE_ALREADY_DECIDED';
  end if;

  if p_decision = 'accepted' then
    -- Primera contratación: ningún servicio previo (no cancelado)
    -- entre este cliente y este trabajador, excluyendo el actual.
    select not exists (
      select 1
      from public.services s2
      where s2.client_id = v_client_id
        and s2.worker_id = v_worker_id
        and s2.status <> 'cancelled'
        and s2.id <> p_service_id
    ) into v_first_contract;

    if v_first_contract and v_amount > 0 then
      v_discount_percentage := 5;
      v_discount_amount := round(v_amount * 0.05, 2);
      v_final_amount := round(v_amount - v_discount_amount, 2);
    else
      v_final_amount := v_amount;
    end if;

    update public.services
    set final_amount = v_final_amount,
        discount_percentage = v_discount_percentage,
        discount_amount = v_discount_amount
    where id = p_service_id;

    insert into public.service_events (
      service_id,
      actor_id,
      event_type,
      details
    )
    values (
      p_service_id,
      p_client_id,
      'final_quote_accepted',
      jsonb_build_object(
        'quoteId', p_quote_id,
        'amount', v_amount,
        'discountPercentage', v_discount_percentage,
        'discountAmount', v_discount_amount,
        'finalAmount', v_final_amount
      )
    );

    return jsonb_build_object(
      'serviceId', p_service_id,
      'quoteId', p_quote_id,
      'decision', p_decision,
      'finalAmount', v_final_amount,
      'discountPercentage', v_discount_percentage,
      'discountAmount', v_discount_amount
    );
  end if;

  update public.services
  set status = 'cancelled'
  where id = p_service_id;

  update public.repair_requests
  set status = 'cancelled'
  where id = v_request_id;

  insert into public.service_cancellations (
    service_id,
    cancelled_by,
    reason
  )
  values (
    p_service_id,
    p_client_id,
    'El cliente rechazó la cotización definitiva.'
  );

  insert into public.service_events (
    service_id,
    actor_id,
    event_type,
    details
  )
  values (
    p_service_id,
    p_client_id,
    'final_quote_rejected',
    jsonb_build_object(
      'quoteId', p_quote_id,
      'amount', v_amount
    )
  );

  return jsonb_build_object(
    'serviceId', p_service_id,
    'quoteId', p_quote_id,
    'decision', p_decision,
    'finalAmount', null
  );
end;
$$;

revoke all on function public.decide_final_service_quote(
  uuid, uuid, uuid, text
) from public, anon, authenticated;
grant execute on function public.decide_final_service_quote(
  uuid, uuid, uuid, text
) to service_role;
