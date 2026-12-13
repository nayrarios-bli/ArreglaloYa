alter table public.repair_requests
  add column if not exists expected_attachment_count integer
  not null default 0;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'repair_requests_expected_attachment_count_nonnegative'
      and conrelid = 'public.repair_requests'::regclass
  ) then
    alter table public.repair_requests
      add constraint repair_requests_expected_attachment_count_nonnegative
      check (expected_attachment_count >= 0);
  end if;
end;
$$;

alter table public.request_attachments
  add column if not exists upload_position integer;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'request_attachments_upload_position_positive'
      and conrelid = 'public.request_attachments'::regclass
  ) then
    alter table public.request_attachments
      add constraint request_attachments_upload_position_positive
      check (upload_position is null or upload_position > 0);
  end if;
end;
$$;

create unique index if not exists
  request_attachments_request_id_upload_position_uidx
on public.request_attachments (request_id, upload_position)
where upload_position is not null;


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
begin
  if p_expected_attachment_count is null or p_expected_attachment_count < 0 then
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

  insert into public.repair_requests (
    client_id,
    category_id,
    zone_id,
    title,
    description,
    available_from,
    available_until,
    expected_attachment_count,
    status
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
    case
      when p_expected_attachment_count = 0 then 'open'::public.request_status
      else 'draft'::public.request_status
    end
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