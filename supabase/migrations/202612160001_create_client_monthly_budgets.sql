-- Presupuesto mensual recurrente: una fila por cliente.
create table public.client_monthly_budgets (
  client_id uuid primary key
    references public.client_profiles(user_id)
    on delete cascade,

  amount numeric(12,2) not null
    constraint client_monthly_budgets_amount_positive
    check (amount > 0),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- El acceso a esta tabla se realizará desde la API NestJS.
alter table public.client_monthly_budgets enable row level security;

revoke all on table public.client_monthly_budgets
  from public, anon, authenticated;

grant select, insert, update, delete
  on table public.client_monthly_budgets
  to service_role;