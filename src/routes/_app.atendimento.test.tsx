import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { supabase } from "@/integrations/supabase/client";
import { renderWithQueryClient } from "@/test/render";
import { asFromMock, createQueryBuilder, ok } from "@/test/supabase-mock";
import { addDays, isoDay } from "@/lib/televendas";
import { Route } from "./_app.atendimento";

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  const { routerOverrides } = await import("@/test/router-mocks");
  return { ...actual, ...routerOverrides() };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

const Page = Route.options.component!;
const today = isoDay();
const row = (id: string, name: string, extra: object) => ({
  id,
  name,
  phone: null,
  address_city: "Erechim",
  address_state: "RS",
  recurrence_days: null,
  order_weekday: null,
  next_call_at: null,
  out_of_area: false,
  deals: [],
  ...extra,
});

describe("tela de atendimento", () => {
  it("mostra leads e clientes juntos, cada um no seu dia, e filtra", async () => {
    const contacts = [
      row("1", "Lead sem data", {
        deals: [{ status: "open", stage: { name: "Lead novo" }, board: { board_key: "main" } }],
      }),
      row("2", "Cliente atrasado", { recurrence_days: 7, next_call_at: addDays(today, -3) }),
      row("3", "Cliente de hoje", { recurrence_days: 7, next_call_at: today }),
      row("4", "Lead perdido", {
        deals: [{ status: "lost", stage: null, board: { board_key: "main" } }],
      }),
    ];
    vi.mocked(supabase.from).mockImplementation(
      asFromMock((table: string) => {
        const b = createQueryBuilder(ok(table === "contacts" ? contacts : []));
        return Object.assign(b, { gt: vi.fn(() => b) });
      }),
    );
    const user = userEvent.setup();
    renderWithQueryClient(<Page />);

    const col = async (name: string) => within(await screen.findByRole("region", { name }));
    expect((await col("Sem data")).getByText("Lead sem data")).toBeInTheDocument();
    expect((await col("Sem data")).getByText("Lead novo")).toBeInTheDocument();
    expect((await col("Atrasados")).getByText("3 dias de atraso")).toBeInTheDocument();
    expect((await col("Hoje")).getByText("Cliente de hoje")).toBeInTheDocument();
    expect(screen.queryByText("Lead perdido")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Leads (1)" }));
    expect(screen.queryByText("Cliente de hoje")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Registrar" }));
    await user.click(screen.getByRole("combobox", { name: "Resultado" }));
    expect(await screen.findByRole("option", { name: "Fez cadastro" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Comprou" })).not.toBeInTheDocument();
  });
});
