import { beforeEach, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { renderWithQueryClient } from "@/test/render";
import { asFromMock, createQueryBuilder, ok } from "@/test/supabase-mock";
import { ReturnSettingsTab } from "./ReturnSettingsTab";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn() } }));
vi.mock("@/lib/api/session", () => ({
  useCurrentProfile: () => ({ data: { id: "u1", tenant_id: "t1", role: "admin" } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const update = vi.fn();
beforeEach(() => {
  update.mockReset().mockReturnValue(createQueryBuilder(ok([{ tenant_id: "t1" }])));
  vi.mocked(supabase.from).mockImplementation(
    asFromMock(() =>
      Object.assign(
        createQueryBuilder(
          ok({
            lost_return_days: { sem_contato: 30 },
            handoff_followup_days: 10,
            sample_followup_days: 3,
            delivery_followup_days: 2,
            default_recurrence_days: 7,
          }),
        ),
        { update },
      ),
    ),
  );
});

it("carrega, muda e salva; motivo em branco não volta", async () => {
  const user = userEvent.setup();
  renderWithQueryClient(<ReturnSettingsTab />);
  const semContato = await screen.findByLabelText("Sem contato");
  expect(semContato).toHaveValue("30");
  await user.clear(semContato);
  await user.type(semContato, "20");
  await user.type(screen.getByLabelText("Preço"), "60");
  await user.click(screen.getByRole("button", { name: "Salvar prazos" }));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith({
      lost_return_days: { sem_contato: 20, preco: 60 },
      handoff_followup_days: 10,
      sample_followup_days: 3,
      delivery_followup_days: 2,
      default_recurrence_days: 7,
    }),
  );
});

it("recusa zero e lembrete em branco", async () => {
  const user = userEvent.setup();
  renderWithQueryClient(<ReturnSettingsTab />);
  await user.clear(await screen.findByLabelText("Depois da 1ª entrega"));
  await user.click(screen.getByRole("button", { name: "Salvar prazos" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(update).not.toHaveBeenCalled();
});
