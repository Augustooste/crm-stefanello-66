import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PhoneCall, Trash2 } from "lucide-react";

import { HighValueNotice, MoneyInput } from "@/components/common/MoneyInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import type { ContactRow } from "@/components/contacts/ContactFormDialog";
import { RegisterCallDialog } from "@/components/contacts/RegisterCallDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { formatMoney } from "@/lib/money";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";
import {
  RECURRENCE_OPTIONS,
  WEEKDAY_OPTIONS,
  formatDay,
  isoDay,
  nextCallDay,
  recurrenceLabel,
  stoppedBuying,
} from "@/lib/televendas";

const SOURCE_LABELS: Record<string, string> = {
  manual: "Lançado à mão",
  funil: "1º pedido do funil",
  cigam: "Cigam",
};

export function ContactPurchasesCard({
  contact,
  readOnly,
  isLead = false,
}: {
  contact: ContactRow;
  readOnly: boolean;
  isLead?: boolean;
}) {
  const qc = useQueryClient();
  const [day, setDay] = useState(isoDay());
  const [value, setValue] = useState<number | null>(null);
  const [calling, setCalling] = useState(false);

  const ordersQ = useQuery({
    queryKey: ["customer-orders", contact.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customer_orders")
        .select("id, ordered_at, value, order_number, source")
        .eq("contact_id", contact.id)
        .order("ordered_at", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const orders = ordersQ.data ?? [];
  const first = orders.at(-1);
  const total = orders.reduce((sum, o) => sum + Number(o.value), 0);
  const repeat = total - Number(first?.value ?? 0);
  const last = orders[0]?.ordered_at;

  const refresh = () => {
    for (const key of ["customer-orders", "contact", "atendimento"])
      qc.invalidateQueries({ queryKey: [key] });
  };
  const fail = (fallback: string) => (e: unknown) =>
    toast.error(userFacingErrorMessage(e, fallback));

  const add = useMutation({
    mutationFn: async () => {
      if (!value) throw new Error("Informe o valor do pedido.");
      if (!day || day > isoDay()) throw new Error("A data do pedido não pode ser futura.");
      const { error } = await supabase.from("customer_orders").insert({
        tenant_id: contact.tenant_id,
        contact_id: contact.id,
        ordered_at: day,
        value,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Pedido lançado");
      setValue(null);
      refresh();
    },
    onError: fail("Não foi possível lançar o pedido."),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase
        .from("customer_orders")
        .delete()
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Só quem lançou o pedido ou um gestor pode excluir.");
    },
    onSuccess: () => {
      toast.success("Pedido excluído");
      refresh();
    },
    onError: fail("Não foi possível excluir o pedido."),
  });

  const setRoutine = useMutation({
    mutationFn: async (change: { recurrence_days?: number; order_weekday?: number | null }) => {
      const days = change.recurrence_days ?? contact.recurrence_days;
      const weekday =
        change.order_weekday === undefined ? contact.order_weekday : change.order_weekday;
      const { error } = await supabase
        .from("contacts")
        .update({
          ...change,
          // Sem recorrência definida, o dia de pedido fica guardado e vale a partir do 1º pedido.
          ...(days != null && {
            next_call_at: days ? nextCallDay(isoDay(), days, weekday) : null,
          }),
        })
        .eq("id", contact.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Rotina de atendimento atualizada");
      refresh();
    },
    onError: fail("Não foi possível mudar a rotina."),
  });

  const known = RECURRENCE_OPTIONS.some((o) => o.value === String(contact.recurrence_days));

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 text-card-title">
          Compras e recompra
          {stoppedBuying(last, contact.recurrence_days ?? null) && (
            <StatusBadge variant="destructive">Parou de comprar</StatusBadge>
          )}
        </CardTitle>
        <Button size="sm" onClick={() => setCalling(true)} disabled={readOnly}>
          <PhoneCall className="mr-1 h-4 w-4" /> Registrar contato
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {ordersQ.isError ? (
          <p className="text-caption text-destructive">Não foi possível carregar os pedidos.</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
            <Stat label="1º pedido" value={first ? formatMoney(Number(first.value)) : "—"} />
            <Stat label="Recompras" value={orders.length > 1 ? formatMoney(repeat) : "—"} />
            <Stat label="Total comprado" value={first ? formatMoney(total) : "—"} strong />
            <Stat label="Pedidos" value={String(orders.length)} />
            <Stat label="Ticket médio" value={first ? formatMoney(total / orders.length) : "—"} />
            <Stat label="Última compra" value={formatDay(last)} />
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Recorrência</Label>
            <Select
              value={contact.recurrence_days == null ? "" : String(contact.recurrence_days)}
              onValueChange={(v) => setRoutine.mutate({ recurrence_days: Number(v) })}
              disabled={readOnly || setRoutine.isPending}
            >
              <SelectTrigger aria-label="Recorrência">
                <SelectValue placeholder="Padrão, a partir do 1º pedido" />
              </SelectTrigger>
              <SelectContent>
                {contact.recurrence_days != null && !known && (
                  <SelectItem value={String(contact.recurrence_days)}>
                    {recurrenceLabel(contact.recurrence_days)}
                  </SelectItem>
                )}
                {RECURRENCE_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Dia de pedido</Label>
            <Select
              value={String(contact.order_weekday ?? 0)}
              onValueChange={(v) => setRoutine.mutate({ order_weekday: Number(v) || null })}
              disabled={readOnly || setRoutine.isPending}
            >
              <SelectTrigger aria-label="Dia de pedido">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Qualquer dia</SelectItem>
                {WEEKDAY_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Stat label="Próximo contato" value={formatDay(contact.next_call_at)} />
        </div>
        {!readOnly && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="order-day">Data do pedido</Label>
              <Input
                id="order-day"
                type="date"
                max={isoDay()}
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="order-value">Valor (R$)</Label>
              <MoneyInput
                id="order-value"
                value={value}
                onValueChange={setValue}
                placeholder="500,00"
              />
              <HighValueNotice value={value} />
            </div>
            <Button type="submit" variant="outline" disabled={add.isPending}>
              Lançar pedido
            </Button>
          </form>
        )}
        {orders.length > 0 && (
          <ul className="max-h-64 divide-y divide-border overflow-y-auto">
            {orders.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2 text-body">
                <span className="w-24 text-muted-foreground">{formatDay(o.ordered_at)}</span>
                <span className="font-medium">{formatMoney(Number(o.value))}</span>
                <span className="text-caption text-muted-foreground">
                  {SOURCE_LABELS[o.source] ?? o.source}
                  {o.order_number ? ` nº ${o.order_number}` : ""}
                </span>
                {o.source !== "cigam" && <StatusBadge variant="warning">A conferir</StatusBadge>}
                {o.source === "manual" && !readOnly && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto"
                    aria-label={`Excluir pedido de ${formatDay(o.ordered_at)}`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(o.id)}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <RegisterCallDialog
        contact={contact}
        isLead={isLead}
        open={calling}
        onOpenChange={setCalling}
      />
    </Card>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className={strong ? "font-semibold text-foreground" : "text-body text-foreground"}>
        {value}
      </div>
    </div>
  );
}
