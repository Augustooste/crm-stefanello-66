import { originLabel, segmentLabel } from "@/lib/stefanello-contact";

export const RECURRENCE_OPTIONS = [
  { value: "7", label: "Semanal" },
  { value: "15", label: "Quinzenal" },
  { value: "21", label: "A cada 3 semanas" },
  { value: "30", label: "Mensal" },
  { value: "0", label: "Não rechamar" },
];

export const recurrenceLabel = (days: number | null | undefined) =>
  days == null
    ? "Começa no 1º pedido"
    : (RECURRENCE_OPTIONS.find((o) => o.value === String(days))?.label ?? `A cada ${days} dias`);

export const HANDOFF_REASONS = [
  "Pediu atendimento presencial",
  "Já é atendido pelo vendedor da região",
  "Quer conhecer os produtos",
  "Outro",
];

export const VISIT_LABELS: Record<string, string> = {
  pendente: "Visita pendente",
  visitou: "Visitou",
  nao_visitou: "Não visitou",
};

/** Data local no formato do banco (AAAA-MM-DD), sem passar por UTC. */
export function isoDay(date = new Date(), addDays = 0) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + addDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** AAAA-MM-DD -> DD/MM/AAAA. `new Date("2026-12-29")` cairia no dia anterior no Brasil. */
export const formatDay = (day: string | null | undefined) =>
  day ? day.slice(0, 10).split("-").reverse().join("/") : "—";

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Aceita "1.500", "1.500,50", "1500.50" e "R$ 500". Retorna null se não for um valor positivo. */
export function parseMoney(raw: string): number | null {
  let v = raw.replace(/[R$\s]/g, "");
  if (v.includes(",")) v = v.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return n > 0 ? n : null;
}

export function whatsappLink(phone: string | null | undefined, text?: string) {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length < 10) return null;
  const full = digits.length <= 11 ? `55${digits}` : digits;
  return `https://wa.me/${full}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export function buildHandoffMessage(input: {
  sellerName: string;
  userName: string;
  reason: string;
  interest: string;
  contact: {
    name: string;
    phone?: string | null;
    address_city?: string | null;
    address_state?: string | null;
    segment?: string | null;
    lead_origin?: string | null;
  };
}) {
  const { sellerName, userName, reason, interest, contact } = input;
  const first = (name: string) => name.trim().split(/\s+/)[0] ?? "";
  const place = [contact.address_city, contact.address_state].filter(Boolean).join("/");
  return [
    `Olá, ${first(sellerName)}! Aqui é ${first(userName)}, do televendas da Stefanello.`,
    "Estou te encaminhando um cliente da sua região:",
    "",
    `Cliente: ${contact.name}`,
    contact.phone && `Telefone: ${contact.phone}`,
    place && `Cidade: ${place}`,
    contact.segment && `Segmento: ${segmentLabel(contact.segment)}`,
    contact.lead_origin && `Origem: ${originLabel(contact.lead_origin)}`,
    interest.trim() && `Interesse: ${interest.trim()}`,
    `Motivo: ${reason}`,
    "",
    "Depois me avisa como foi a visita, por favor?",
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");
}

export type CallRow = {
  id: string;
  name: string;
  phone: string | null;
  address_city: string | null;
  address_state: string | null;
  recurrence_days: number | null;
  next_call_at: string;
};

export function groupCalls<T extends { next_call_at: string }>(rows: T[], today = isoDay()) {
  return {
    atrasados: rows.filter((r) => r.next_call_at < today),
    hoje: rows.filter((r) => r.next_call_at === today),
    proximos: rows.filter((r) => r.next_call_at > today),
  };
}

/** Dois ciclos sem pedido: um atraso isolado ainda é normal, dois já é sinal de perda. */
export const stoppedBuying = (
  lastOrderAt: string | null | undefined,
  recurrenceDays: number | null,
  today = isoDay(),
) => !!lastOrderAt && !!recurrenceDays && daysBetween(lastOrderAt, today) > recurrenceDays * 2;

export type SellerResult = {
  month: string | null;
  external_seller_id: string | null;
  seller_name: string | null;
  received: number | null;
  visited: number | null;
  bought: number | null;
  revenue: number | null;
};

export function summarizeSellers(rows: SellerResult[]) {
  const total = { received: 0, visited: 0, bought: 0, revenue: 0 };
  for (const r of rows) {
    total.received += r.received ?? 0;
    total.visited += r.visited ?? 0;
    total.bought += r.bought ?? 0;
    total.revenue += Number(r.revenue ?? 0);
  }
  return total;
}

export const percent = (part: number, whole: number) =>
  whole > 0
    ? `${((part / whole) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
    : "—";
