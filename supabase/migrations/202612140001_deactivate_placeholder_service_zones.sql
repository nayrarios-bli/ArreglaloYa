-- Oculta las zonas genéricas heredadas del catálogo sin borrar las referencias
-- históricas que puedan existir en perfiles y solicitudes.
update public.service_zones
set is_active = false
where lower(btrim(name)) in ('sin definir', 'por definir')
  and is_active = true;
