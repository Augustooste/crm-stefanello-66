import { formatMoney } from "@/lib/money";

/** Prazos que a empresa usa; o Financeiro escolhe o máximo e os menores valem junto. */
export const TERM_OPTIONS = [7, 14, 21, 28];

export const termsUpTo = (max: number | null) =>
  max == null ? [] : TERM_OPTIONS.filter((d) => d <= max);

export const maxTerm = (terms: number[] | null | undefined) =>
  terms?.length ? Math.max(...terms) : null;

export const cleanCnpj = (raw: string) => raw.replace(/[^\da-z]/gi, "").toUpperCase();

export const formatCnpj = (raw: string) =>
  cleanCnpj(raw).replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");

/** Confere os dois dígitos finais; aceita também o CNPJ com letras (mesma conta de private.stef_valid_cnpj). */
export function isValidCnpj(raw: string) {
  const c = cleanCnpj(raw);
  if (!/^[\dA-Z]{12}\d{2}$/.test(c) || /^(.)\1+$/.test(c)) return false;
  const weights = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return [12, 13].every((n) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += (c.charCodeAt(i) - 48) * weights[13 - n + i]!;
    const rest = sum % 11;
    return (rest < 2 ? 0 : 11 - rest) === Number(c[n]);
  });
}

export type ContactCredit = {
  cnpj?: string | null;
  credit_condition?: string | null;
  credit_limit?: number | null;
  credit_max_term_days?: number | null;
};

const whole = (value: number) => formatMoney(value).replace(/,00$/, "");

/** Frase curta da condição do cliente, para quem vai atender. */
export function creditSummary(c: ContactCredit): {
  label: string;
  variant: "success" | "warning" | "neutral" | "destructive" | "outline";
} {
  if (c.credit_condition === "a_vista") return { label: "Só à vista", variant: "neutral" };
  if (c.credit_condition === "credito_aprovado")
    return {
      label: [
        c.credit_limit ? `Crédito ${whole(c.credit_limit)}` : "Com crédito",
        c.credit_max_term_days && `até ${c.credit_max_term_days} dias`,
      ]
        .filter(Boolean)
        .join(", "),
      variant: "success",
    };
  if (c.credit_condition) return { label: "Sem aprovação", variant: "destructive" };
  return c.cnpj
    ? { label: "Crédito em análise", variant: "warning" }
    : { label: "Falta CNPJ", variant: "outline" };
}

/** "há 3 anos" / "há 5 meses" a partir da data de abertura (AAAA-MM-DD). */
export function companyAge(opened: string | null | undefined, today = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(opened ?? "");
  if (!m) return null;
  let months = (today.getFullYear() - Number(m[1])) * 12 + today.getMonth() + 1 - Number(m[2]);
  if (today.getDate() < Number(m[3])) months -= 1;
  if (months < 1) return "há menos de 1 mês";
  if (months < 12) return `há ${months} ${months === 1 ? "mês" : "meses"}`;
  const years = Math.floor(months / 12);
  return `há ${years} ${years === 1 ? "ano" : "anos"}`;
}

export type Company = {
  razao_social?: string | null;
  nome_fantasia?: string | null;
  situacao?: string | null;
  abertura?: string | null;
  atividade?: string | null;
  capital_social?: number | null;
  porte?: string | null;
  endereco?: string | null;
  cidade?: string | null;
  uf?: string | null;
  telefone?: string | null;
  socios?: string[] | null;
};

export type ReviewView = {
  cnpj: string;
  name: string;
  phone: string | null;
  email: string | null;
  place: string | null;
  company: Company | null;
  alerts: string[];
};
