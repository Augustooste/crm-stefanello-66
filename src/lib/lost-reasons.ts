import type { Database } from "@/integrations/supabase/types";

export type LostReasonCode = Database["public"]["Enums"]["lost_reason_code_type"];

export const LOST_REASON_LABELS: Record<LostReasonCode, string> = {
  sem_contato: "Sem contato",
  preco: "Preço",
  ja_tem_fornecedor: "Já tem fornecedor",
  pedido_minimo: "Pedido mínimo",
  amostra_nao_aprovada: "Amostra não aprovada",
  credito_reprovado: "Não aceitou à vista",
  sem_perfil: "Sem perfil",
  duplicado_invalido: "Duplicado ou inválido",
};
