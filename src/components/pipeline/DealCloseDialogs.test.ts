import { expect, it } from "vitest";
import { creditBlock } from "./DealCloseDialogs";

it("libera Ganho só com crédito avaliado, ou reprovado com crédito comercial ativo", () => {
  expect(creditBlock(null, false)).toMatch(/não foi avaliado/);
  expect(creditBlock("sem_aprovacao", false)).toMatch(/não aprovou/);
  expect(creditBlock("sem_aprovacao", true)).toBeNull();
  expect(creditBlock("a_vista", false)).toBeNull();
  expect(creditBlock("credito_aprovado", false)).toBeNull();
});
