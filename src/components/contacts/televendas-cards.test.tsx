import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { supabase } from "@/integrations/supabase/client";
import { renderWithQueryClient } from "@/test/render";
import { asFromMock, createQueryBuilder, ok } from "@/test/supabase-mock";
import type { ContactRow } from "./ContactFormDialog";
import { ContactHandoffCard } from "./ContactHandoffCard";
import { ContactPurchasesCard } from "./ContactPurchasesCard";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock("@/lib/api/session", () => ({
  useCurrentProfile: () => ({
    data: { id: "u1", tenant_id: "t1", name: "Viviane", role: "agent" },
  }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const contact = {
  id: "c1",
  tenant_id: "t1",
  name: "Pizzaria X",
  phone: "54999990000",
  products_interest: ["mussarela"],
  recurrence_days: 7,
  next_call_at: "2026-12-29",
} as ContactRow;

const tables: Record<string, unknown[]> = {};
const insert = vi.fn();

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ error: null });
  vi.mocked(supabase.rpc)
    .mockReset()
    .mockResolvedValue({ data: null, error: null } as never);
  vi.mocked(supabase.from).mockImplementation(
    asFromMock((table: string) =>
      Object.assign(createQueryBuilder(ok(tables[table] ?? [])), { insert }),
    ),
  );
});

describe("compras e recompra", () => {
  it("soma 1º pedido e recompras", async () => {
    tables.customer_orders = [500, 500, 500, 1000].map((value, i) => ({
      id: `o${i}`,
      ordered_at: `2026-12-${22 - i * 7 > 0 ? String(22 - i * 7).padStart(2, "0") : "01"}`,
      value,
      order_number: null,
      source: "manual",
    }));
    renderWithQueryClient(<ContactPurchasesCard contact={contact} readOnly={false} />);
    expect(await screen.findByText(/2\.500/)).toBeInTheDocument();
    expect(screen.getByText(/1\.500/)).toBeInTheDocument();
    expect(screen.getByText(/625/)).toBeInTheDocument();
  });

  it("exige o valor quando o cliente comprou e registra tudo junto", async () => {
    const user = userEvent.setup();
    tables.customer_orders = [];
    renderWithQueryClient(<ContactPurchasesCard contact={contact} readOnly={false} />);
    await user.click(screen.getByRole("button", { name: /Registrar contato/ }));
    await user.click(screen.getByRole("combobox", { name: "Resultado" }));
    await user.click(await screen.findByRole("option", { name: "Comprou" }));
    await user.click(screen.getByRole("button", { name: "Salvar contato" }));
    expect(supabase.rpc).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Valor do pedido (R$)"), "1.200,50");
    await user.click(screen.getByRole("button", { name: "Salvar contato" }));
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith(
        "register_customer_call",
        expect.objectContaining({ p_contact_id: "c1", p_result: "Comprou", p_order_value: 1200.5 }),
      ),
    );
  });
});

describe("vendedor externo", () => {
  it("registra a passagem e abre o WhatsApp do vendedor com a mensagem", async () => {
    const user = userEvent.setup();
    tables.lead_handoffs = [];
    tables.external_sellers = [{ id: "e1", name: "Adriano", phone: "54988880000", region: null }];
    const tab = { location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as never);
    renderWithQueryClient(<ContactHandoffCard contact={contact} readOnly={false} />);
    await user.click(screen.getByRole("button", { name: /Passar para vendedor/ }));
    expect(screen.getByRole("button", { name: /Registrar e abrir WhatsApp/ })).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: "Vendedor" }));
    await user.click(await screen.findByRole("option", { name: "Adriano" }));
    await user.click(screen.getByRole("button", { name: /Registrar e abrir WhatsApp/ }));
    await waitFor(() => expect(tab.location.href).toContain("https://wa.me/5554988880000?text="));
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        contact_id: "c1",
        external_seller_id: "e1",
        interest: "mussarela",
        message: expect.stringContaining("Pizzaria X"),
      }),
    );
  });

  it("fecha a aba e não abre o WhatsApp se o registro falhar", async () => {
    const user = userEvent.setup();
    insert.mockResolvedValue({ error: { message: "falhou" } });
    const tab = { location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as never);
    renderWithQueryClient(<ContactHandoffCard contact={contact} readOnly={false} />);
    await user.click(screen.getByRole("button", { name: /Passar para vendedor/ }));
    await user.click(screen.getByRole("combobox", { name: "Vendedor" }));
    await user.click(await screen.findByRole("option", { name: "Adriano" }));
    await user.click(screen.getByRole("button", { name: /Registrar e abrir WhatsApp/ }));
    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect(tab.location.href).toBe("");
  });
});
