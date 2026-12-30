-- Avaliação de crédito: todo lead com CNPJ vai para o Financeiro já com os dados da Receita.
-- Decisões do Augusto em 30/12/2026: não existe negar (é à vista ou com crédito) e o prazo informado é o máximo.

-- 1. Condição fica no cliente e vale para os negócios dele ---------------------------
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS credit_condition public.credit_condition_type,
  ADD COLUMN IF NOT EXISTS credit_limit integer CHECK (credit_limit > 0),
  ADD COLUMN IF NOT EXISTS credit_max_term_days smallint CHECK (credit_max_term_days IN (7, 14, 21, 28)),
  ADD COLUMN IF NOT EXISTS credit_evaluated_at timestamptz;

CREATE TABLE IF NOT EXISTS public.credit_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  cnpj text NOT NULL,
  -- consultando: buscando na Receita; pendente: esperando o Financeiro; substituida: CNPJ mudou.
  status text NOT NULL DEFAULT 'consultando' CHECK (status IN ('consultando', 'pendente', 'respondida', 'substituida')),
  contact_name text NOT NULL,
  contact_phone text,
  contact_email text,
  contact_place text,
  company jsonb,
  alerts text[] NOT NULL DEFAULT '{}',
  lookup_request_id bigint,
  lookup_sent_at timestamptz,
  lookup_attempts smallint NOT NULL DEFAULT 0,
  due_at timestamptz NOT NULL,
  condition public.credit_condition_type,
  credit_limit integer,
  max_term_days smallint,
  notes text,
  answered_at timestamptz,
  answered_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (contact_id, tenant_id) REFERENCES public.contacts(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS credit_reviews_queue ON public.credit_reviews (tenant_id, status, due_at);
CREATE UNIQUE INDEX IF NOT EXISTS credit_reviews_one_open ON public.credit_reviews (contact_id) WHERE status IN ('consultando', 'pendente');

-- O link dá poder de decidir o crédito: fica fora do alcance de quem vende.
CREATE TABLE IF NOT EXISTS private.credit_review_tokens (
  review_id uuid PRIMARY KEY REFERENCES public.credit_reviews(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(24), 'hex'),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days'
);

ALTER TABLE public.credit_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.credit_reviews FROM anon, authenticated;
GRANT SELECT ON public.credit_reviews TO authenticated;
GRANT ALL ON public.credit_reviews TO service_role;
DROP POLICY IF EXISTS "credit_reviews select" ON public.credit_reviews;
CREATE POLICY "credit_reviews select" ON public.credit_reviews FOR SELECT TO authenticated
  USING (tenant_id = (select private.get_active_tenant_id())
    AND (private.stef_current_role() IN ('admin', 'manager', 'finance') OR private.stef_can_read_contact(tenant_id, contact_id)));

-- 2. Regras auxiliares ------------------------------------------------------------------
-- Aceita também o CNPJ com letras: cada caractere vale o código ASCII menos 48.
CREATE OR REPLACE FUNCTION private.stef_valid_cnpj(p text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
declare w int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2]; n int; s int; r int;
begin
  if p is null or p !~ '^[0-9A-Z]{12}[0-9]{2}$' or p ~ '^(.)\1{13}$' then return false; end if;
  for n in 12..13 loop
    s := 0;
    for i in 1..n loop s := s + (ascii(substr(p, i, 1)) - 48) * w[13 - n + i]; end loop;
    r := s % 11;
    if (case when r < 2 then 0 else 11 - r end) <> substr(p, n + 1, 1)::int then return false; end if;
  end loop;
  return true;
end $$;

-- Horários de resposta do Financeiro: 10h e 15h30, em dia útil.
CREATE OR REPLACE FUNCTION private.stef_credit_due(p_from timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
declare v timestamp := p_from at time zone 'America/Sao_Paulo'; d date := v::date;
begin
  if extract(isodow from d) < 6 then
    if v::time < time '10:00' then return (d + time '10:00') at time zone 'America/Sao_Paulo'; end if;
    if v::time < time '15:30' then return (d + time '15:30') at time zone 'America/Sao_Paulo'; end if;
  end if;
  loop d := d + 1; exit when extract(isodow from d) < 6; end loop;
  return (d + time '10:00') at time zone 'America/Sao_Paulo';
end $$;

CREATE OR REPLACE FUNCTION private.stef_city_case(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  select replace(replace(replace(replace(replace(initcap(lower(btrim(p))), ' De ', ' de '), ' Do ', ' do '), ' Da ', ' da '), ' Dos ', ' dos '), ' Das ', ' das ') $$;

-- 3. Lead entrou ou ganhou CNPJ: abre a avaliação ------------------------------------------
CREATE OR REPLACE FUNCTION private.stef_open_credit_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_id uuid;
begin
  if tg_op = 'UPDATE' and new.cnpj is distinct from old.cnpj then
    update public.credit_reviews set status = 'substituida' where contact_id = new.id and status in ('consultando', 'pendente');
    if old.cnpj is not null then
      update public.deals d set credit_condition = null, credit_limit = null, payment_terms_days = '{}', credit_evaluated_at = null, credit_evaluated_by = null
      from public.boards b where b.id = d.board_id and b.board_key = 'main' and d.contact_id = new.id and d.status = 'open' and d.credit_condition is not null;
    end if;
  end if;
  -- Cliente que já existe no Cigam ou já compra não volta para a fila; fora da área não é atendido.
  if new.deleted_at is not null or new.out_of_area or new.erp_code is not null or new.recurrence_days is not null
     or new.credit_condition is not null
     or not private.stef_valid_cnpj(new.cnpj) then return null; end if;
  if exists (select 1 from public.credit_reviews where contact_id = new.id and cnpj = new.cnpj and status <> 'substituida') then return null; end if;
  insert into public.credit_reviews (tenant_id, contact_id, cnpj, contact_name, contact_phone, contact_email, contact_place, due_at)
  values (new.tenant_id, new.id, new.cnpj, new.name, new.phone, new.email,
    nullif(concat_ws('/', nullif(btrim(new.address_city), ''), nullif(btrim(new.address_state), '')), ''), private.stef_credit_due(now()))
  returning id into v_id;
  insert into private.credit_review_tokens (review_id) values (v_id);
  return null;
end $$;
DROP TRIGGER IF EXISTS zz_stef_open_credit_review ON public.contacts;
CREATE TRIGGER zz_stef_open_credit_review AFTER INSERT OR UPDATE OF cnpj, out_of_area ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION private.stef_open_credit_review();

-- 4. Pré-avaliação com os dados públicos da Receita -------------------------------------------
CREATE OR REPLACE FUNCTION private.stef_company_alerts(c jsonb, p_state text) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
declare a text[] := '{}'; v_open date; v_cnae text := lpad(coalesce(c ->> 'cnae_fiscal', ''), 7, '0'); v_months int;
begin
  if coalesce(c ->> 'descricao_situacao_cadastral', '') <> 'ATIVA' then
    a := a || format('Situação na Receita: %s', lower(coalesce(c ->> 'descricao_situacao_cadastral', 'não informada'))); end if;
  begin v_open := (c ->> 'data_inicio_atividade')::date; exception when others then v_open := null; end;
  if v_open is not null then
    v_months := extract(year from age(current_date, v_open))::int * 12 + extract(month from age(current_date, v_open))::int;
    if v_months < 12 then a := a || format('Empresa nova: aberta há %s', case v_months when 0 then 'menos de 1 mês' when 1 then '1 mês' else v_months || ' meses' end); end if;
  end if;
  -- Alimentação, hotelaria, indústria, atacado e varejo de alimentos.
  if v_cnae !~ '^(56|55|10|463|4711|4712|472)' then a := a || format('Atividade fora do ramo: %s', coalesce(c ->> 'cnae_fiscal_descricao', 'não informada')); end if;
  if nullif(btrim(p_state), '') is not null and upper(btrim(p_state)) <> coalesce(c ->> 'uf', '') then
    a := a || format('CNPJ é de %s/%s, diferente do lead', private.stef_city_case(c ->> 'municipio'), c ->> 'uf'); end if;
  return a;
end $$;

CREATE OR REPLACE FUNCTION private.stef_credit_lookup_tick() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare r record; h record; v_c jsonb; v_req bigint;
begin
  for r in select cr.*, k.address_state, k.address_city from public.credit_reviews cr join public.contacts k on k.id = cr.contact_id
    where cr.status = 'consultando' and cr.lookup_request_id is not null for update of cr skip locked
  loop
    select status_code, content into h from net._http_response where id = r.lookup_request_id;
    if not found and r.lookup_sent_at > now() - interval '3 minutes' then continue; end if;
    v_c := null;
    if found and h.status_code = 200 then
      begin v_c := h.content::jsonb; exception when others then v_c := null; end;
    end if;
    if v_c ? 'razao_social' then
      update public.credit_reviews set status = 'pendente',
        company = jsonb_build_object(
          'razao_social', v_c ->> 'razao_social', 'nome_fantasia', nullif(v_c ->> 'nome_fantasia', ''),
          'situacao', v_c ->> 'descricao_situacao_cadastral', 'abertura', v_c ->> 'data_inicio_atividade',
          'atividade', v_c ->> 'cnae_fiscal_descricao', 'capital_social', v_c -> 'capital_social', 'porte', v_c ->> 'porte',
          'natureza', v_c ->> 'natureza_juridica', 'cidade', private.stef_city_case(v_c ->> 'municipio'), 'uf', v_c ->> 'uf',
          'endereco', concat_ws(', ', nullif(concat_ws(' ', v_c ->> 'descricao_tipo_de_logradouro', v_c ->> 'logradouro'), ''), nullif(v_c ->> 'numero', ''), nullif(v_c ->> 'bairro', '')),
          'telefone', nullif(v_c ->> 'ddd_telefone_1', ''), 'email', nullif(v_c ->> 'email', ''),
          'socios', coalesce((select jsonb_agg(q ->> 'nome_socio') from jsonb_array_elements(case when jsonb_typeof(v_c -> 'qsa') = 'array' then v_c -> 'qsa' else '[]' end) q), '[]')),
        alerts = private.stef_company_alerts(v_c, r.address_state),
        contact_place = coalesce(contact_place, private.stef_city_case(v_c ->> 'municipio') || '/' || (v_c ->> 'uf'))
      where id = r.id;
      -- Lead do site costuma vir sem cidade: aproveita a da Receita.
      if nullif(btrim(r.address_state), '') is null then
        update public.contacts set address_state = v_c ->> 'uf',
          address_city = coalesce(nullif(btrim(address_city), ''), private.stef_city_case(v_c ->> 'municipio')) where id = r.contact_id;
      end if;
    elsif found and h.status_code = 404 then
      update public.credit_reviews set status = 'pendente', alerts = array['CNPJ não encontrado na Receita'] where id = r.id;
    elsif r.lookup_attempts >= 3 then
      update public.credit_reviews set status = 'pendente', alerts = array['Consulta à Receita indisponível: confira o CNPJ'] where id = r.id;
    else
      update public.credit_reviews set lookup_request_id = null where id = r.id;
    end if;
  end loop;

  -- Poucas por vez, para uma importação grande não sobrecarregar o serviço gratuito.
  for r in select id, cnpj from public.credit_reviews where status = 'consultando' and lookup_request_id is null
    order by created_at limit 15 for update skip locked
  loop
    select net.http_get('https://brasilapi.com.br/api/cnpj/v1/' || r.cnpj,
      headers => '{"User-Agent": "CRM-Stefanello/1.0", "Accept": "application/json"}'::jsonb, timeout_milliseconds => 20000) into v_req;
    update public.credit_reviews set lookup_request_id = v_req, lookup_sent_at = now(), lookup_attempts = lookup_attempts + 1 where id = r.id;
  end loop;
end $$;

-- 5. Resposta do Financeiro ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.stef_terms_up_to(p_max int) RETURNS int[]
LANGUAGE sql IMMUTABLE AS $$ select coalesce(array_agg(d order by d), '{}') from unnest(array[7,14,21,28]) d where d <= p_max $$;

CREATE OR REPLACE FUNCTION private.stef_apply_credit(p_review uuid, p_condition text, p_limit int, p_max_term int, p_notes text, p_by uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare r public.credit_reviews; v_cond public.credit_condition_type; v_note text := nullif(btrim(left(p_notes, 1000)), '');
begin
  select * into r from public.credit_reviews where id = p_review for update;
  if not found or r.status = 'substituida' then raise exception 'Esta avaliação não vale mais: o CNPJ do cliente mudou.'; end if;
  if p_condition is null or p_condition not in ('a_vista', 'credito_aprovado') then raise exception 'Escolha à vista ou com crédito.'; end if;
  v_cond := p_condition::public.credit_condition_type;
  if v_cond = 'credito_aprovado' then
    if coalesce(p_limit, 0) <= 0 then raise exception 'Informe o limite de crédito.'; end if;
    if p_max_term is null or p_max_term not in (7, 14, 21, 28) then raise exception 'Escolha o prazo máximo.'; end if;
  else p_limit := null; p_max_term := null; end if;

  update public.credit_reviews set status = 'respondida', condition = v_cond, credit_limit = p_limit, max_term_days = p_max_term,
    notes = v_note, answered_at = now(), answered_by = p_by where id = r.id;
  update public.contacts set credit_condition = v_cond, credit_limit = p_limit, credit_max_term_days = p_max_term, credit_evaluated_at = now() where id = r.contact_id;
  update public.deals d set credit_condition = v_cond, credit_limit = p_limit, payment_terms_days = private.stef_terms_up_to(p_max_term),
    credit_notes = coalesce(v_note, d.credit_notes), credit_evaluated_at = now(), credit_evaluated_by = p_by
  from public.boards b where b.id = d.board_id and b.board_key = 'main' and d.contact_id = r.contact_id and d.status = 'open';
  insert into public.contact_notes (tenant_id, contact_id, content, created_by)
  values (r.tenant_id, r.contact_id, case when v_cond = 'a_vista' then 'Crédito avaliado: só à vista.'
    else format('Crédito avaliado: R$ %s, prazo de até %s dias.', private.stef_brl(p_limit), p_max_term) end || coalesce(' ' || v_note, ''), p_by);
end $$;

-- Pelo link do e-mail, sem login. O código do link é a chave.
CREATE OR REPLACE FUNCTION public.get_credit_review(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
  select jsonb_build_object('status', r.status, 'cnpj', r.cnpj, 'name', r.contact_name, 'phone', r.contact_phone, 'email', r.contact_email,
    'place', r.contact_place, 'company', r.company, 'alerts', to_jsonb(r.alerts), 'condition', r.condition, 'limit', r.credit_limit, 'maxTerm', r.max_term_days)
  from private.credit_review_tokens t join public.credit_reviews r on r.id = t.review_id
  where t.token = p_token and length(p_token) = 48 and t.expires_at > now() and r.status <> 'substituida' $$;

CREATE OR REPLACE FUNCTION public.answer_credit_review(p_token text, p_condition text, p_limit int DEFAULT NULL, p_max_term int DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_id uuid; v_status text; v_tenant uuid;
begin
  select r.id, r.status, r.tenant_id into v_id, v_status, v_tenant from private.credit_review_tokens t join public.credit_reviews r on r.id = t.review_id
  where t.token = p_token and length(p_token) = 48 and t.expires_at > now() for update of r;
  if v_id is null then raise exception 'Link inválido ou vencido.'; end if;
  if v_status = 'respondida' then raise exception 'Este cliente já foi avaliado. Para mudar, use a tela Crédito no CRM.'; end if;
  perform private.stef_apply_credit(v_id, p_condition, p_limit, p_max_term, p_notes,
    (select finance_profile_id from public.tenant_commercial_settings where tenant_id = v_tenant));
end $$;

-- Pela tela Crédito do CRM; aqui dá para corrigir uma resposta já dada.
CREATE OR REPLACE FUNCTION public.answer_credit_review_crm(p_review_id uuid, p_condition text, p_limit int DEFAULT NULL, p_max_term int DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
begin
  if coalesce(private.stef_current_role(), '') not in ('admin', 'manager', 'finance')
     or not exists (select 1 from public.credit_reviews where id = p_review_id and tenant_id = private.get_active_tenant_id()) then
    raise exception 'Você não pode avaliar crédito.'; end if;
  perform private.stef_apply_credit(p_review_id, p_condition, p_limit, p_max_term, p_notes, auth.uid());
end $$;

CREATE OR REPLACE FUNCTION public.get_credit_review_token(p_review_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, private AS $$
begin
  if coalesce(private.stef_current_role(), '') not in ('admin', 'manager', 'finance') then raise exception 'Sem acesso ao link de avaliação.'; end if;
  return (select t.token from private.credit_review_tokens t join public.credit_reviews r on r.id = t.review_id
    where r.id = p_review_id and r.tenant_id = private.get_active_tenant_id() and r.status <> 'substituida' and t.expires_at > now());
end $$;

REVOKE ALL ON FUNCTION public.get_credit_review(text), public.answer_credit_review(text, text, int, int, text),
  public.answer_credit_review_crm(uuid, text, int, int, text), public.get_credit_review_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_credit_review(text), public.answer_credit_review(text, text, int, int, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.answer_credit_review_crm(uuid, text, int, int, text), public.get_credit_review_token(uuid) TO authenticated, service_role;

-- 6. Negócio e cliente sempre com a mesma condição -----------------------------------------------------
CREATE OR REPLACE FUNCTION private.stef_deal_credit_from_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare k public.contacts;
begin
  -- Quem vende não define crédito, nem ao criar o negócio.
  if private.stef_current_role() = 'agent' then
    new.credit_condition := null; new.credit_limit := null; new.payment_terms_days := '{}'; new.credit_evaluated_at := null; new.credit_evaluated_by := null;
  end if;
  if new.credit_condition is not null or new.contact_id is null
     or not exists (select 1 from public.boards where id = new.board_id and board_key = 'main') then return new; end if;
  select * into k from public.contacts where id = new.contact_id;
  if k.credit_condition is not null then
    new.credit_condition := k.credit_condition; new.credit_limit := k.credit_limit;
    new.payment_terms_days := private.stef_terms_up_to(k.credit_max_term_days); new.credit_evaluated_at := k.credit_evaluated_at;
  end if;
  return new;
end $$;
DROP TRIGGER IF EXISTS zy_stef_deal_credit_from_contact ON public.deals;
CREATE TRIGGER zy_stef_deal_credit_from_contact BEFORE INSERT ON public.deals
  FOR EACH ROW EXECUTE FUNCTION private.stef_deal_credit_from_contact();

CREATE OR REPLACE FUNCTION private.stef_guard_deal_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
begin
  -- Mudança feita por outra regra do banco (profundidade > 1) não é do vendedor.
  if pg_trigger_depth() = 1 and private.stef_current_role() = 'agent' then raise exception 'Só o Financeiro e a gestão definem o crédito do cliente.' using errcode = '42501'; end if;
  return new;
end $$;
DROP TRIGGER IF EXISTS zy_stef_guard_deal_credit ON public.deals;
CREATE TRIGGER zy_stef_guard_deal_credit BEFORE UPDATE OF credit_condition, credit_limit, payment_terms_days ON public.deals
  FOR EACH ROW WHEN (new.credit_condition IS DISTINCT FROM old.credit_condition OR new.credit_limit IS DISTINCT FROM old.credit_limit
    OR new.payment_terms_days IS DISTINCT FROM old.payment_terms_days)
  EXECUTE FUNCTION private.stef_guard_deal_credit();

CREATE OR REPLACE FUNCTION private.stef_guard_contact_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
begin
  -- Trocou o CNPJ: é outra empresa, a avaliação antiga não vale.
  if tg_op = 'UPDATE' and old.cnpj is not null and new.cnpj is distinct from old.cnpj then
    new.credit_condition := null; new.credit_limit := null; new.credit_max_term_days := null; new.credit_evaluated_at := null;
    return new;
  end if;
  if pg_trigger_depth() > 1 or coalesce(private.stef_current_role(), '') <> 'agent' then return new; end if;
  if tg_op = 'INSERT' then
    new.credit_condition := null; new.credit_limit := null; new.credit_max_term_days := null; new.credit_evaluated_at := null;
  elsif (new.credit_condition, new.credit_limit, new.credit_max_term_days) is distinct from (old.credit_condition, old.credit_limit, old.credit_max_term_days) then
    raise exception 'Só o Financeiro e a gestão definem o crédito do cliente.' using errcode = '42501';
  end if;
  return new;
end $$;
DROP TRIGGER IF EXISTS ab_stef_guard_contact_credit ON public.contacts;
CREATE TRIGGER ab_stef_guard_contact_credit BEFORE INSERT OR UPDATE OF cnpj, credit_condition, credit_limit, credit_max_term_days ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION private.stef_guard_contact_credit();

CREATE OR REPLACE FUNCTION private.stef_deal_credit_to_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_max int := (select max(d) from unnest(new.payment_terms_days) d where d in (7, 14, 21, 28));
begin
  if new.contact_id is null or new.credit_condition is null then return null; end if;
  update public.contacts set credit_condition = new.credit_condition,
    credit_limit = case when new.credit_condition = 'credito_aprovado' and new.credit_limit > 0 then new.credit_limit end,
    credit_max_term_days = case when new.credit_condition = 'credito_aprovado' then v_max end, credit_evaluated_at = coalesce(new.credit_evaluated_at, now())
  where id = new.contact_id;
  update public.credit_reviews set status = 'respondida', condition = new.credit_condition,
    credit_limit = case when new.credit_condition = 'credito_aprovado' then new.credit_limit end,
    max_term_days = case when new.credit_condition = 'credito_aprovado' then v_max end, answered_at = now(), answered_by = new.credit_evaluated_by
  where contact_id = new.contact_id and status in ('consultando', 'pendente');
  return null;
end $$;
DROP TRIGGER IF EXISTS zz_stef_deal_credit_to_contact ON public.deals;
CREATE TRIGGER zz_stef_deal_credit_to_contact AFTER UPDATE OF credit_condition, credit_limit, payment_terms_days ON public.deals
  FOR EACH ROW WHEN (new.credit_condition IS DISTINCT FROM old.credit_condition OR new.credit_limit IS DISTINCT FROM old.credit_limit
    OR new.payment_terms_days IS DISTINCT FROM old.payment_terms_days)
  EXECUTE FUNCTION private.stef_deal_credit_to_contact();

-- Tarefa de crédito só quando o cliente chega à etapa sem ter sido avaliado antes.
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

  if v_entered and v_stage_key = 'cadastro_credito' and new.credit_condition is null then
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

-- Ganho acima do limite aprovado também é barrado no banco.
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
    if v_stage_key = 'ganho' and new.credit_condition = 'credito_aprovado' and new.first_order_value > new.credit_limit then raise exception 'O pedido passa do limite de crédito liberado, de R$ %.', private.stef_brl(new.credit_limit) using errcode = '23514'; end if;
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

-- Aviso para quem atende, já com limite e prazo. Negócio novo que herda a condição não gera aviso.
CREATE OR REPLACE FUNCTION private.stef_credit_after() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_label text;
begin
  if tg_op = 'INSERT' or new.credit_condition is null or new.credit_condition is not distinct from old.credit_condition then return null; end if;
  update public.activities set completed_at = coalesce(completed_at, now()), updated_at = now() where deal_id = new.id and completed_at is null and metadata->>'kind' = 'credit_review';
  v_label := case new.credit_condition when 'a_vista' then 'só à vista'
    when 'credito_aprovado' then 'com crédito' || coalesce(' de R$ ' || private.stef_brl(new.credit_limit), '')
      || coalesce(', até ' || (select max(d) from unnest(new.payment_terms_days) d) || ' dias', '')
    else 'sem aprovação para compra' end;
  perform private.stef_task(new.tenant_id, new.id, new.contact_id, new.owner_id, 'Crédito avaliado: ' || v_label, now(), 'credit_evaluated');
  return null;
end $$;

-- 7. Agenda ------------------------------------------------------------------------------------------------
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'stefanello-credit-lookup';
SELECT cron.schedule('stefanello-credit-lookup', '* * * * *', 'select private.stef_credit_lookup_tick()');

-- 8. Quem já está no CRM -----------------------------------------------------------------------------------------
UPDATE public.contacts k SET credit_condition = d.credit_condition,
  credit_limit = CASE WHEN d.credit_condition = 'credito_aprovado' AND d.credit_limit > 0 THEN d.credit_limit END,
  credit_max_term_days = CASE WHEN d.credit_condition = 'credito_aprovado' THEN (SELECT max(x) FROM unnest(d.payment_terms_days) x WHERE x IN (7, 14, 21, 28)) END,
  credit_evaluated_at = d.credit_evaluated_at
FROM (SELECT DISTINCT ON (contact_id) * FROM public.deals WHERE credit_condition IS NOT NULL AND contact_id IS NOT NULL ORDER BY contact_id, credit_evaluated_at DESC NULLS LAST) d
WHERE d.contact_id = k.id AND k.credit_condition IS NULL;
UPDATE public.contacts k SET cnpj = k.cnpj WHERE k.cnpj IS NOT NULL AND k.credit_condition IS NULL
  AND EXISTS (SELECT 1 FROM public.deals d WHERE d.contact_id = k.id AND d.status = 'open');
