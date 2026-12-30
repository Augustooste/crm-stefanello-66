import { expect, it } from "vitest";
import { creditBlock, orderCeiling } from "./DealCloseDialogs";

it("libera Ganho só com crédito avaliado, ou reprovado com crédito comercial ativo", () => {
  expect(creditBlock(null, false)).toMatch(/não foi avaliado/);
  expect(creditBlock("sem_aprovacao", false)).toMatch(/não aprovou/);
  expect(creditBlock("sem_aprovacao", true)).toBeNull();
  expect(creditBlock("a_vista", false)).toBeNull();
  expect(creditBlock("credito_aprovado", false)).toBeNull();
});

it("teto do pedido segue o limite aprovado ou o crédito comercial; à vista não tem teto", () => {
  expect(orderCeiling("credito_aprovado", 5000, null)).toBe(5000);
  expect(orderCeiling("credito_aprovado", 0, null)).toBe(0);
  expect(orderCeiling("credito_aprovado", null, null)).toBeNull();
  expect(orderCeiling("sem_aprovacao", null, 800)).toBe(800);
  expect(orderCeiling("a_vista", 5000, null)).toBeNull();
});
