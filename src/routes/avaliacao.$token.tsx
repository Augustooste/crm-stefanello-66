// Página aberta pelo link enviado ao Financeiro: sem login, uma avaliação por link.
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { CreditAnswerForm, type CreditAnswer } from "@/components/credit/CreditAnswerForm";
import { CreditReviewSummary } from "@/components/credit/CreditReviewSummary";
import { BrandMark } from "@/components/marketing/BrandMark";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { creditSummary, type ReviewView } from "@/lib/credit";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";

export const Route = createFileRoute("/avaliacao/$token")({
  ssr: false,
  component: CreditReviewPage,
  head: () => ({
    meta: [
      { title: "Avaliação de crédito — Laticínio Stefanello" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
});

type PublicReview = ReviewView & {
  status: string;
  condition: string | null;
  limit: number | null;
  maxTerm: number | null;
};

function CreditReviewPage() {
  const { token } = Route.useParams();
  const qc = useQueryClient();
  const key = ["credit-review", token];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_credit_review", { p_token: token });
      if (error) throw error;
      return data as unknown as PublicReview | null;
    },
    refetchInterval: (q) => (q.state.data?.status === "consultando" ? 15000 : false),
  });
  const answer = useMutation({
    mutationFn: async (a: CreditAnswer) => {
      const { error } = await supabase.rpc("answer_credit_review", {
        p_token: token,
        p_condition: a.condition,
        p_limit: a.limit ?? undefined,
        p_max_term: a.maxTerm ?? undefined,
        p_notes: a.notes || undefined,
      });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const r = query.data;

  return (
    <main className="min-h-screen bg-background px-4 py-6">
      <div className="mx-auto max-w-lg space-y-4">
        <BrandMark className="h-10" />
        {query.isLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : query.isError ? (
          <p role="alert" className="text-body">
            Não foi possível carregar. Confira a internet e abra o link de novo.
          </p>
        ) : !r ? (
          <p role="alert" className="text-body">
            Este link não vale mais. Peça um novo ao televendas.
          </p>
        ) : (
          <>
            <header>
              <h1 className="text-xl font-semibold text-foreground">{r.name}</h1>
              {r.place && <p className="text-body text-muted-foreground">{r.place}</p>}
            </header>
            {r.status === "respondida" ? (
              <div
                role="status"
                className="rounded-md border border-success/30 bg-success/10 p-4 text-foreground"
              >
                <p className="font-semibold">Avaliação registrada</p>
                <p className="text-body">
                  {
                    creditSummary({
                      credit_condition: r.condition,
                      credit_limit: r.limit,
                      credit_max_term_days: r.maxTerm,
                    }).label
                  }
                  . O vendedor já vê isso no CRM.
                </p>
              </div>
            ) : (
              <>
                <CreditReviewSummary review={r} />
                <section
                  aria-label="Sua resposta"
                  className="space-y-3 rounded-lg border border-border bg-surface p-4"
                >
                  <h2 className="font-semibold text-foreground">Como esse cliente pode comprar?</h2>
                  <CreditAnswerForm pending={answer.isPending} onSubmit={(a) => answer.mutate(a)} />
                  {answer.isError && (
                    <p role="alert" className="text-body text-destructive">
                      {userFacingErrorMessage(
                        answer.error,
                        "Não foi possível salvar. Tente de novo.",
                      )}
                    </p>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
