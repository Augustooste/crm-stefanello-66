import { AlertTriangle } from "lucide-react";

import { companyAge, formatCnpj, type ReviewView } from "@/lib/credit";
import { formatMoney } from "@/lib/money";
import { formatDay } from "@/lib/televendas";

/** Pré-avaliação: o que o lead informou e o que a Receita mostra do CNPJ. */
export function CreditReviewSummary({ review }: { review: ReviewView }) {
  const c = review.company;
  const age = companyAge(c?.abertura);
  const rows: [string, string | null | undefined][] = [
    ["CNPJ", formatCnpj(review.cnpj)],
    ["Razão social", c?.razao_social],
    ["Situação", c?.situacao && c.situacao[0] + c.situacao.slice(1).toLowerCase()],
    ["Abertura", c?.abertura && `${formatDay(c.abertura)}${age ? ` (${age})` : ""}`],
    ["Atividade", c?.atividade],
    ["Capital social", c?.capital_social ? formatMoney(Number(c.capital_social)) : null],
    ["Porte", c?.porte],
    ["Endereço", c && [c.endereco, c.cidade && `${c.cidade}/${c.uf}`].filter(Boolean).join(", ")],
    ["Sócios", c?.socios?.join(", ")],
    ["Telefone", review.phone ?? c?.telefone],
    ["E-mail", review.email],
  ];
  return (
    <div className="space-y-3">
      {review.alerts.length > 0 ? (
        <ul className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-body text-foreground">
          {review.alerts.map((a) => (
            <li key={a} className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
              {a}
            </li>
          ))}
        </ul>
      ) : (
        c && (
          <p className="rounded-md border border-success/30 bg-success/10 p-3 text-body text-foreground">
            Nenhum alerta nos dados da Receita.
          </p>
        )
      )}
      {!c && review.alerts.length === 0 && (
        <p className="text-body text-muted-foreground">Buscando os dados na Receita…</p>
      )}
      <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5 text-body">
        {rows.map(
          ([label, value]) =>
            value && (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words text-foreground">{value}</dd>
              </div>
            ),
        )}
      </dl>
    </div>
  );
}
