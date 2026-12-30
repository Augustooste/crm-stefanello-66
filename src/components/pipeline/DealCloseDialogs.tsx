import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { MoneyInput } from "@/components/common/MoneyInput";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import type { Database } from "@/integrations/supabase/types";
import { PRODUCT_OPTIONS } from "@/lib/stefanello-contact";
import { isoDay } from "@/lib/televendas";

type DealsUpdate = Database["public"]["Tables"]["deals"]["Update"];
export type LostReasonCode = NonNullable<DealsUpdate["lost_reason_code"]>;

export const LOST_REASON_LABELS: Record<LostReasonCode, string> = {
  sem_contato: "Sem contato",
  preco: "Preço",
  ja_tem_fornecedor: "Já tem fornecedor",
  pedido_minimo: "Pedido mínimo",
  amostra_nao_aprovada: "Amostra não aprovada",
  credito_reprovado: "Crédito reprovado",
  sem_perfil: "Sem perfil",
  duplicado_invalido: "Duplicado ou inválido",
};

type ClosingDeal = { id: string; title: string; credit_condition: string | null };

/** Motivo que impede o Ganho por causa do crédito, ou null se está liberado. */
export function creditBlock(condition: string | null, hasCommercialCredit: boolean) {
  if (!condition)
    return "O crédito ainda não foi avaliado. A condição precisa ser preenchida na etapa Cadastro e crédito.";
  if (condition === "sem_aprovacao" && !hasCommercialCredit)
    return "O Financeiro não aprovou o crédito deste cliente. Para seguir, conceda crédito comercial ou peça uma nova avaliação.";
  return null;
}

export function WonDealDialog({
  deal,
  pending,
  onClose,
  onConfirm,
}: {
  deal: ClosingDeal;
  pending: boolean;
  onClose: () => void;
  onConfirm: (fields: DealsUpdate) => void;
}) {
  const [day, setDay] = useState(isoDay());
  const [value, setValue] = useState<number | null>(null);
  const [products, setProducts] = useState<string[]>([]);

  const needsGrant = deal.credit_condition === "sem_aprovacao";
  const grantQ = useQuery({
    queryKey: ["commercial-credit-grant", deal.id, "active"],
    enabled: needsGrant,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("commercial_credit_grants")
        .select("id")
        .eq("deal_id", deal.id)
        .eq("status", "ativo")
        .limit(1);
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  });
  const block =
    needsGrant && grantQ.isLoading ? null : creditBlock(deal.credit_condition, !!grantQ.data);
  const ready =
    !block &&
    !(needsGrant && grantQ.isLoading) &&
    !!day &&
    day <= isoDay() &&
    !!value &&
    products.length > 0;

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Marcar como ganho</DialogTitle>
          <DialogDescription>{deal.title}: informe o 1º pedido faturado.</DialogDescription>
        </DialogHeader>
        {block ? (
          <p role="alert" className="text-body text-destructive">
            {block}
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="won-day">Data do 1º pedido *</Label>
                <Input
                  id="won-day"
                  type="date"
                  max={isoDay()}
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="won-value">Valor (R$) *</Label>
                <MoneyInput id="won-value" value={value} onValueChange={setValue} />
              </div>
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-body font-medium">Produtos comprados *</legend>
              <div className="flex flex-wrap gap-3">
                {PRODUCT_OPTIONS.map((p) => (
                  <label key={p} className="flex cursor-pointer items-center gap-2 text-body">
                    <Checkbox
                      checked={products.includes(p)}
                      onCheckedChange={(v) =>
                        setProducts((cur) => (v ? [...cur, p] : cur.filter((x) => x !== p)))
                      }
                    />
                    <span className="first-letter:uppercase">{p}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-caption text-muted-foreground">
              O cliente entra na rotina de recompra do Atendimento.
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {block ? "Fechar" : "Cancelar"}
          </Button>
          {!block && (
            <Button
              disabled={!ready || pending}
              onClick={() =>
                onConfirm({
                  // Meio-dia local: não muda de dia ao converter para UTC.
                  first_order_at: new Date(`${day}T12:00:00`).toISOString(),
                  first_order_value: value,
                  first_order_mix: products,
                  lost_reason_code: null,
                })
              }
            >
              {pending ? "Salvando…" : "Marcar ganho"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LostDealDialog({
  deal,
  pending,
  onClose,
  onConfirm,
}: {
  deal: ClosingDeal;
  pending: boolean;
  onClose: () => void;
  onConfirm: (code: LostReasonCode, reason: string) => void;
}) {
  const [code, setCode] = useState<LostReasonCode | "">("");
  const [detail, setDetail] = useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Marcar como perdido</DialogTitle>
          <DialogDescription>{deal.title}: escolha o motivo da perda.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Motivo *</Label>
            <Select value={code} onValueChange={(v) => setCode(v as LostReasonCode)}>
              <SelectTrigger aria-label="Motivo da perda">
                <SelectValue placeholder="Selecione…" />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(LOST_REASON_LABELS).map(([v, label]) => (
                  <SelectItem key={v} value={v}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {code === "sem_contato" && (
              <p className="text-caption text-muted-foreground">
                O lead volta para nova tentativa em 75 dias.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lost-detail">Detalhe</Label>
            <Textarea
              id="lost-detail"
              rows={3}
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="Opcional. Ex.: paga R$ 2 a menos no quilo."
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="destructive"
            disabled={!code || pending}
            onClick={() =>
              code &&
              onConfirm(
                code,
                LOST_REASON_LABELS[code] + (detail.trim() ? `: ${detail.trim()}` : ""),
              )
            }
          >
            Marcar perdido
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
