-- Prazos de retorno e revisita ajustáveis pelo administrador (Configurações > Prazos e retornos).
ALTER TABLE public.tenant_commercial_settings
  -- Dias até o lead perdido voltar, por motivo. Motivo ausente = não volta.
  ADD COLUMN IF NOT EXISTS lost_return_days jsonb NOT NULL DEFAULT '{"sem_contato": 30}'::jsonb CHECK (jsonb_typeof(lost_return_days) = 'object'),
  ADD COLUMN IF NOT EXISTS handoff_followup_days smallint NOT NULL DEFAULT 10 CHECK (handoff_followup_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS sample_followup_days smallint NOT NULL DEFAULT 3 CHECK (sample_followup_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS delivery_followup_days smallint NOT NULL DEFAULT 2 CHECK (delivery_followup_days BETWEEN 1 AND 365);

CREATE OR REPLACE FUNCTION private.stef_lost_return_days(p_tenant uuid, p_code text) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select case when lost_return_days ->> p_code ~ '^[1-9][0-9]{0,2}$' then (lost_return_days ->> p_code)::int end
  from public.tenant_commercial_settings where tenant_id = p_tenant $$;

-- Retorno sobre o vendedor externo.
CREATE OR REPLACE FUNCTION private.stef_handoff_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_seller text; v_days int;
begin
  select name into v_seller from public.external_sellers where id = new.external_seller_id;
  select handoff_followup_days into v_days from public.tenant_commercial_settings where tenant_id = new.tenant_id;
  insert into public.contact_notes (tenant_id, contact_id, content, created_by)
  values (new.tenant_id, new.contact_id,
    format('Passado para o vendedor externo %s. Motivo: %s.', v_seller, new.reason) || coalesce(' Interesse: ' || nullif(btrim(new.interest), '') || '.', ''), new.handed_off_by);
  perform private.stef_task(new.tenant_id, null, new.contact_id, new.handed_off_by,
    format('Confirmar se %s visitou o cliente', v_seller), now() + make_interval(days => coalesce(v_days, 10)), 'external_visit_check');
  return null;
end $$;

-- Lead perdido: a data de volta vem da configuração do motivo.
CREATE OR REPLACE FUNCTION private.stef_deals_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare v_board_key text; v_stage_key text; v_sla int; v_bus boolean; v_credit_fields_changed boolean; v_back int;
begin
  if exists (select 1 from unnest(new.payment_terms_days) as days(day) where day < 0) then raise exception 'Os prazos de pagamento não podem ser negativos.' using errcode = '23514'; end if;
  if tg_op = 'INSERT' and private.stef_current_role() = 'agent' then new.owner_id := (select auth.uid()); end if;
  if tg_op = 'UPDATE' and private.stef_current_role() = 'finance'
     and (to_jsonb(new) - array['credit_condition', 'credit_limit', 'payment_terms_days', 'credit_notes', 'credit_evaluated_at', 'credit_evaluated_by', 'updated_at']::text[]) is distinct from
         (to_jsonb(old) - array['credit_condition', 'credit_limit', 'payment_terms_days', 'credit_notes', 'credit_evaluated_at', 'credit_evaluated_by', 'updated_at']::text[]) then
    raise exception 'Financeiro pode editar somente os campos de crédito; etapa, responsável e demais dados são somente leitura.' using errcode = '42501';
  end if;
  select b.board_key, s.stage_key, s.sla_days, s.sla_business_days into v_board_key, v_stage_key, v_sla, v_bus from public.board_stages s join public.boards b on b.id = s.board_id where s.id = new.stage_id;
  if v_board_key is null then return new; end if;
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then
    new.stage_due_at := private.stef_compute_due(coalesce(new.stage_entered_at, now()), v_sla, v_bus);
    if v_stage_key = 'ganho' and new.credit_condition is null then raise exception 'Para marcar como Ganho, o Financeiro precisa preencher a condição de crédito.' using errcode = '23514', hint = 'Preencha credit_condition antes de mover para Ganho.'; end if;
    if v_stage_key = 'ganho' and new.first_order_at is null then raise exception 'Para marcar como Ganho, informe a data do 1º pedido faturado.' using errcode = '23514', hint = 'Preencha first_order_at antes de mover para Ganho.'; end if;
  end if;
  v_credit_fields_changed := tg_op = 'INSERT' or new.credit_condition is distinct from old.credit_condition or new.credit_limit is distinct from old.credit_limit or new.payment_terms_days is distinct from old.payment_terms_days or new.credit_notes is distinct from old.credit_notes;
  if new.credit_condition is not null and v_credit_fields_changed and (select auth.uid()) is not null then new.credit_evaluated_at := now(); new.credit_evaluated_by := (select auth.uid()); end if;
  if new.status = 'lost' then
    if new.lost_reason_code is null then raise exception 'Informe o motivo da perda para marcar o negócio como perdido.' using errcode = '23514', hint = 'Preencha lost_reason_code com um dos motivos da lista.'; end if;
    new.lost_reason := coalesce(new.lost_reason, new.lost_reason_code::text);
    if tg_op = 'INSERT' or old.status is distinct from 'lost' or old.lost_reason_code is distinct from new.lost_reason_code then
      v_back := private.stef_lost_return_days(new.tenant_id, new.lost_reason_code::text);
      new.nurture_return_at := coalesce(new.closed_at, now()) + make_interval(days => v_back);
    end if;
  end if;
  return new;
end $function$;

-- Acompanhamento da amostra e da 1ª entrega.
CREATE OR REPLACE FUNCTION private.stef_deals_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_key text; v_stage_key text; v_max int;
  v_set public.tenant_commercial_settings;
  v_contact public.contacts;
  v_entered boolean := tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id;
  v_stage uuid; v_board uuid; v_seller uuid;
begin
  select b.board_key, s.stage_key, s.max_attempts into v_board_key, v_stage_key, v_max
  from public.board_stages s join public.boards b on b.id = s.board_id where s.id = new.stage_id;
  if v_board_key is null then return null; end if;
  select * into v_set from public.tenant_commercial_settings where tenant_id = new.tenant_id;
  if new.contact_id is not null then
    select * into v_contact from public.contacts where id = new.contact_id;
  end if;

  if tg_op = 'INSERT' and v_board_key = 'main' and v_stage_key = 'lead_novo' and new.contact_id is not null then
    perform private.stef_route_contact(new.contact_id);
  end if;

  if v_stage_key = 'em_contato' and v_max is not null and new.contact_attempts >= v_max
     and (tg_op = 'INSERT' or old.contact_attempts < v_max) then
    perform private.stef_task(new.tenant_id, new.id, new.contact_id, new.owner_id,
      'Decidir: perder por Sem contato ou insistir', now(), 'attempts_limit');
  end if;

  if v_entered and v_stage_key = 'cadastro_credito' then
    perform private.stef_task(new.tenant_id, new.id, new.contact_id, v_set.finance_profile_id,
      'Cadastro e análise de crédito', private.stef_compute_due(now(), 2, true), 'credit_review');
  end if;

  if new.sample_requested and (tg_op = 'INSERT' or not old.sample_requested) then
    perform private.stef_task(new.tenant_id, new.id, new.contact_id, v_set.sales_manager_profile_id,
      'Aprovar amostra solicitada', now() + interval '1 day', 'sample_approval');
  end if;
  if new.sample_status = 'aprovada' and new.sample_delivered_at is not null
     and (tg_op = 'INSERT' or old.sample_status is distinct from 'aprovada' or old.sample_delivered_at is null) then
    perform private.stef_followup(new, new.sample_delivered_at + make_interval(days => coalesce(v_set.sample_followup_days, 3)),
      'Follow-up da amostra entregue', 'sample_followup');
  end if;

  if v_entered and v_board_key = 'main' and v_stage_key = 'ganho' and new.contact_id is not null then
    update public.contacts set portfolio_owner_id = case
        when upper(btrim(coalesce(address_state,''))) = 'RS' then coalesce(v_set.televendas_rs_profile_id, new.owner_id)
        else new.owner_id end
    where id = new.contact_id;
    v_stage := private.stef_stage_id(new.tenant_id, 'pos_venda', 'primeira_entrega');
    if v_stage is not null and not exists (select 1 from public.deals where source_deal_id = new.id) then
      select board_id into v_board from public.board_stages where id = v_stage;
      insert into public.deals (tenant_id, board_id, stage_id, contact_id, title, value, owner_id,
        first_order_at, first_order_value, first_order_mix, source_deal_id)
      values (new.tenant_id, v_board, v_stage, new.contact_id, new.title, new.first_order_value,
        (select portfolio_owner_id from public.contacts where id = new.contact_id),
        new.first_order_at, new.first_order_value, new.first_order_mix, new.id);
    end if;
  end if;

  if v_board_key = 'pos_venda' then
    if v_stage_key = 'primeira_entrega' and new.first_delivery_at is not null
       and (v_entered or old.first_delivery_at is null) then
      perform private.stef_followup(new, new.first_delivery_at + make_interval(days => coalesce(v_set.delivery_followup_days, 2)),
        'Contato pós 1ª entrega', 'delivery_d2');
    end if;
    if new.second_order_at is not null and new.first_order_at is not null
       and new.second_order_at <= new.first_order_at + interval '30 days'
       and (tg_op = 'INSERT' or old.second_order_at is null)
       and v_stage_key is distinct from 'cliente_ativado' then
      v_stage := private.stef_stage_id(new.tenant_id, 'pos_venda', 'cliente_ativado');
      if v_stage is not null then
        perform private.stef_move_deal(new.id, v_stage, '2º pedido em até 30 dias do 1º');
      end if;
    end if;
    if v_entered and v_stage_key = 'visita_presencial' and new.contact_id is not null then
      select r.external_seller_id into v_seller from public.service_regions r where r.id = v_contact.region_id;
      v_seller := coalesce(v_seller, v_set.external_seller_rs_profile_id);
      update public.contacts set
        portfolio_owner_id = coalesce(v_seller, portfolio_owner_id),
        follow_up_owner_id = coalesce(v_set.televendas_rs_profile_id, follow_up_owner_id),
        portfolio_transferred_at = now()
      where id = new.contact_id;
      if v_seller is not null then
        update public.deals set owner_id = v_seller where id = new.id;
      end if;
    end if;
  end if;
  return null;
end $function$;

-- Volta de qualquer motivo configurado, já na coluna Hoje do Atendimento.
CREATE OR REPLACE FUNCTION public.process_nurture_returns()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; v_stage uuid; v_n int := 0; v_owner uuid;
begin
  for r in
    select d.id, d.tenant_id, d.contact_id from public.deals d join public.boards b on b.id = d.board_id
    where b.board_key = 'main' and d.status = 'lost'
      and d.nurture_return_at is not null and d.nurture_return_at <= now()
    for update of d skip locked
  loop
    v_stage := private.stef_stage_id(r.tenant_id, 'main', 'lead_novo');
    if v_stage is null then continue; end if;
    perform private.stef_move_deal(r.id, v_stage, 'Retorno automático do lead perdido');
    update public.deals set lost_reason_code = null, nurture_return_at = null, contact_attempts = 0 where id = r.id;
    if r.contact_id is not null then
      update public.contacts set
        tags = case when 'Retorno nutrição' = any(tags) then tags else array_append(coalesce(tags, '{}'), 'Retorno nutrição') end,
        next_call_at = (now() at time zone 'America/Sao_Paulo')::date
      where id = r.contact_id;
      perform private.stef_route_contact(r.contact_id);
    end if;
    select owner_id into v_owner from public.deals where id = r.id;
    perform private.stef_task(r.tenant_id, r.id, r.contact_id, v_owner,
      'Retomar contato: lead voltou da nutrição', now(), 'nurture_return');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;
