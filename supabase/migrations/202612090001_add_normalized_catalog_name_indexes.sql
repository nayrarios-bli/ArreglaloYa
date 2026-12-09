CREATE UNIQUE INDEX categories_name_normalized_uq
  ON public.categories (lower(btrim(name)));

CREATE UNIQUE INDEX service_zones_name_normalized_uq
  ON public.service_zones (lower(btrim(name)));