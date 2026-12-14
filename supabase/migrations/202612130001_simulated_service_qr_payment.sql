-- Flujo de cobro QR simulado previo al cierre del servicio.
-- No procesa ni verifica transacciones bancarias reales.

create table public.service_payment_intents (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('qr', 'cash')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  initiated_by uuid not null references public.profiles(id),
  confirmed_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  check (
    (status = 'paid' and confirmed_by is not null and paid_at is not null)
    or (status <> 'paid' and confirmed_by is null and paid_at is null)
  )
);

create unique index service_payment_intents_one_pending_per_service
  on public.service_payment_intents(service_id) where status = 'pending';
create unique index service_payment_intents_one_paid_per_service
  on public.service_payment_intents(service_id) where status = 'paid';
create index service_payment_intents_service_created_idx
  on public.service_payment_intents(service_id, created_at desc);

alter table public.service_payment_intents enable row level security;
revoke all on public.service_payment_intents from public, anon, authenticated;
grant select, insert, update, delete on public.service_payment_intents to service_role;

create function public.create_service_payment_intent(
  p_service_id uuid,
  p_worker_id uuid,
  p_method text
)
returns public.service_payment_intents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_service public.services;
  v_intent public.service_payment_intents;
  v_requires_visit boolean := false;
begin
  select * into v_service
  from public.services
  where id = p_service_id and worker_id = p_worker_id
  for update;

  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;
  if v_service.status <> 'in_progress' then
    raise exception 'service_not_in_progress' using errcode = '55000';
  end if;
  if v_service.final_amount is null or v_service.final_amount <= 0 then
    raise exception 'service_amount_required' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('qr', 'cash') then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.price_change_requests
    where service_id = p_service_id and status = 'pending'
  ) then
    raise exception 'price_change_pending' using errcode = '55000';
  end if;

  select o.requires_visit into v_requires_visit
  from public.offers o where o.id = v_service.offer_id;
  if coalesce(v_requires_visit, false) and not exists (
    select 1 from public.service_events
    where service_id = p_service_id and event_type = 'final_quote_accepted'
  ) then
    raise exception 'final_quote_required' using errcode = '55000';
  end if;

  select * into v_intent
  from public.service_payment_intents
  where service_id = p_service_id and status = 'paid'
  limit 1;
  if found then
    return v_intent;
  end if;

  select * into v_intent
  from public.service_payment_intents
  where service_id = p_service_id and status = 'pending'
  for update;
  if found and v_intent.amount = v_service.final_amount and v_intent.method = p_method then
    return v_intent;
  end if;
  if found then
    update public.service_payment_intents set status = 'cancelled'
    where id = v_intent.id;
  end if;

  insert into public.service_payment_intents(service_id, amount, method, initiated_by)
  values (p_service_id, v_service.final_amount, p_method, p_worker_id)
  returning * into v_intent;

  insert into public.service_events(service_id, actor_id, event_type, details)
  values (
    p_service_id,
    p_worker_id,
    'payment_intent_created',
    jsonb_build_object(
      'paymentId', v_intent.id,
      'amount', v_intent.amount,
      'method', v_intent.method,
      'simulated', true
    )
  );

  return v_intent;
end;
$$;

create function public.confirm_service_payment_simulated(
  p_payment_id uuid,
  p_client_id uuid
)
returns public.service_payment_intents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_service_id uuid;
  v_service public.services;
  v_intent public.service_payment_intents;
begin
  select service_id into v_service_id
  from public.service_payment_intents where id = p_payment_id;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  select * into v_service
  from public.services
  where id = v_service_id and client_id = p_client_id
  for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  select * into v_intent
  from public.service_payment_intents
  where id = p_payment_id and service_id = v_service_id
  for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_intent.status = 'paid' then
    return v_intent;
  end if;
  if v_intent.status <> 'pending' then
    raise exception 'payment_intent_expired' using errcode = '55000';
  end if;
  if v_service.status <> 'in_progress' or v_service.final_amount is distinct from v_intent.amount then
    raise exception 'payment_amount_changed' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.price_change_requests
    where service_id = v_service_id and status = 'pending'
  ) then
    raise exception 'price_change_pending' using errcode = '55000';
  end if;

  update public.service_payment_intents
  set status = 'paid', confirmed_by = p_client_id, paid_at = now()
  where id = p_payment_id
  returning * into v_intent;

  insert into public.service_events(service_id, actor_id, event_type, details)
  values (
    v_service_id,
    p_client_id,
    'simulated_payment_confirmed',
    jsonb_build_object(
      'paymentId', v_intent.id,
      'amount', v_intent.amount,
      'method', v_intent.method,
      'simulated', true
    )
  );

  return v_intent;
end;
$$;

revoke all on function public.create_service_payment_intent(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.confirm_service_payment_simulated(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.create_service_payment_intent(uuid, uuid, text) to service_role;
grant execute on function public.confirm_service_payment_simulated(uuid, uuid) to service_role;

-- Un aumento de precio invalida un QR aún pendiente. Un pago ya confirmado
-- impide modificar el precio después de cobrar.
create function public.guard_service_payment_price_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_locked_service_id uuid;
begin
  -- Serializa la solicitud de aumento con la confirmación del pago.
  select id into v_locked_service_id
  from public.services
  where id = new.service_id
  for update;

  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.service_payment_intents
    where service_id = new.service_id and status = 'paid'
  ) then
    raise exception 'service_already_paid' using errcode = '55000';
  end if;

  update public.service_payment_intents
  set status = 'cancelled'
  where service_id = new.service_id and status = 'pending';

  return new;
end;
$$;

create trigger guard_service_payment_price_change
before insert on public.price_change_requests
for each row execute function public.guard_service_payment_price_change();

create function public.guard_service_final_amount_change_after_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.final_amount is distinct from new.final_amount then
    if exists (
      select 1 from public.service_payment_intents
      where service_id = new.id and status = 'paid'
    ) then
      raise exception 'service_already_paid' using errcode = '55000';
    end if;

    update public.service_payment_intents
    set status = 'cancelled'
    where service_id = new.id and status = 'pending';
  end if;

  return new;
end;
$$;

create trigger guard_service_final_amount_change_after_payment
before update of final_amount on public.services
for each row execute function public.guard_service_final_amount_change_after_payment();

revoke all on function public.guard_service_payment_price_change() from public, anon, authenticated;
revoke all on function public.guard_service_final_amount_change_after_payment() from public, anon, authenticated;
grant execute on function public.guard_service_payment_price_change() to service_role;
grant execute on function public.guard_service_final_amount_change_after_payment() to service_role;

-- El cliente solo puede emitir el código de cierre después de confirmar el
-- pago simulado (salvo servicios gratuitos). También bloquea aumentos pendientes.
create or replace function public.issue_service_completion_code(
  p_service_id uuid, p_client_id uuid, p_code_digest text
)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_service public.services;
  v_requires_visit boolean := false;
  v_expiry timestamptz := now() + interval '15 minutes';
begin
  select * into v_service from public.services
  where id = p_service_id and client_id = p_client_id
  for update;

  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;
  if v_service.status <> 'in_progress' or v_service.final_amount is null then
    raise exception 'service_not_ready' using errcode = '22023';
  end if;
  select o.requires_visit into v_requires_visit
  from public.offers o where o.id = v_service.offer_id;
  if coalesce(v_requires_visit, false) and not exists (
    select 1 from public.service_events
    where service_id = p_service_id and event_type = 'final_quote_accepted'
  ) then
    raise exception 'final_quote_required' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.price_change_requests
    where service_id = p_service_id and status = 'pending'
  ) then
    raise exception 'price_change_pending' using errcode = '55000';
  end if;
  if v_service.final_amount > 0 and not exists (
    select 1 from public.service_payment_intents
    where service_id = p_service_id and status = 'paid'
  ) then
    raise exception 'service_payment_required' using errcode = '55000';
  end if;

  insert into public.service_completion_codes (service_id, code_digest, expires_at)
  values (p_service_id, p_code_digest, v_expiry)
  on conflict (service_id) do update set
    code_digest = excluded.code_digest,
    expires_at = excluded.expires_at,
    failed_attempts = 0;

  return v_expiry;
end;
$$;

create or replace function public.complete_service_with_code(
  p_service_id uuid,
  p_worker_id uuid,
  p_code_digest text
)
returns public.services
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_service public.services;
begin
  select * into v_service
  from public.services
  where id = p_service_id and worker_id = p_worker_id
  for update;

  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;
  if v_service.status <> 'in_progress' then
    raise exception 'service_not_ready' using errcode = '22023';
  end if;
  if v_service.final_amount > 0 and not exists (
    select 1 from public.service_payment_intents
    where service_id = p_service_id and status = 'paid'
  ) then
    raise exception 'service_payment_required' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.price_change_requests
    where service_id = p_service_id and status = 'pending'
  ) then
    raise exception 'price_change_pending' using errcode = '55000';
  end if;

  delete from public.service_completion_codes
  where service_id = p_service_id
    and code_digest = p_code_digest
    and expires_at > now()
    and failed_attempts < 5;

  if not found then
    update public.service_completion_codes
    set failed_attempts = failed_attempts + 1
    where service_id = p_service_id
      and expires_at > now()
      and failed_attempts < 5;
    return null;
  end if;

  return public.transition_service_status(p_service_id, p_worker_id, 'completed');
end;
$$;

revoke all on function public.issue_service_completion_code(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.complete_service_with_code(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.issue_service_completion_code(uuid, uuid, text) to service_role;
grant execute on function public.complete_service_with_code(uuid, uuid, text) to service_role;
