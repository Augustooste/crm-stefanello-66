import type { Database } from "@/integrations/supabase/types";

type Enums = Database["public"]["Enums"];
export type LeadOrigin = Enums["lead_origin_type"];
export type CustomerSegment = Enums["customer_segment_type"];
export type ClientOrigin = Enums["client_origin_type"];

export const LEAD_ORIGIN_LABELS: Record<LeadOrigin, string> = {
  trafego_pago_site: "Tráfego pago / Site",
  whatsapp_instagram: "WhatsApp / Instagram",
  indicacao_prospeccao: "Indicação / Prospecção",
  eventos_chefs: "Eventos / Chefs",
};

export const SEGMENT_LABELS: Record<CustomerSegment, string> = {
  pizzaria: "Pizzaria",
  restaurante: "Restaurante",
  hamburgueria: "Hamburgueria",
  mercado: "Mercado",
  lanchonete: "Lanchonete",
  padaria: "Padaria",
  confeitaria: "Confeitaria",
  cozinha_industrial: "Cozinha industrial",
  distribuidor: "Distribuidor",
  outro: "Outro",
};

export const CLIENT_ORIGIN_LABELS: Record<ClientOrigin, string> = {
  lead_empresa: "Lead da empresa",
  prospeccao_propria: "Prospecção própria",
};

// Mesma grafia já gravada em contacts.products_interest.
export const PRODUCT_OPTIONS = [
  "mussarela",
  "requeijão",
  "cheddar",
  "provolone",
  "parmesão",
  "gorgonzola",
  "queijo coalho",
  "fior di latte",
  "presunto",
  "calabresa",
  "bacon",
  "salame",
] as const;

export const UF_OPTIONS =
  "RS SC PR AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI RJ RN RO RR SE SP TO".split(" ");

const SERVED_UFS = ["RS", "SC"];
export const isServedUf = (uf: string | null | undefined) =>
  SERVED_UFS.includes((uf ?? "").trim().toUpperCase());

/** Equivalente a private.stef_norm no banco (sem acento, minúsculo, espaços simples). */
export const normalizeCity = (city: string | null | undefined) =>
  (city ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** `source` guarda o código da origem nos leads do funil e texto livre nos demais. */
export function originLabel(origin: string | null | undefined, source?: string | null) {
  const key = origin || source;
  if (!key) return null;
  return LEAD_ORIGIN_LABELS[key as LeadOrigin] ?? key;
}

export const segmentLabel = (segment: string | null | undefined) =>
  segment ? (SEGMENT_LABELS[segment as CustomerSegment] ?? segment) : null;

export const formatKg = (kg: number | null | undefined) =>
  kg == null ? null : `${kg.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} kg`;
