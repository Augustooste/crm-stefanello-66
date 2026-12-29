import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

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
import { isoDay, parseMoney } from "@/lib/televendas";

const BOUGHT = "Comprou";
const RESULTS = [
  BOUGHT,
  "Não atendeu",
  "Pediu para ligar depois",
  "Ainda tem estoque",
  "Não quis comprar",
];

export function RegisterCallDialog({
  contact,
  open,
  onOpenChange,
}: {
  contact: { id: string; name: string; recurrence_days?: number | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const cycle = contact.recurrence_days || 7;
  const [result, setResult] = useState("");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");

  useEffect(() => {
    if (!open) return;
    setResult("");
    setValue("");
    setNote("");
    setNext(isoDay(new Date(), cycle));
  }, [open, cycle]);

  const save = useMutation({
    mutationFn: async () => {
      if (!result) throw new Error("Escolha o resultado do contato.");
      const orderValue = result === BOUGHT ? parseMoney(value) : null;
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
      for (const key of ["recompra", "customer-orders", "contact", "contact-notes-feed"])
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
                {RESULTS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {result === BOUGHT && (
            <div className="space-y-1.5">
              <Label htmlFor="call-value">Valor do pedido (R$)</Label>
              <Input
                id="call-value"
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="500,00"
              />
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
                ["Amanhã", 1],
                ["+2 dias", 2],
                ["+1 semana", 7],
                ["+15 dias", 15],
              ].map(([label, days]) => (
                <Button
                  key={label}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setNext(isoDay(new Date(), days as number))}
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
