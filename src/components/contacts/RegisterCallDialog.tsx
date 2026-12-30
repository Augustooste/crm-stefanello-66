import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { HighValueNotice, MoneyInput } from "@/components/common/MoneyInput";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";
import { isoDay, nextCallDay, workday } from "@/lib/televendas";

const BOUGHT = "Comprou";
const CLIENT_RESULTS = [
  BOUGHT,
  "Não atendeu",
  "Pediu para ligar depois",
  "Ainda tem estoque",
  "Não quis comprar",
];
// O 1º pedido do lead é registrado ao marcar Ganho no Funil, que confere o crédito.
const LEAD_RESULTS = [
  "Respondeu, tem interesse",
  "Fez cadastro",
  "Não atendeu",
  "Pediu para ligar depois",
  "Não quis comprar",
];

export function RegisterCallDialog({
  contact,
  open,
  onOpenChange,
  isLead = false,
}: {
  contact: {
    id: string;
    name: string;
    recurrence_days?: number | null;
    order_weekday?: number | null;
  };
  isLead?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const today = isoDay();
  const suggested = isLead
    ? contact.order_weekday
      ? nextCallDay(today, 7, contact.order_weekday)
      : workday(today, 2)
    : nextCallDay(today, contact.recurrence_days || 7, contact.order_weekday);
  const [result, setResult] = useState("");
  const [value, setValue] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");

  useEffect(() => {
    if (!open) return;
    setResult("");
    setValue(null);
    setNote("");
    setNext(suggested);
  }, [open, suggested]);

  const save = useMutation({
    mutationFn: async () => {
      if (!result) throw new Error("Escolha o resultado do contato.");
      const orderValue = result === BOUGHT ? value : null;
      if (result === BOUGHT && !orderValue) throw new Error("Informe o valor do pedido.");
      if (!next) throw new Error("Marque o próximo contato.");
      const { error } = await supabase.rpc("register_customer_call", {
        p_contact_id: contact.id,
        p_result: result,
        p_note: note.trim() || undefined,
        p_next_call: next,
        p_order_value: orderValue ?? undefined,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Contato registrado");
      for (const key of [
        "atendimento",
        "customer-orders",
        "contact-deals",
        "contact",
        "contact-notes-feed",
      ])
        qc.invalidateQueries({ queryKey: [key] });
      onOpenChange(false);
    },
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível registrar o contato.")),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Registrar contato</DialogTitle>
          <DialogDescription>{contact.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label>Resultado</Label>
            <Select value={result} onValueChange={setResult}>
              <SelectTrigger aria-label="Resultado">
                <SelectValue placeholder="Selecione…" />
              </SelectTrigger>
              <SelectContent>
                {(isLead ? LEAD_RESULTS : CLIENT_RESULTS).map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {isLead && (
            <p className="text-caption text-muted-foreground">
              Se ele fez o 1º pedido, marque Ganho no Funil.
            </p>
          )}
          {result === BOUGHT && (
            <div className="space-y-1.5">
              <Label htmlFor="call-value">Valor do pedido (R$)</Label>
              <MoneyInput
                id="call-value"
                value={value}
                onValueChange={setValue}
                placeholder="500,00"
              />
              <HighValueNotice value={value} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="call-note">Anotação</Label>
            <Textarea
              id="call-note"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="call-next">Próximo contato</Label>
            <Input
              id="call-next"
              type="date"
              min={isoDay()}
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {[
                ["Amanhã", workday(today, 1)],
                ["Próxima segunda", nextCallDay(today, 7, 1)],
                ["+1 semana", workday(today, 7)],
                ["+15 dias", workday(today, 15)],
              ].map(([label, day]) => (
                <Button
                  key={label}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setNext(day)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? "Salvando…" : "Salvar contato"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
