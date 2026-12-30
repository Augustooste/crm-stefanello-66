import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { CreditAnswerForm, type CreditAnswer } from "@/components/credit/CreditAnswerForm";
import { supabase } from "@/integrations/supabase/client";
import { maxTerm, termsUpTo } from "@/lib/credit";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/money";

export type CreditCondition = "a_vista" | "credito_aprovado" | "sem_aprovacao";

export type DealCredit = {
  id: string;
  credit_condition: CreditCondition | null;
  credit_limit: number | null;
  payment_terms_days: number[];
  credit_notes: string | null;
  credit_evaluated_at: string | null;
};

// "sem_aprovacao" não é mais oferecida (à vista ou com crédito); fica só para avaliações antigas.
export const CREDIT_CONDITION_LABELS: Record<CreditCondition, string> = {
  a_vista: "Só à vista",
  credito_aprovado: "Com crédito",
  sem_aprovacao: "Sem aprovação",
};

export function DealCreditSection({ deal, canEdit }: { deal: DealCredit; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const term = maxTerm(deal.payment_terms_days);

  const save = useMutation({
    mutationFn: async (a: CreditAnswer) => {
      const { error } = await supabase
        .from("deals")
        .update({
          credit_condition: a.condition,
          credit_limit: a.limit,
          payment_terms_days: termsUpTo(a.maxTerm),
          credit_notes: a.notes || null,
        })
        .eq("id", deal.id);
      if (error) throw error;
    },
    onSuccess: () => {
      for (const key of ["deals", "dashboard", "pipeline-activities", "credit-reviews", "contact", "atendimento"])
        queryClient.invalidateQueries({ queryKey: [key] });
      toast.success("Crédito atualizado");
    },
    onError: (error: Error) => toast.error(error.message || "Não foi possível salvar o crédito"),
  });

  return (
    <section className="mt-4 space-y-3 border-t border-border pt-3" aria-label="Avaliação de crédito">
      <div>
        <h3 className="text-body font-semibold text-foreground">Crédito</h3>
        {!canEdit && <p className="text-caption text-muted-foreground">Somente leitura</p>}
      </div>
      {canEdit ? (
        <CreditAnswerForm
          key={`${deal.id}-${deal.credit_condition}-${deal.credit_limit}-${term}-${deal.credit_notes}`}
          initial={{
            condition:
              deal.credit_condition === "sem_aprovacao" ? undefined : (deal.credit_condition ?? undefined),
            limit: deal.credit_limit,
            maxTerm: term,
            notes: deal.credit_notes ?? "",
          }}
          pending={save.isPending}
          submitLabel="Salvar crédito"
          onSubmit={(a) => save.mutate(a)}
        />
      ) : (
        <dl className="space-y-2 text-caption">
          <div><dt className="text-muted-foreground">Condição</dt><dd>{deal.credit_condition ? CREDIT_CONDITION_LABELS[deal.credit_condition] : "Não avaliado"}</dd></div>
          <div><dt className="text-muted-foreground">Limite</dt><dd>{deal.credit_limit === null ? "—" : formatMoney(deal.credit_limit)}</dd></div>
          <div><dt className="text-muted-foreground">Prazo máximo</dt><dd>{term ? `${term} dias` : "—"}</dd></div>
          {deal.credit_notes && <div><dt className="text-muted-foreground">Observações</dt><dd>{deal.credit_notes}</dd></div>}
        </dl>
      )}
      {deal.credit_evaluated_at && (
        <p className="text-caption text-muted-foreground">Avaliado em {formatDate(deal.credit_evaluated_at)}</p>
      )}
    </section>
  );
}
