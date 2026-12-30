import { beforeEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { supabase } from "@/integrations/supabase/client";
import { renderWithQueryClient } from "@/test/render";
import { Route } from "./avaliacao.$token";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));

const Page = Route.options.component!;
const review = {
  status: "pendente",
  cnpj: "47960950000121",
  name: "Pizzaria Teste",
  phone: null,
  email: null,
  place: "Erechim/RS",
  company: { razao_social: "TESTE LTDA", situacao: "ATIVA", abertura: "2020-01-01" },
  alerts: ["Atividade fora do ramo: X"],
  condition: null,
  limit: null,
  maxTerm: null,
};

beforeEach(() => {
  vi.spyOn(Route, "useParams").mockReturnValue({ token: "abc" } as never);
});

it("só envia com limite e prazo máximo escolhidos", async () => {
  const rpc = vi.mocked(supabase.rpc);
  rpc.mockResolvedValue({ data: review, error: null } as never);
  const user = userEvent.setup();
  renderWithQueryClient(<Page />);

  expect(await screen.findByText("TESTE LTDA")).toBeInTheDocument();
  expect(screen.getByText("Atividade fora do ramo: X")).toBeInTheDocument();
  const send = screen.getByRole("button", { name: "Enviar resposta" });
  expect(send).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Com crédito" }));
  await user.click(screen.getByRole("button", { name: "5 mil" }));
  expect(send).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "21 dias" }));
  expect(screen.getByText(/7, 14, 21 dias, nunca mais que 21/)).toBeInTheDocument();
  await user.click(send);
  expect(rpc).toHaveBeenCalledWith("answer_credit_review", {
    p_token: "abc",
    p_condition: "credito_aprovado",
    p_limit: 5000,
    p_max_term: 21,
    p_notes: undefined,
  });
});

it("avisa quando o link não vale mais", async () => {
  vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
  renderWithQueryClient(<Page />);
  expect(await screen.findByText(/não vale mais/)).toBeInTheDocument();
});
