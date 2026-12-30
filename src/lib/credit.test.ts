import { expect, it } from "vitest";
import { companyAge, creditSummary, formatCnpj, isValidCnpj, termsUpTo } from "./credit";

it("prazo máximo libera também os menores", () => {
  expect(termsUpTo(21)).toEqual([7, 14, 21]);
  expect(termsUpTo(14)).toEqual([7, 14]);
  expect(termsUpTo(null)).toEqual([]);
});

it("confere o CNPJ, inclusive o novo com letras", () => {
  expect(isValidCnpj("47.960.950/0001-21")).toBe(true);
  expect(isValidCnpj("47.960.950/0001-22")).toBe(false);
  expect(isValidCnpj("12.ABC.345/01DE-35")).toBe(true);
  expect(isValidCnpj("11111111111111")).toBe(false);
  expect(formatCnpj("47960950000121")).toBe("47.960.950/0001-21");
});

it("resume a condição para quem atende", () => {
  expect(creditSummary({}).label).toBe("Falta CNPJ");
  expect(creditSummary({ cnpj: "1" }).label).toBe("Crédito em análise");
  expect(creditSummary({ credit_condition: "a_vista" }).label).toBe("Só à vista");
  expect(
    creditSummary({
      credit_condition: "credito_aprovado",
      credit_limit: 5000,
      credit_max_term_days: 21,
    }).label,
  ).toBe("Crédito R$ 5.000, até 21 dias");
});

it("idade da empresa", () => {
  const today = new Date(2026, 11, 30);
  expect(companyAge("2023-12-31", today)).toBe("há 2 anos");
  expect(companyAge("2026-10-01", today)).toBe("há 2 meses");
  expect(companyAge(null, today)).toBeNull();
});
