const two = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1500 -> "1.500,00"; null -> "". */
export const moneyText = (value: number | null | undefined) =>
  value == null ? "" : two.format(value);

/** 1500 -> "R$ 1.500,00". */
export const formatMoney = (value: number) => `R$ ${two.format(value)}`;

/** Texto digitado -> texto com pontos de milhar. O ponto digitado é ignorado: quem separa centavos é a vírgula. */
export function moneyTyping(raw: string, wholeReais = false) {
  const clean = raw.replace(/[^\d,]/g, "");
  const comma = clean.indexOf(",");
  const digits = (comma < 0 ? clean : clean.slice(0, comma)).replace(/^0+(?=\d)/, "").slice(0, 10);
  const whole = digits.replace(/\B(?=(\d{3})+$)/g, ".");
  if (comma < 0) return whole;
  const cents = clean.slice(comma).replace(/,/g, "").slice(0, 2);
  return `${whole || "0"},${wholeReais ? cents.replace(/[1-9]/g, "0") : cents}`;
}

/** Texto do campo -> número; vazio -> null. */
export function moneyValue(text: string): number | null {
  const plain = text.replace(/\./g, "").replace(",", ".");
  return /\d/.test(plain) ? Number(plain) : null;
}
