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
