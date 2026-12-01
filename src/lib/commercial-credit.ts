// Regras de validação da alçada de crédito comercial (tela de Configurações).

export type AllowanceRow = {
  id: string;
  profile_id: string;
  budget_total: number;
  max_per_client: number;
  max_clients: number | null;
  release_after_days: number;
  release_requires_second_order: boolean;
  active: boolean;
};

export type AllowanceForm = {
  profileId: string;
  budgetTotal: string;
  maxPerClient: string;
  maxClients: string;
  releaseAfterDays: string;
  releaseRequiresSecondOrder: boolean;
  active: boolean;
};

/** Valida o formulário e devolve os valores prontos para gravar, ou a mensagem de erro. */
export function parseAllowanceForm(form: AllowanceForm):
  | { ok: true; value: Omit<AllowanceRow, "id"> }
  | { ok: false; error: string } {
  if (!form.profileId) return { ok: false, error: "Escolha a pessoa da equipe." };
  const budget = Number(form.budgetTotal);
  const perClient = Number(form.maxPerClient);
  const releaseDays = Number(form.releaseAfterDays);
  const maxClients = form.maxClients.trim() === "" ? null : Number(form.maxClients);
  if (!form.budgetTotal || !Number.isInteger(budget) || budget < 0) return { ok: false, error: "Informe o valor total da alçada." };
  if (!Number.isInteger(perClient) || perClient <= 0) return { ok: false, error: "O limite por cliente precisa ser maior que zero." };
  if (perClient > budget) return { ok: false, error: "O limite por cliente não pode ser maior que o total da alçada." };
  if (maxClients !== null && (!Number.isInteger(maxClients) || maxClients <= 0))
    return { ok: false, error: "A quantidade de clientes precisa ser maior que zero (ou deixe em branco para sem limite)." };
  if (!form.releaseAfterDays || !Number.isInteger(releaseDays) || releaseDays < 0) return { ok: false, error: "Informe em quantos dias o crédito volta ao saldo." };
  return {
    ok: true,
    value: {
      profile_id: form.profileId,
      budget_total: budget,
      max_per_client: perClient,
      max_clients: maxClients,
      release_after_days: releaseDays,
      release_requires_second_order: form.releaseRequiresSecondOrder,
      active: form.active,
    },
  };
}
