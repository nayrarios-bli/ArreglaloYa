begin;

alter table public.offers
  add column if not exists labor_amount numeric(12,2),
  add column if not exists material_amount numeric(12,2);

alter table public.offers
  drop constraint if exists offers_price_breakdown_consistent;

alter table public.offers
  add constraint offers_price_breakdown_consistent check (
    (labor_amount is null and material_amount is null)
    or (
      labor_amount is not null and material_amount is not null
      and estimated_amount is not null
      and labor_amount >= 0 and material_amount >= 0
      and estimated_amount = labor_amount + material_amount
    )
  );

-- La función existente conserva sus validaciones y bloqueos. El desglose
-- se guarda en la misma transacción que crea la oferta y pausa la prioridad.
create or replace function public.create_offer_with_breakdown(
  p_request_id uuid,
  p_worker_id uuid,
  p_estimated_amount numeric,
  p_requires_visit boolean,
  p_message text,
  p_labor_amount numeric,
  p_material_amount numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_result jsonb;
  v_offer public.offers;
begin
  if p_labor_amount is null or p_material_amount is null then
    raise exception using errcode = '22023', message = 'OFFER_BREAKDOWN_REQUIRED';
  end if;

  v_result := public.create_offer_atomically(
    p_request_id, p_worker_id, p_estimated_amount, p_requires_visit, p_message
  );

  if not (v_result ? 'offer') then
    return v_result;
  end if;

  update public.offers
  set labor_amount = p_labor_amount,
      material_amount = p_material_amount
  where id = (v_result #>> '{offer,id}')::uuid
  returning * into strict v_offer;

  return jsonb_build_object('offer', to_jsonb(v_offer));
end;
$$;

revoke all on function public.create_offer_with_breakdown(
  uuid, uuid, numeric, boolean, text, numeric, numeric
) from public, anon, authenticated;

grant execute on function public.create_offer_with_breakdown(
  uuid, uuid, numeric, boolean, text, numeric, numeric
) to service_role;

commit;
