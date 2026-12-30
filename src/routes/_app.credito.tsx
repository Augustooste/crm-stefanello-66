import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Link2 } from "lucide-react";

import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { CreditAnswerForm, type CreditAnswer } from "@/components/credit/CreditAnswerForm";
import { CreditReviewSummary } from "@/components/credit/CreditReviewSummary";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { useCurrentProfile } from "@/lib/api/session";
import { creditSummary, formatCnpj, type Company } from "@/lib/credit";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";

export const Route = createFileRoute("/_app/credito")({
  head: () => ({
    meta: [
      { title: "Crédito — Laticínio Stefanello" },
      { name: "description", content: "Clientes aguardando avaliação de crédito." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CreditoPage,
});

type Review = Tables<"credit_reviews">;
type Tab = "abertas" | "respondidas";

const when = new Intl.DateTimeFormat("pt-BR", {
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

function CreditoPage() {
  const { data: profile } = useCurrentProfile();
  const [tab, setTab] = useState<Tab>("abertas");
  const [openId, setOpenId] = useState<string | null>(null);
  const qc = useQueryClient();
  const allowed = !!profile && profile.role !== "agent";
  const query = useQuery({
    queryKey: ["credit-reviews", tab],
    enabled: allowed,
    refetchInterval: 60_000,
    queryFn: async () => {
      const base = supabase.from("credit_reviews").select("*");
      const { data, error } = await (
        tab === "abertas"
          ? base.in("status", ["consultando", "pendente"]).order("due_at").order("created_at")
          : base.in("status", ["respondida"]).order("answered_at", { ascending: false })
      ).limit(200);
      if (error) throw error;
      return (data ?? []) as Review[];
    },
  });
  const answer = useMutation({
    mutationFn: async ({ id, a }: { id: string; a: CreditAnswer }) => {
      const { error } = await supabase.rpc("answer_credit_review_crm", {
        p_review_id: id,
        p_condition: a.condition,
        p_limit: a.limit ?? undefined,
        p_max_term: a.maxTerm ?? undefined,
        p_notes: a.notes || undefined,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setOpenId(null);
      toast.success("Avaliação registrada. O vendedor já foi avisado no CRM.");
      for (const k of ["credit-reviews", "deals", "contact", "contacts", "atendimento"])
        qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível salvar.")),
  });
  const copyLink = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc("get_credit_review_token", { p_review_id: id });
      if (error) throw error;
      if (!data) throw new Error("Este link venceu.");
      await navigator.clipboard.writeText(`${window.location.origin}/avaliacao/${data}`);
    },
    onSuccess: () =>
      toast.success("Link copiado. Quem abrir pode definir o crédito deste cliente."),
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível copiar o link.")),
  });

  const rows = query.data ?? [];
  const current = rows.find((r) => r.id === openId);

  if (profile && !allowed)
    return (
      <div className="col-span-12">
        <EmptyState
          title="Área do Financeiro"
          description="A condição de cada cliente aparece no Atendimento e na ficha do contato."
        />
      </div>
    );

  return (
    <div className="col-span-12 flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Crédito"
        description="Todo lead com CNPJ entra aqui sozinho. Respostas às 10h e às 15h30."
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList>
          <TabsTrigger value="abertas">Para avaliar</TabsTrigger>
          <TabsTrigger value="respondidas">Respondidas</TabsTrigger>
        </TabsList>
      </Tabs>
      {query.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : query.isError ? (
        <EmptyState
          title="Não foi possível carregar"
          description="Tente novamente em instantes."
          actionLabel="Tentar novamente"
          onAction={() => query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={tab === "abertas" ? "Nenhum cliente para avaliar" : "Nenhuma avaliação ainda"}
          description="Quando um lead entrar com CNPJ, ele aparece aqui."
        />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => {
            const late = tab === "abertas" && new Date(r.due_at) < new Date();
            const company = r.company as Company | null;
            return (
              <li
                key={r.id}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-4"
              >
                <div className="min-w-0 flex-1 basis-72 space-y-1">
                  <p className="font-medium text-foreground">{r.contact_name}</p>
                  <p className="text-caption text-muted-foreground">
                    {[formatCnpj(r.cnpj), r.contact_place, company?.razao_social]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {tab === "abertas" && r.alerts.length > 0 && (
                    <p className="flex items-start gap-1.5 text-caption text-foreground">
                      <AlertTriangle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning"
                        aria-hidden
                      />
                      {r.alerts.join(" · ")}
                    </p>
                  )}
                </div>
                {tab === "abertas" ? (
                  <StatusBadge variant={late ? "destructive" : "warning"}>
                    {late ? "Atrasado, era até " : "Até "}
                    {when.format(new Date(r.due_at))}
                  </StatusBadge>
                ) : (
                  <StatusBadge {...badge(r)} />
                )}
                <div className="flex gap-2">
                  {tab === "abertas" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={copyLink.isPending}
                      onClick={() => copyLink.mutate(r.id)}
                    >
                      <Link2 className="h-4 w-4" /> Copiar link
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={tab === "abertas" ? "default" : "outline"}
                    onClick={() => setOpenId(r.id)}
                  >
                    {tab === "abertas" ? "Avaliar" : "Rever"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {current && (
        <Dialog open onOpenChange={(v) => !v && setOpenId(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{current.contact_name}</DialogTitle>
              <DialogDescription>
                {current.contact_place ?? "Como esse cliente pode comprar?"}
              </DialogDescription>
            </DialogHeader>
            <CreditReviewSummary
              review={{
                cnpj: current.cnpj,
                name: current.contact_name,
                phone: current.contact_phone,
                email: current.contact_email,
                place: current.contact_place,
                company: current.company as Company | null,
                alerts: current.alerts,
              }}
            />
            <CreditAnswerForm
              key={current.id}
              initial={{
                condition:
                  current.condition === "a_vista" || current.condition === "credito_aprovado"
                    ? current.condition
                    : undefined,
                limit: current.credit_limit,
                maxTerm: current.max_term_days,
                notes: current.notes ?? "",
              }}
              pending={answer.isPending}
              submitLabel={current.status === "respondida" ? "Salvar mudança" : "Salvar avaliação"}
              onSubmit={(a) => answer.mutate({ id: current.id, a })}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function badge(r: Review) {
  const s = creditSummary({
    credit_condition: r.condition,
    credit_limit: r.credit_limit,
    credit_max_term_days: r.max_term_days,
  });
  return { variant: s.variant, children: s.label };
}
