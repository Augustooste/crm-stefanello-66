-- O retorno sobre o vendedor externo passa de 7 para 10 dias, como avisa a mensagem enviada a ele.
CREATE OR REPLACE FUNCTION private.stef_handoff_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
declare v_seller text;
begin
  select name into v_seller from public.external_sellers where id = new.external_seller_id;
  insert into public.contact_notes (tenant_id, contact_id, content, created_by)
  values (new.tenant_id, new.contact_id,
    format('Passado para o vendedor externo %s. Motivo: %s.', v_seller, new.reason) || coalesce(' Interesse: ' || nullif(btrim(new.interest), '') || '.', ''), new.handed_off_by);
  perform private.stef_task(new.tenant_id, null, new.contact_id, new.handed_off_by,
    format('Confirmar se %s visitou o cliente', v_seller), now() + interval '10 days', 'external_visit_check');
  return null;
end $$;

-- O 1º pedido só vira compra do cliente quando o negócio é de fato marcado como Ganho.
CREATE OR REPLACE FUNCTION private.stef_first_order_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
begin
  if new.status is distinct from 'won' or new.contact_id is null or new.first_order_at is null or coalesce(new.first_order_value, 0) <= 0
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
