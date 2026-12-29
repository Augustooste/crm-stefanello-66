-- Televendas: vendedor externo, compras do cliente e recorrência de atendimento.
-- Idempotente. Regras definidas com o Augusto em 29/12/2026.

-- 1. Campos do cliente -------------------------------------------------------
ALTER TYPE public.customer_segment_type ADD VALUE IF NOT EXISTS 'lanchonete' BEFORE 'outro';
ALTER TYPE public.customer_segment_type ADD VALUE IF NOT EXISTS 'confeitaria' BEFORE 'outro';
ALTER TYPE public.customer_segment_type ADD VALUE IF NOT EXISTS 'cozinha_industrial' BEFORE 'outro';

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS cnpj text,
  ADD COLUMN IF NOT EXISTS erp_code text,
  -- NULL = ainda sem compra; 0 = não rechamar; N = a cada N dias.
  ADD COLUMN IF NOT EXISTS recurrence_days smallint CHECK (recurrence_days BETWEEN 0 AND 365),
  -- Dia da semana em que o cliente faz pedido (1 = segunda ... 5 = sexta).
  ADD COLUMN IF NOT EXISTS order_weekday smallint CHECK (order_weekday BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS next_call_at date;
CREATE INDEX IF NOT EXISTS contacts_next_call ON public.contacts (tenant_id, next_call_at) WHERE next_call_at IS NOT NULL AND deleted_at IS NULL;
-- Chaves da futura carga do Cigam.
CREATE INDEX IF NOT EXISTS contacts_erp_code ON public.contacts (tenant_id, erp_code) WHERE erp_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_cnpj ON public.contacts (tenant_id, cnpj) WHERE cnpj IS NOT NULL;

ALTER TABLE public.tenant_commercial_settings
  ADD COLUMN IF NOT EXISTS default_recurrence_days smallint NOT NULL DEFAULT 7 CHECK (default_recurrence_days BETWEEN 1 AND 365);

-- 2. Vendedores externos (sem login) e passagens de lead ----------------------
CREATE TABLE IF NOT EXISTS public.external_sellers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> ''),
  phone text,
  region text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id)
);

CREATE TABLE IF NOT EXISTS public.lead_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  external_seller_id uuid NOT NULL,
  reason text NOT NULL,
  interest text,
  message text,
  visit_status text NOT NULL DEFAULT 'pendente' CHECK (visit_status IN ('pendente', 'visitou', 'nao_visitou')),
  handed_off_by uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id),
  handed_off_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (contact_id, tenant_id) REFERENCES public.contacts(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (external_seller_id, tenant_id) REFERENCES public.external_sellers(id, tenant_id)
);
CREATE INDEX IF NOT EXISTS lead_handoffs_contact ON public.lead_handoffs (contact_id, handed_off_at DESC);
CREATE INDEX IF NOT EXISTS lead_handoffs_month ON public.lead_handoffs (tenant_id, handed_off_at);

-- 3. Pedidos do cliente --------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customer_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  ordered_at date NOT NULL,
  value numeric(12,2) NOT NULL CHECK (value > 0),
  order_number text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'funil', 'cigam')),
  source_deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  created_by uuid DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (contact_id, tenant_id) REFERENCES public.contacts(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS customer_orders_contact ON public.customer_orders (contact_id, ordered_at);
CREATE UNIQUE INDEX IF NOT EXISTS customer_orders_one_per_deal ON public.customer_orders (source_deal_id) WHERE source_deal_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS customer_orders_cigam_number ON public.customer_orders (tenant_id, order_number) WHERE source = 'cigam';

-- 4. Permissões ------------------------------------------------------------------
ALTER TABLE public.external_sellers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.external_sellers, public.lead_handoffs, public.customer_orders FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.external_sellers, public.lead_handoffs, public.customer_orders TO authenticated, service_role;

DROP POLICY IF EXISTS "external_sellers select" ON public.external_sellers;
CREATE POLICY "external_sellers select" ON public.external_sellers FOR SELECT TO authenticated
  USING (tenant_id = (select private.get_active_tenant_id()));
DROP POLICY IF EXISTS "external_sellers insert" ON public.external_sellers;
CREATE POLICY "external_sellers insert" ON public.external_sellers FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (select private.get_active_tenant_id()) AND private.stef_current_role() IN ('admin', 'manager'));
DROP POLICY IF EXISTS "external_sellers update" ON public.external_sellers;
CREATE POLICY "external_sellers update" ON public.external_sellers FOR UPDATE TO authenticated
  USING (tenant_id = (select private.get_active_tenant_id()) AND private.stef_current_role() IN ('admin', 'manager'))
  WITH CHECK (tenant_id = (select private.get_active_tenant_id()) AND private.stef_current_role() IN ('admin', 'manager'));

DROP POLICY IF EXISTS "lead_handoffs select" ON public.lead_handoffs;
CREATE POLICY "lead_handoffs select" ON public.lead_handoffs FOR SELECT TO authenticated
  USING (private.stef_can_read_contact(tenant_id, contact_id));
DROP POLICY IF EXISTS "lead_handoffs insert" ON public.lead_handoffs;
CREATE POLICY "lead_handoffs insert" ON public.lead_handoffs FOR INSERT TO authenticated
  WITH CHECK (private.stef_current_role() IN ('admin', 'manager', 'agent') AND handed_off_by = (select auth.uid())
    AND private.stef_can_read_contact(tenant_id, contact_id));
DROP POLICY IF EXISTS "lead_handoffs update" ON public.lead_handoffs;
CREATE POLICY "lead_handoffs update" ON public.lead_handoffs FOR UPDATE TO authenticated
  USING (private.stef_current_role() IN ('admin', 'manager', 'agent') AND private.stef_can_read_contact(tenant_id, contact_id))
  WITH CHECK (private.stef_current_role() IN ('admin', 'manager', 'agent') AND private.stef_can_read_contact(tenant_id, contact_id));
-- Depois de passado, só o resultado da visita muda: o relatório depende do resto.
REVOKE UPDATE, DELETE ON public.lead_handoffs FROM authenticated;
GRANT UPDATE (visit_status) ON public.lead_handoffs TO authenticated;

DROP POLICY IF EXISTS "customer_orders select" ON public.customer_orders;
CREATE POLICY "customer_orders select" ON public.customer_orders FOR SELECT TO authenticated
  USING (private.stef_can_read_contact(tenant_id, contact_id));
DROP POLICY IF EXISTS "customer_orders insert" ON public.customer_orders;
CREATE POLICY "customer_orders insert" ON public.customer_orders FOR INSERT TO authenticated
  WITH CHECK (source = 'manual' AND source_deal_id IS NULL AND created_by = (select auth.uid())
    AND private.stef_current_role() IN ('admin', 'manager', 'agent') AND private.stef_can_read_contact(tenant_id, contact_id));
DROP POLICY IF EXISTS "customer_orders delete" ON public.customer_orders;
CREATE POLICY "customer_orders delete" ON public.customer_orders FOR DELETE TO authenticated
  USING (source = 'manual' AND private.stef_can_read_contact(tenant_id, contact_id)
    AND (private.stef_current_role() IN ('admin', 'manager') OR created_by = (select auth.uid())));
REVOKE UPDATE ON public.customer_orders FROM authenticated;

-- 5. Regras automáticas ------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.stef_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, private AS $$
begin new.updated_at := now(); return new; end $$;
DROP TRIGGER IF EXISTS stef_external_sellers_touch ON public.external_sellers;
CREATE TRIGGER stef_external_sellers_touch BEFORE UPDATE ON public.external_sellers
  FOR EACH ROW EXECUTE FUNCTION private.stef_touch_updated_at();

-- Passagem: anota no histórico e lembra o televendas de confirmar a visita em 7 dias.
CREATE OR REPLACE FUNCTION private.stef_handoff_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_seller text;
begin
  select name into v_seller from public.external_sellers where id = new.external_seller_id;
  insert into public.contact_notes (tenant_id, contact_id, content, created_by)
  values (new.tenant_id, new.contact_id,
    format('Passado para o vendedor externo %s. Motivo: %s.', v_seller, new.reason) || coalesce(' Interesse: ' || nullif(btrim(new.interest), '') || '.', ''), new.handed_off_by);
  perform private.stef_task(new.tenant_id, null, new.contact_id, new.handed_off_by,
    format('Confirmar se %s visitou o cliente', v_seller), now() + interval '7 days', 'external_visit_check');
  return null;
end $$;
DROP TRIGGER IF EXISTS stef_handoff_after ON public.lead_handoffs;
CREATE TRIGGER stef_handoff_after AFTER INSERT ON public.lead_handoffs
  FOR EACH ROW EXECUTE FUNCTION private.stef_handoff_after();

-- Próximo contato pelo ciclo; com dia de pedido, recua para esse dia sem voltar à data base.
CREATE OR REPLACE FUNCTION private.stef_next_call(p_base date, p_days int, p_weekday int) RETURNS date
LANGUAGE sql IMMUTABLE AS $$
  select case when p_weekday is null then d
    when d - w > p_base then d - w else d - w + 7 end
  from (select p_base + p_days as d, (extract(isodow from p_base + p_days)::int - p_weekday + 7) % 7 as w) x $$;

-- Pedido: coloca o cliente na recorrência e registra o 2º pedido no pós-venda.
CREATE OR REPLACE FUNCTION private.stef_customer_order_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_default int; v_last date; v_second date;
begin
  select default_recurrence_days into v_default from public.tenant_commercial_settings where tenant_id = new.tenant_id;
  select max(ordered_at) into v_last from public.customer_orders where contact_id = new.contact_id;
  update public.contacts c set
    recurrence_days = coalesce(c.recurrence_days, v_default, 7),
    next_call_at = case
      when c.recurrence_days = 0 then null
      when new.ordered_at < v_last then c.next_call_at
      else private.stef_next_call(new.ordered_at, coalesce(c.recurrence_days, v_default, 7), c.order_weekday) end
  where c.id = new.contact_id;

  select ordered_at into v_second from public.customer_orders where contact_id = new.contact_id order by ordered_at, created_at, id offset 1 limit 1;
  if v_second is not null then
    update public.deals d set second_order_at = v_second::timestamp at time zone 'America/Sao_Paulo'
    from public.boards b
    where b.id = d.board_id and b.board_key = 'pos_venda' and d.contact_id = new.contact_id
      and d.status = 'open' and d.first_order_at is not null and d.second_order_at is null
      and (d.first_order_at at time zone 'America/Sao_Paulo')::date <= v_second;
  end if;
  return null;
end $$;
DROP TRIGGER IF EXISTS stef_customer_order_after ON public.customer_orders;
CREATE TRIGGER stef_customer_order_after AFTER INSERT ON public.customer_orders
  FOR EACH ROW EXECUTE FUNCTION private.stef_customer_order_after();

-- 1º pedido informado no funil vira o primeiro pedido do cliente.
CREATE OR REPLACE FUNCTION private.stef_first_order_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
begin
  if new.contact_id is null or new.first_order_at is null or coalesce(new.first_order_value, 0) <= 0
     or not exists (select 1 from public.boards where id = new.board_id and board_key = 'main') then return null; end if;
  -- O mesmo pedido já lançado à mão é aproveitado, para não contar duas vezes.
  update public.customer_orders set source = 'funil', source_deal_id = new.id
  where id = (select o.id from public.customer_orders o where o.contact_id = new.contact_id and o.source = 'manual'
      and o.ordered_at = (new.first_order_at at time zone 'America/Sao_Paulo')::date and o.value = new.first_order_value limit 1)
    and not exists (select 1 from public.customer_orders where source_deal_id = new.id);
  insert into public.customer_orders (tenant_id, contact_id, ordered_at, value, source, source_deal_id, created_by)
  values (new.tenant_id, new.contact_id, (new.first_order_at at time zone 'America/Sao_Paulo')::date, new.first_order_value, 'funil', new.id, new.owner_id)
  on conflict (source_deal_id) where source_deal_id is not null
  do update set ordered_at = excluded.ordered_at, value = excluded.value;
  return null;
end $$;
DROP TRIGGER IF EXISTS zzz_stef_first_order_sync ON public.deals;
CREATE TRIGGER zzz_stef_first_order_sync AFTER INSERT OR UPDATE OF first_order_at, first_order_value, stage_id ON public.deals
  FOR EACH ROW EXECUTE FUNCTION private.stef_first_order_sync();

-- Contatos fundidos: compras e passagens acompanham o contato que ficou.
CREATE OR REPLACE FUNCTION private.stef_contact_merged() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
begin
  update public.customer_orders set contact_id = new.merged_into_id where contact_id = new.id;
  update public.lead_handoffs set contact_id = new.merged_into_id where contact_id = new.id;
  update public.contacts k set
    order_weekday = coalesce(k.order_weekday, new.order_weekday), cnpj = coalesce(k.cnpj, new.cnpj), erp_code = coalesce(k.erp_code, new.erp_code),
    recurrence_days = coalesce(k.recurrence_days, new.recurrence_days),
    next_call_at = case when k.recurrence_days = 0 then null else coalesce(k.next_call_at, new.next_call_at) end
  where k.id = new.merged_into_id;
  return null;
end $$;
DROP TRIGGER IF EXISTS zz_stef_contact_merged ON public.contacts;
CREATE TRIGGER zz_stef_contact_merged AFTER UPDATE OF merged_into_id ON public.contacts
  FOR EACH ROW WHEN (new.merged_into_id IS NOT NULL AND old.merged_into_id IS DISTINCT FROM new.merged_into_id)
  EXECUTE FUNCTION private.stef_contact_merged();

-- 6. Registrar atendimento: nota, pedido opcional, próxima data e avanço do lead novo --
-- SECURITY DEFINER porque authenticated não tem acesso ao schema private; por isso checa o acesso aqui.
CREATE OR REPLACE FUNCTION public.register_customer_call(
  p_contact_id uuid, p_result text, p_note text DEFAULT NULL, p_next_call date DEFAULT NULL, p_order_value numeric DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_tenant uuid := private.get_active_tenant_id(); v_uid uuid := auth.uid(); v_deal record; v_stage uuid;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if v_uid is null or coalesce(private.stef_current_role(), '') not in ('admin', 'manager', 'agent') then raise exception 'Você não pode registrar atendimento.'; end if;
  if not coalesce(private.stef_can_read_contact(v_tenant, p_contact_id), false) then raise exception 'Contato não encontrado ou sem acesso.'; end if;
  if coalesce(btrim(p_result), '') = '' then raise exception 'Informe o resultado do contato.'; end if;
  if p_next_call < v_today then raise exception 'O próximo contato não pode ficar no passado.'; end if;
  if p_order_value is not null then
    insert into public.customer_orders (tenant_id, contact_id, ordered_at, value, created_by) values (v_tenant, p_contact_id, v_today, p_order_value, v_uid);
  end if;
  insert into public.contact_notes (tenant_id, contact_id, content, created_by)
  values (v_tenant, p_contact_id, 'Contato: ' || btrim(p_result) || coalesce('. ' || nullif(btrim(p_note), ''), ''), v_uid);
  update public.contacts set next_call_at = p_next_call where id = p_contact_id;

  for v_deal in select d.id, s.stage_key from public.deals d join public.board_stages s on s.id = d.stage_id join public.boards b on b.id = d.board_id
    where d.contact_id = p_contact_id and d.tenant_id = v_tenant and d.status = 'open' and b.board_key = 'main' and s.stage_key in ('lead_novo', 'em_contato')
  loop
    if v_deal.stage_key = 'lead_novo' then
      v_stage := private.stef_stage_id(v_tenant, 'main', 'em_contato');
      if v_stage is not null then perform private.stef_move_deal(v_deal.id, v_stage, 'Primeiro contato registrado'); end if;
    end if;
    if p_result = 'Não atendeu' then
      update public.deals set contact_attempts = coalesce(contact_attempts, 0) + 1 where id = v_deal.id;
    end if;
  end loop;
end $$;
REVOKE ALL ON FUNCTION public.register_customer_call(uuid, text, text, date, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_customer_call(uuid, text, text, date, numeric) TO authenticated, service_role;

-- 7. Números ------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_stef_customer_purchases WITH (security_invoker = true) AS
SELECT tenant_id, contact_id,
  count(*)::int AS orders_count,
  sum(value) AS total_value,
  (array_agg(value ORDER BY ordered_at, created_at, id))[1] AS first_order_value,
  min(ordered_at) AS first_order_at,
  sum(value) - (array_agg(value ORDER BY ordered_at, created_at, id))[1] AS repeat_value,
  round(avg(value), 2) AS average_value,
  max(ordered_at) AS last_order_at
FROM public.customer_orders GROUP BY tenant_id, contact_id;

-- Conversão pelo mês da passagem. Cada pedido conta para a última passagem feita até a data dele.
CREATE OR REPLACE VIEW public.v_stef_external_seller_results WITH (security_invoker = true) AS
WITH attributed AS (
  SELECT h.id AS handoff_id, sum(o.value) AS revenue
  FROM public.customer_orders o
  CROSS JOIN LATERAL (
    SELECT x.id FROM public.lead_handoffs x
    WHERE x.contact_id = o.contact_id AND (x.handed_off_at AT TIME ZONE 'America/Sao_Paulo')::date <= o.ordered_at
    ORDER BY x.handed_off_at DESC LIMIT 1) h
  GROUP BY h.id
)
SELECT h.tenant_id,
  date_trunc('month', h.handed_off_at AT TIME ZONE 'America/Sao_Paulo')::date AS month,
  h.external_seller_id,
  s.name AS seller_name,
  count(DISTINCT h.contact_id)::int AS received,
  (count(DISTINCT h.contact_id) FILTER (WHERE h.visit_status = 'visitou'))::int AS visited,
  (count(DISTINCT h.contact_id) FILTER (WHERE a.revenue IS NOT NULL))::int AS bought,
  coalesce(sum(a.revenue), 0) AS revenue
FROM public.lead_handoffs h
JOIN public.external_sellers s ON s.id = h.external_seller_id
LEFT JOIN attributed a ON a.handoff_id = h.id
GROUP BY 1, 2, 3, 4;
REVOKE ALL ON public.v_stef_customer_purchases, public.v_stef_external_seller_results FROM anon;
GRANT SELECT ON public.v_stef_customer_purchases, public.v_stef_external_seller_results TO authenticated, service_role;

-- 8. Dados: 1ºs pedidos já lançados no funil e SC atendida pelo televendas -----------
INSERT INTO public.customer_orders (tenant_id, contact_id, ordered_at, value, source, source_deal_id, created_by)
SELECT d.tenant_id, d.contact_id, (d.first_order_at AT TIME ZONE 'America/Sao_Paulo')::date, d.first_order_value, 'funil', d.id, d.owner_id
FROM public.deals d JOIN public.boards b ON b.id = d.board_id
WHERE b.board_key = 'main' AND d.contact_id IS NOT NULL AND d.first_order_at IS NOT NULL AND d.first_order_value > 0
ON CONFLICT (source_deal_id) WHERE source_deal_id IS NOT NULL DO NOTHING;

UPDATE public.uf_routing_rules r SET owner_id = s.televendas_rs_profile_id
FROM public.tenant_commercial_settings s
WHERE s.tenant_id = r.tenant_id AND r.uf = 'SC' AND s.televendas_rs_profile_id IS NOT NULL;
