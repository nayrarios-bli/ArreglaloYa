alter table public.repair_requests
  add column if not exists published_at timestamptz,
  add column if not exists priority_paused_at timestamptz;

comment on column public.repair_requests.published_at is
  'Instante de la primera publicación. Para solicitudes históricas con fotografías, el backfill usa MAX(request_attachments.uploaded_at) como aproximación; no representa necesariamente la hora exacta de publicación.';

comment on column public.repair_requests.priority_paused_at is
  'Instante desde el que se pausa la progresión de prioridad por existir ofertas submitted. Su mantenimiento se implementará junto con las transiciones de ofertas de HU-24.';


update public.repair_requests rr
set published_at = coalesce(
  (
    select max(ra.uploaded_at)
    from public.request_attachments ra
    where ra.request_id = rr.id
  ),
  rr.created_at
)
where rr.status <> 'draft'
  and rr.published_at is null;


update public.repair_requests rr
set expires_at =
  (
    (
      (rr.published_at at time zone 'America/La_Paz')::date + 30
    )::timestamp
    at time zone 'America/La_Paz'
  )
where rr.status <> 'draft'
  and rr.published_at is not null;


create index if not exists repair_requests_open_published_at_idx
  on public.repair_requests (published_at)
  where status = 'open';

create or replace function public.set_repair_request_published_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'draft' then
      new.published_at := null;
    elsif new.published_at is null then
      new.published_at := statement_timestamp();
    end if;

    return new;
  end if;

  if old.published_at is not null
     and new.published_at is distinct from old.published_at then
    raise exception using
      errcode = '22023',
      message = 'published_at_is_immutable';
  end if;

  if old.published_at is null then
    if new.status = 'draft' then
      new.published_at := null;
    elsif new.published_at is null then
      new.published_at := statement_timestamp();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists repair_requests_set_published_at
  on public.repair_requests;

create trigger repair_requests_set_published_at
before insert or update of status, published_at
on public.repair_requests
for each row
execute function public.set_repair_request_published_at();

create or replace function public.create_repair_request(
  p_client_id uuid,
  p_category_id uuid,
  p_zone_id uuid,
  p_title text,
  p_description text,
  p_available_from timestamptz,
  p_available_until timestamptz,
  p_expected_attachment_count integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.repair_requests;
  v_published_at timestamptz;
  v_request_status public.request_status;
  v_expires_at timestamptz;
begin
  if p_expected_attachment_count is null
     or p_expected_attachment_count < 0 then
    raise exception using
      errcode = '22023',
      message = 'invalid_expected_attachment_count';
  end if;

  if not exists (
    select 1
    from public.categories
    where id = p_category_id
      and is_active = true
  ) then
    raise exception using
      errcode = '23503',
      message = 'category_unavailable';
  end if;

  if not exists (
    select 1
    from public.service_zones
    where id = p_zone_id
      and is_active = true
  ) then
    raise exception using
      errcode = '23503',
      message = 'zone_unavailable';
  end if;

  if not exists (
    select 1
    from public.client_profiles
    where user_id = p_client_id
  ) then
    raise exception using
      errcode = '23503',
      message = 'client_profile_not_found';
  end if;

  if p_expected_attachment_count = 0 then
    v_request_status := 'open'::public.request_status;
    v_published_at := statement_timestamp();

    v_expires_at :=
      (
        (
          (v_published_at at time zone 'America/La_Paz')::date + 30
        )::timestamp
        at time zone 'America/La_Paz'
      );
  else
    v_request_status := 'draft'::public.request_status;
    v_published_at := null;


    v_expires_at := now() + interval '30 days';
  end if;

  insert into public.repair_requests (
    client_id,
    category_id,
    zone_id,
    title,
    description,
    available_from,
    available_until,
    expected_attachment_count,
    status,
    published_at,
    expires_at
  )
  values (
    p_client_id,
    p_category_id,
    p_zone_id,
    p_title,
    p_description,
    p_available_from,
    p_available_until,
    p_expected_attachment_count,
    v_request_status,
    v_published_at,
    v_expires_at
  )
  returning * into v_request;

  if p_expected_attachment_count = 0 then
    update public.client_profiles
    set home_zone_id = p_zone_id
    where user_id = p_client_id;

    if not found then
      raise exception using
        errcode = '23503',
        message = 'client_profile_not_found';
    end if;
  end if;

  return to_jsonb(v_request);
end;
$$;

create or replace function public.publish_repair_request(
  p_client_id uuid,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.repair_requests;
  v_attachment_count integer;
  v_min_position integer;
  v_max_position integer;
  v_published_at timestamptz;
  v_expires_at timestamptz;
begin
  select *
  into v_request
  from public.repair_requests
  where id = p_request_id
    and client_id = p_client_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'request_not_found';
  end if;

  if v_request.status = 'open' then
    return to_jsonb(v_request);
  end if;

  if v_request.status <> 'draft' then
    raise exception using
      errcode = '22023',
      message = 'request_not_draft';
  end if;

  if v_request.expected_attachment_count <= 0 then
    raise exception using
      errcode = '22023',
      message = 'draft_has_no_expected_attachments';
  end if;

  select
    count(*)::integer,
    min(upload_position),
    max(upload_position)
  into
    v_attachment_count,
    v_min_position,
    v_max_position
  from public.request_attachments
  where request_id = p_request_id
    and upload_position is not null;

  if v_attachment_count <> v_request.expected_attachment_count
     or v_min_position <> 1
     or v_max_position <> v_request.expected_attachment_count then
    raise exception using
      errcode = '23514',
      message = 'attachments_incomplete';
  end if;

  v_published_at := coalesce(
    v_request.published_at,
    statement_timestamp()
  );

  v_expires_at :=
    (
      (
        (v_published_at at time zone 'America/La_Paz')::date + 30
      )::timestamp
      at time zone 'America/La_Paz'
    );

  update public.client_profiles
  set home_zone_id = v_request.zone_id
  where user_id = p_client_id;

  if not found then
    raise exception using
      errcode = '23503',
      message = 'client_profile_not_found';
  end if;

  update public.repair_requests
  set status = 'open',
      published_at = v_published_at,
      expires_at = v_expires_at,
      updated_at = now()
  where id = p_request_id
    and client_id = p_client_id
    and status = 'draft'
  returning * into v_request;

  if not found then
    raise exception using
      errcode = '40001',
      message = 'request_state_changed';
  end if;

  return to_jsonb(v_request);
end;
$$;

revoke all on function public.set_repair_request_published_at()
  from public, anon, authenticated;

revoke all on function public.create_repair_request(
  uuid, uuid, uuid, text, text, timestamptz, timestamptz, integer
) from public, anon, authenticated;

revoke all on function public.publish_repair_request(uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.create_repair_request(
  uuid, uuid, uuid, text, text, timestamptz, timestamptz, integer
) to service_role;

grant execute on function public.publish_repair_request(uuid, uuid)
  to service_role;