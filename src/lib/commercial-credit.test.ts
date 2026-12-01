import { describe, expect, it } from "vitest";

import { parseAllowanceForm, type AllowanceForm } from "@/lib/commercial-credit";

const base: AllowanceForm = {
  profileId: "p1",
  budgetTotal: "5000",
  maxPerClient: "1000",
  maxClients: "10",
  releaseAfterDays: "60",
  releaseRequiresSecondOrder: true,
  active: true,
};

describe("parseAllowanceForm", () => {
  it("converte o formulário em valores numéricos", () => {
    expect(parseAllowanceForm(base)).toEqual({
      ok: true,
      value: {
        profile_id: "p1",
        budget_total: 5000,
        max_per_client: 1000,
        max_clients: 10,
        release_after_days: 60,
        release_requires_second_order: true,
        active: true,
      },
    });
  });

  it("aceita quantidade de clientes em branco como sem limite", () => {
    const r = parseAllowanceForm({ ...base, maxClients: "" });
    expect(r.ok && r.value.max_clients).toBeNull();
  });

  it("recusa limite por cliente maior que o total", () => {
    expect(parseAllowanceForm({ ...base, maxPerClient: "6000" })).toMatchObject({ ok: false });
  });

  it("recusa sem pessoa, limite zero ou campos vazios", () => {
    expect(parseAllowanceForm({ ...base, profileId: "" })).toMatchObject({ ok: false });
    expect(parseAllowanceForm({ ...base, maxPerClient: "0" })).toMatchObject({ ok: false });
    expect(parseAllowanceForm({ ...base, maxClients: "0" })).toMatchObject({ ok: false });
    expect(parseAllowanceForm({ ...base, budgetTotal: "" })).toMatchObject({ ok: false });
    expect(parseAllowanceForm({ ...base, releaseAfterDays: "" })).toMatchObject({ ok: false });
  });
});
