import { useId, useState } from "react";

import { HighValueNotice, MoneyInput } from "@/components/common/MoneyInput";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TERM_OPTIONS } from "@/lib/credit";
import { cn } from "@/lib/utils";

export type CreditAnswer = {
  condition: "a_vista" | "credito_aprovado";
  limit: number | null;
  maxTerm: number | null;
  notes: string;
};

const LIMITS = [2000, 5000, 10000, 15000];

function Choice(props: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.on}
      onClick={props.onClick}
      className={cn(
        "min-h-11 whitespace-nowrap rounded-md border px-1 py-2 text-body font-medium transition-colors",
        props.on
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-surface text-foreground hover:bg-accent",
      )}
    >
      {props.children}
    </button>
  );
}

/** À vista ou com crédito (limite e prazo máximo). Usado no link do Financeiro, na fila e no Funil. */
export function CreditAnswerForm({
  initial,
  pending,
  submitLabel = "Enviar resposta",
  onSubmit,
}: {
  initial?: Partial<CreditAnswer>;
  pending: boolean;
  submitLabel?: string;
  onSubmit: (answer: CreditAnswer) => void;
}) {
  const id = useId();
  const [condition, setCondition] = useState(initial?.condition ?? null);
  const [limit, setLimit] = useState(initial?.limit ?? null);
  const [term, setTerm] = useState(initial?.maxTerm ?? null);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const credit = condition === "credito_aprovado";
  const ready = condition === "a_vista" || (credit && !!limit && !!term);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!condition || !ready) return;
        onSubmit({
          condition,
          limit: credit ? limit : null,
          maxTerm: credit ? term : null,
          notes: notes.trim(),
        });
      }}
    >
      <div role="group" aria-label="Condição" className="grid grid-cols-2 gap-2">
        <Choice on={condition === "a_vista"} onClick={() => setCondition("a_vista")}>
          Só à vista
        </Choice>
        <Choice on={credit} onClick={() => setCondition("credito_aprovado")}>
          Com crédito
        </Choice>
      </div>
      {credit && (
        <>
          <div className="space-y-2">
            <Label className="block" htmlFor={`${id}-limit`}>
              Limite de crédito (R$)
            </Label>
            <div className="grid grid-cols-4 gap-2">
              {LIMITS.map((v) => (
                <Choice key={v} on={limit === v} onClick={() => setLimit(v)}>
                  {v / 1000} mil
                </Choice>
              ))}
            </div>
            <MoneyInput id={`${id}-limit`} wholeReais value={limit} onValueChange={setLimit} />
            <HighValueNotice value={limit} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Prazo máximo</p>
            <div role="group" aria-label="Prazo máximo" className="grid grid-cols-4 gap-2">
              {TERM_OPTIONS.map((d) => (
                <Choice key={d} on={term === d} onClick={() => setTerm(d)}>
                  {d} dias
                </Choice>
              ))}
            </div>
            <p className="text-caption text-muted-foreground">
              {term && term > 7
                ? `O vendedor pode usar ${TERM_OPTIONS.filter((d) => d <= term).join(", ")} dias, nunca mais que ${term}.`
                : "O vendedor pode usar esse prazo ou um menor, nunca maior."}
            </p>
          </div>
        </>
      )}
      <div className="space-y-2">
        <Label className="block" htmlFor={`${id}-notes`}>
          Observação (opcional)
        </Label>
        <Textarea
          id={`${id}-notes`}
          rows={2}
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <Button type="submit" className="h-11 w-full" disabled={!ready || pending}>
        {pending ? "Salvando…" : submitLabel}
      </Button>
    </form>
  );
}
