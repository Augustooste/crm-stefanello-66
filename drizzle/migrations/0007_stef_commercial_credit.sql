-- Crédito comercial (alçada da televendas) — Laticínio Stefanello.
-- Estes objetos foram criados direto no banco em 26/11/2026; esta migração os
-- registra no repositório. Tudo é idempotente para rodar sobre o banco atual.

CREATE TABLE IF NOT EXISTS public.commercial_credit_allowances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  budget_total integer NOT NULL CHECK (budget_total >= 0),
  max_per_client integer NOT NULL CHECK (max_per_client > 0),
  max_clients integer CHECK (max_clients IS NULL OR max_clients > 0),
  release_after_days integer NOT NULL DEFAULT 60 CHECK (release_after_days >= 0),
  release_requires_second_order boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, profile_id)
);

CREATE TABLE IF NOT EXISTS public.commercial_credit_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  allowance_id uuid NOT NULL REFERENCES public.commercial_credit_allowances(id),
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  granted_by uuid NOT NULL REFERENCES public.profiles(id),
  amount integer NOT NULL CHECK (amount > 0),
  payment_terms_days integer[] NOT NULL DEFAULT '{7}'::integer[],
  notes text,
  status text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'liberado', 'cancelado', 'inadimplente')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  release_reason text,
  released_by uuid REFERENCES public.profiles(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS commercial_credit_grants_one_active_per_contact
  ON public.commercial_credit_grants (tenant_id, contact_id) WHERE status IN ('ativo', 'inadimplente');
CREATE INDEX IF NOT EXISTS commercial_credit_grants_allowance
  ON public.commercial_credit_grants (allowance_id, status);

ALTER TABLE public.commercial_credit_allowances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_credit_grants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cca admin write" ON public.commercial_credit_allowances;
CREATE POLICY "cca admin write" ON public.commercial_credit_allowances FOR ALL TO authenticated
  USING (tenant_id = (select private.get_active_tenant_id()) AND private.stef_current_role() = 'admin')
  WITH CHECK (tenant_id = (select private.get_active_tenant_id()) AND private.stef_current_role() = 'admin');

DROP POLICY IF EXISTS "cca select" ON public.commercial_credit_allowances;
CREATE POLICY "cca select" ON public.commercial_credit_allowances FOR SELECT TO authenticated
  USING (tenant_id = (select private.get_active_tenant_id())
    AND (private.stef_current_role() IN ('admin', 'manager', 'finance') OR profile_id = (select auth.uid())));

DROP POLICY IF EXISTS "ccg select" ON public.commercial_credit_grants;
CREATE POLICY "ccg select" ON public.commercial_credit_grants FOR SELECT TO authenticated
  USING (tenant_id = (select private.get_active_tenant_id())
    AND (private.stef_current_role() IN ('admin', 'manager', 'finance')
      OR granted_by = (select auth.uid())
      OR private.stef_can_read_deal(tenant_id, deal_id)));

-- Mantém updated_at da alçada em dia quando editada pela tela de Configurações.
CREATE OR REPLACE FUNCTION private.stef_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, private AS $$
begin new.updated_at := now(); return new; end $$;

DROP TRIGGER IF EXISTS stef_cca_touch_updated_at ON public.commercial_credit_allowances;
CREATE TRIGGER stef_cca_touch_updated_at BEFORE UPDATE ON public.commercial_credit_allowances
  FOR EACH ROW EXECUTE FUNCTION private.stef_touch_updated_at();

CREATE OR REPLACE VIEW public.v_stef_credit_allowance_usage WITH (security_invoker = true) AS
SELECT a.id AS allowance_id,
  a.tenant_id,
  a.profile_id,
  p.name AS profile_name,
  a.budget_total,
  a.max_per_client,
  a.max_clients,
  a.release_after_days,
  a.active,
  (COALESCE(sum(g.amount) FILTER (WHERE g.status IN ('ativo', 'inadimplente')), 0::bigint))::integer AS used_amount,
  (a.budget_total - COALESCE(sum(g.amount) FILTER (WHERE g.status IN ('ativo', 'inadimplente')), 0::bigint))::integer AS available_amount,
  (count(g.id) FILTER (WHERE g.status IN ('ativo', 'inadimplente')))::integer AS active_clients
FROM public.commercial_credit_allowances a
JOIN public.profiles p ON p.id = a.profile_id
LEFT JOIN public.commercial_credit_grants g ON g.allowance_id = a.id
GROUP BY a.id, p.name;

CREATE OR REPLACE FUNCTION private.stef_brl(p integer) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ select replace(to_char(p, 'FM999,999,999'), ',', '.') $$;

CREATE OR REPLACE FUNCTION private.stef_grant_commercial_credit(p_deal_id uuid, p_amount integer, p_payment_terms_days integer[], p_notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_uid uuid := auth.uid(); v_deal public.deals; v_a public.commercial_credit_allowances; v_used int; v_cnt int; v_id uuid; v_set public.tenant_commercial_settings; v_cname text; v_stage text; v_board text;
begin
  if v_uid is null then raise exception 'Faça login para conceder crédito.'; end if;
  select * into v_deal from public.deals where id = p_deal_id;
  if not found or not private.stef_can_read_deal(v_deal.tenant_id, v_deal.id) then raise exception 'Negócio não encontrado ou sem acesso.'; end if;
  select s.stage_key, b.board_key into v_stage, v_board from public.board_stages s join public.boards b on b.id = s.board_id where s.id = v_deal.stage_id;
  if not (v_board = 'pos_venda' or v_stage in ('cadastro_credito','ganho')) then
    raise exception 'Crédito comercial só pode ser concedido a partir da etapa Cadastro e crédito.'; end if;
  select * into v_a from public.commercial_credit_allowances where tenant_id = v_deal.tenant_id and profile_id = v_uid and active for update;
  if not found then raise exception 'Você não tem alçada de crédito comercial. Peça ao administrador.'; end if;
  if v_deal.credit_condition is null or v_deal.credit_condition::text = 'credito_aprovado' then
    raise exception 'Crédito comercial só pode ser concedido depois que o Financeiro avaliar o cliente como À vista ou Sem aprovação.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Informe um valor maior que zero.'; end if;
  if p_amount > v_a.max_per_client then raise exception 'Valor acima do limite por cliente (R$ %).', private.stef_brl(v_a.max_per_client); end if;
  select coalesce(sum(amount),0), count(*) into v_used, v_cnt from public.commercial_credit_grants where allowance_id = v_a.id and status in ('ativo','inadimplente');
  if v_used + p_amount > v_a.budget_total then raise exception 'Saldo insuficiente na sua alçada: disponível R$ %.', private.stef_brl(v_a.budget_total - v_used); end if;
  if v_a.max_clients is not null and v_cnt >= v_a.max_clients then raise exception 'Limite de % clientes com crédito comercial ativo atingido.', v_a.max_clients; end if;
  if exists (select 1 from public.commercial_credit_grants where tenant_id = v_deal.tenant_id and contact_id = v_deal.contact_id and status in ('ativo','inadimplente')) then
    raise exception 'Este cliente já tem crédito comercial ativo.'; end if;
  insert into public.commercial_credit_grants(tenant_id, allowance_id, deal_id, contact_id, granted_by, amount, payment_terms_days, notes)
  values (v_deal.tenant_id, v_a.id, v_deal.id, v_deal.contact_id, v_uid, p_amount, p_payment_terms_days, p_notes) returning id into v_id;
  select * into v_set from public.tenant_commercial_settings where tenant_id = v_deal.tenant_id;
  select name into v_cname from public.contacts where id = v_deal.contact_id;
  if v_set.finance_profile_id is not null then
    perform private.stef_task(v_deal.tenant_id, v_deal.id, v_deal.contact_id, v_set.finance_profile_id,
      format('Crédito comercial concedido: R$ %s para %s (prazo %s dias)', private.stef_brl(p_amount), coalesce(v_cname,'cliente'), array_to_string(p_payment_terms_days,'/')), now() + interval '1 day', 'credito_comercial_concedido');
  end if;
  if v_set.sales_manager_profile_id is not null then
    perform private.stef_task(v_deal.tenant_id, v_deal.id, v_deal.contact_id, v_set.sales_manager_profile_id,
      format('Ciência: crédito comercial de R$ %s para %s', private.stef_brl(p_amount), coalesce(v_cname,'cliente')), now() + interval '2 days', 'credito_comercial_ciencia');
  end if;
  return v_id;
end $$;

CREATE OR REPLACE FUNCTION public.grant_commercial_credit(p_deal_id uuid, p_amount integer, p_payment_terms_days integer[] DEFAULT '{7}'::integer[], p_notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_terms integer[] := case when coalesce(array_length(p_payment_terms_days,1),0) = 0 then null else p_payment_terms_days end;
begin
  if v_terms is null then raise exception 'Escolha pelo menos um prazo de pagamento.'; end if;
  return private.stef_grant_commercial_credit(p_deal_id, p_amount, v_terms, p_notes);
end $$;

CREATE OR REPLACE FUNCTION public.update_commercial_credit_grant(p_grant_id uuid, p_status text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_g public.commercial_credit_grants;
begin
  select * into v_g from public.commercial_credit_grants where id = p_grant_id;
  if not found or v_g.tenant_id <> private.get_active_tenant_id() then raise exception 'Crédito comercial não encontrado.'; end if;
  if private.stef_current_role() not in ('admin','manager','finance') then raise exception 'Somente Administrador, Gestor ou Financeiro podem alterar o crédito comercial.'; end if;
  if p_status not in ('liberado','cancelado','inadimplente','ativo') then raise exception 'Situação inválida.'; end if;
  update public.commercial_credit_grants set status = p_status, release_reason = coalesce(p_reason, release_reason),
    released_at = case when p_status in ('liberado','cancelado') then now() else null end,
    released_by = case when p_status in ('liberado','cancelado') then auth.uid() else null end
  where id = p_grant_id;
end $$;

CREATE OR REPLACE FUNCTION public.process_commercial_credit_releases()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_n int;
begin
  with rel as (
    update public.commercial_credit_grants g set status = 'liberado', released_at = now(),
      release_reason = format('Automático: cliente recorrente (%s dias desde a concessão%s)', a.release_after_days, case when a.release_requires_second_order then ' e 2º pedido registrado' else '' end)
    from public.commercial_credit_allowances a
    where a.id = g.allowance_id and g.status = 'ativo'
      and g.granted_at <= now() - make_interval(days => a.release_after_days)
      and (not a.release_requires_second_order or exists (
        select 1 from public.deals d where d.tenant_id = g.tenant_id and d.contact_id = g.contact_id and d.second_order_at is not null))
    returning g.id)
  select count(*) into v_n from rel;
  return v_n;
end $$;

REVOKE ALL ON FUNCTION private.stef_grant_commercial_credit(uuid, integer, integer[], text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_commercial_credit(uuid, integer, integer[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_commercial_credit(uuid, integer, integer[], text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.update_commercial_credit_grant(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_commercial_credit_grant(uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.process_commercial_credit_releases() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_commercial_credit_releases() TO service_role;

-- Liberação automática diária às 06h15 (BRT) = 09h15 UTC.
-- cron.schedule com o mesmo nome atualiza o job existente em vez de duplicar.
DO $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('stefanello-commercial-credit-release', '15 9 * * *', 'select public.process_commercial_credit_releases()');
  end if;
end $$;
