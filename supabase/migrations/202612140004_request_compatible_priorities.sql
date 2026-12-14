create or replace function public.get_request_priorities(
  p_request_ids uuid[],
  p_as_of timestamptz default statement_timestamp()
)
returns table (
  request_id uuid,
  priority text,
  has_active_offers boolean
)
language sql
stable
security invoker
set search_path = public
as $$
  with request_offer_state as (
    select
      rr.id,
      rr.published_at,
      rr.priority_paused_at,
      coalesce(active_offers.offer_count, 0) > 0 as has_active_offers,
      active_offers.first_offer_at
    from public.repair_requests rr
    left join lateral (
      select
        count(*)::integer as offer_count,
        min(o.created_at) as first_offer_at
      from public.offers o
      where o.request_id = rr.id
        and o.status = 'submitted'
    ) active_offers on true
    where rr.id = any(coalesce(p_request_ids, array[]::uuid[]))
      and rr.status = 'open'
  ),
  request_age as (
    select
      state.id,
      state.published_at,
      state.has_active_offers,
      public.request_calendar_age_days(
        state.published_at,
        case
          when state.has_active_offers then
            coalesce(state.priority_paused_at, state.first_offer_at)
          else
            coalesce(p_as_of, statement_timestamp())
        end
      ) as age_days
    from request_offer_state state
  )
  select
    age.id as request_id,
    case
      when age.published_at is null or age.age_days is null then null

      -- Sin ofertas activas, al llegar al día 30 la solicitud debe quedar
      -- fuera de la lista, aunque el scheduler aún no haya cambiado su estado.
      when not age.has_active_offers and age.age_days >= 30 then null

      -- Las solicitudes protegidas por ofertas submitted no muestran
      -- prioridad "expirada". Su prioridad queda congelada en el nivel alcanzado.
      else case
        when least(29, greatest(0, age.age_days)) <= 6 then 'normal'
        when least(29, greatest(0, age.age_days)) <= 13 then 'medium'
        when least(29, greatest(0, age.age_days)) <= 20 then 'high'
        else 'urgent'
      end
    end as priority,
    age.has_active_offers
  from request_age age;
$$;

revoke all on function public.get_request_priorities(uuid[], timestamptz)
  from public, anon, authenticated;

grant execute on function public.get_request_priorities(uuid[], timestamptz)
  to service_role;