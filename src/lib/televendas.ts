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
  followupDays: number;
  contact: {
    name: string;
    phone?: string | null;
    address_city?: string | null;
    address_state?: string | null;
    segment?: string | null;
    lead_origin?: string | null;
  };
}) {
  const { sellerName, userName, reason, interest, followupDays, contact } = input;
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
    "",
    // Asteriscos = negrito no WhatsApp. O prazo é o mesmo da tarefa criada em private.stef_handoff_after.
    `*Em ${followupDays} ${followupDays === 1 ? "dia" : "dias"} vamos te chamar de novo para acompanhar o andamento desse atendimento.*`,
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");
}

export const WEEKDAY_OPTIONS = [
  { value: "1", label: "Segunda" },
  { value: "2", label: "Terça" },
  { value: "3", label: "Quarta" },
  { value: "4", label: "Quinta" },
  { value: "5", label: "Sexta" },
];

const localDate = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const isoWeekday = (day: string) => localDate(day).getDay() || 7;
export const addDays = (day: string, days: number) => isoDay(localDate(day), days);

/** Mesma regra de private.stef_next_call: ajusta ao dia de pedido sem voltar à data base. */
export function nextCallDay(base: string, days: number, weekday?: number | null) {
  const target = addDays(base, days);
  if (!weekday) return target;
  const back = addDays(target, -((isoWeekday(target) - weekday + 7) % 7));
  return back > base ? back : addDays(back, 7);
}

/** Primeiro dia útil a partir de `days` dias à frente. */
export function workday(base: string, days: number) {
  let day = addDays(base, days);
  while (isoWeekday(day) > 5) day = addDays(day, 1);
  return day;
}

export type BoardDeal = {
  status: string | null;
  stage: { name: string } | null;
  board: { board_key: string | null } | null;
};
export type BoardContact = {
  id: string;
  name: string;
  phone: string | null;
  address_city: string | null;
  address_state: string | null;
  recurrence_days: number | null;
  order_weekday: number | null;
  next_call_at: string | null;
  out_of_area: boolean | null;
  deals: BoardDeal[];
};
export type BoardKind = "lead" | "cliente";

/** null = não é trabalho do televendas agora (perdido, fora da área ou "não rechamar"). */
export function boardKind(c: BoardContact): BoardKind | null {
  if (c.recurrence_days) return "cliente";
  if (c.recurrence_days === 0) return c.next_call_at ? "cliente" : null;
  if (c.out_of_area) return null;
  if (c.deals.some((d) => d.status === "open" && d.board?.board_key === "main")) return "lead";
  if (c.deals.length === 0) return "lead";
  return c.deals.some((d) => d.status === "won") ? "cliente" : null;
}

export const openStage = (c: BoardContact) =>
  c.deals.find((d) => d.status === "open" && d.board?.board_key === "main")?.stage?.name ?? null;

export type BoardColumn = { key: string; title: string; day: string | null };

const DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

/** Sem data, Atrasados, Hoje e os próximos 5 dias úteis (fim de semana só se houver alguém). */
export function boardColumns(today: string, usedDays: Set<string> = new Set()): BoardColumn[] {
  const cols: BoardColumn[] = [
    { key: "sem-data", title: "Sem data", day: null },
    { key: "atrasados", title: "Atrasados", day: null },
    { key: today, title: "Hoje", day: today },
  ];
  for (let i = 1, work = 0; work < 5; i++) {
    const day = addDays(today, i);
    const weekend = isoWeekday(day) > 5;
    if (!weekend) work++;
    if (!weekend || usedDays.has(day))
      cols.push({
        key: day,
        title: `${DAY_NAMES[localDate(day).getDay()]} ${day.slice(8)}/${day.slice(5, 7)}`,
        day,
      });
  }
  return cols;
}

export const boardHorizon = (today: string) => boardColumns(today).at(-1)!.key;

export const columnKey = (nextCall: string | null, today: string) =>
  !nextCall ? "sem-data" : nextCall < today ? "atrasados" : nextCall;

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
