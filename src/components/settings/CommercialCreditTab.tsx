import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { MoneyInput } from "@/components/common/MoneyInput";
import { formatMoney } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { formatCreditNumber } from "@/components/pipeline/DealCommercialCreditSection";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentProfile } from "@/lib/api/session";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";
import { parseAllowanceForm, type AllowanceForm, type AllowanceRow } from "@/lib/commercial-credit";

type UsageRow = { allowance_id: string | null; used_amount: number | null; available_amount: number | null; active_clients: number | null };
type Member = { id: string; name: string; role: string; disabled: boolean };

type ActiveGrant = {
  id: string;
  amount: number;
  status: string;
  granted_at: string;
  payment_terms_days: number[] | null;
  allowance_id: string;
  contact: { name: string | null } | null;
  granter: { name: string | null } | null;
};

const EMPTY_FORM: AllowanceForm = {
  profileId: "",
  budgetTotal: "5000",
  maxPerClient: "1000",
  maxClients: "10",
  releaseAfterDays: "60",
  releaseRequiresSecondOrder: true,
  active: true,
};

const digits = (v: string) => v.replace(/\D/g, "");

const STATUS_LABELS: Record<string, string> = { ativo: "Ativo", inadimplente: "Inadimplente" };

export function CommercialCreditTab() {
  const qc = useQueryClient();
  const { data: profile } = useCurrentProfile();
  const tenantId = profile?.tenant_id;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AllowanceForm>(EMPTY_FORM);

  const allowancesQ = useQuery({
    queryKey: ["commercial-credit-allowances", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const [allowances, usage] = await Promise.all([
        supabase
          .from("commercial_credit_allowances")
          .select("id, profile_id, budget_total, max_per_client, max_clients, release_after_days, release_requires_second_order, active")
          .order("created_at"),
        supabase.from("v_stef_credit_allowance_usage").select("allowance_id, used_amount, available_amount, active_clients"),
      ]);
      if (allowances.error) throw allowances.error;
      if (usage.error) throw usage.error;
      const byId = new Map((usage.data as UsageRow[]).map((u) => [u.allowance_id, u]));
      return (allowances.data as AllowanceRow[]).map((a) => ({ ...a, usage: byId.get(a.id) }));
    },
  });

  const membersQ = useQuery({
    queryKey: ["team-members", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_tenant_team");
      if (error) throw error;
      return (data ?? []) as Member[];
    },
  });

  const grantsQ = useQuery({
    queryKey: ["commercial-credit-active-grants", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("commercial_credit_grants")
        .select(
          "id, amount, status, granted_at, payment_terms_days, allowance_id, contact:contacts(name), granter:profiles!commercial_credit_grants_granted_by_fkey(name)",
        )
        .in("status", ["ativo", "inadimplente"])
        .order("granted_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as ActiveGrant[];
    },
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["commercial-credit-allowances"] });
    qc.invalidateQueries({ queryKey: ["commercial-credit-active-grants"] });
    qc.invalidateQueries({ queryKey: ["commercial-credit-allowance-me"] });
    qc.invalidateQueries({ queryKey: ["commercial-credit-grant"] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const parsed = parseAllowanceForm(form);
      if (!parsed.ok) throw new Error(parsed.error);
      if (editingId) {
        const { profile_id: _ignored, ...changes } = parsed.value;
        const { error } = await supabase.from("commercial_credit_allowances").update(changes).eq("id", editingId);
        if (error) throw error;
      } else {
        if (!tenantId) throw new Error("Empresa não identificada.");
        const { error } = await supabase.from("commercial_credit_allowances").insert({ ...parsed.value, tenant_id: tenantId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(editingId ? "Alçada atualizada" : "Alçada criada");
      setDialogOpen(false);
      refresh();
    },
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível salvar a alçada.")),
  });

  const updateGrant = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase.rpc("update_commercial_credit_grant", { p_grant_id: id, p_status: status, p_reason: null } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Crédito comercial atualizado");
      refresh();
    },
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível atualizar o crédito.")),
  });

  const members = (membersQ.data ?? []).filter((m) => !m.disabled);
  const memberName = (id: string) => membersQ.data?.find((m) => m.id === id)?.name ?? "—";
  const allowances = allowancesQ.data ?? [];
  const withAllowance = new Set(allowances.map((a) => a.profile_id));
  const availableMembers = members.filter((m) => !withAllowance.has(m.id));
  const allowanceOwner = (allowanceId: string) => {
    const a = allowances.find((x) => x.id === allowanceId);
    return a ? memberName(a.profile_id) : "—";
  };

  const openNew = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, profileId: availableMembers[0]?.id ?? "" });
    setDialogOpen(true);
  };

  const openEdit = (a: AllowanceRow) => {
    setEditingId(a.id);
    setForm({
      profileId: a.profile_id,
      budgetTotal: String(a.budget_total),
      maxPerClient: String(a.max_per_client),
      maxClients: a.max_clients == null ? "" : String(a.max_clients),
      releaseAfterDays: String(a.release_after_days),
      releaseRequiresSecondOrder: a.release_requires_second_order,
      active: a.active,
    });
    setDialogOpen(true);
  };

  const loading = allowancesQ.isLoading || membersQ.isLoading;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1.5">
            <CardTitle>Alçadas de crédito comercial</CardTitle>
            <CardDescription>
              Saldo que cada pessoa pode conceder a clientes avaliados pelo Financeiro como À vista ou Sem aprovação. O valor volta ao saldo quando o
              crédito é liberado ou cancelado.
            </CardDescription>
          </div>
          <Button size="sm" onClick={openNew} disabled={loading || availableMembers.length === 0}>
            <Plus className="mr-1.5 h-4 w-4" /> Nova alçada
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-24 w-full" />
          ) : allowancesQ.error ? (
            <p className="text-caption text-destructive">Não foi possível carregar as alçadas.</p>
          ) : allowances.length === 0 ? (
            <p className="text-caption text-muted-foreground">Nenhuma alçada cadastrada.</p>
          ) : (
            <ul className="divide-y divide-border">
              {allowances.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{memberName(a.profile_id)}</span>
                      {!a.active && <Badge variant="secondary">Inativa</Badge>}
                    </div>
                    <p className="text-caption text-muted-foreground">
                      Disponível {formatMoney(a.usage?.available_amount ?? a.budget_total)} de {formatMoney(a.budget_total)} · até{" "}
                      {formatMoney(a.max_per_client)} por cliente · {formatCreditNumber(a.usage?.active_clients ?? 0)} de{" "}
                      {a.max_clients == null ? "sem limite de" : formatCreditNumber(a.max_clients)} clientes
                    </p>
                    <p className="text-caption text-muted-foreground">
                      Volta ao saldo após {a.release_after_days} dias{a.release_requires_second_order ? " e 2º pedido registrado" : ""}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => openEdit(a)} aria-label={`Editar alçada de ${memberName(a.profile_id)}`}>
                    <Pencil className="mr-1.5 h-4 w-4" /> Editar
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Créditos comerciais em aberto</CardTitle>
          <CardDescription>Créditos ativos ou inadimplentes, que hoje descontam do saldo de alguma alçada.</CardDescription>
        </CardHeader>
        <CardContent>
          {grantsQ.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : (grantsQ.data ?? []).length === 0 ? (
            <p className="text-caption text-muted-foreground">Nenhum crédito comercial em aberto.</p>
          ) : (
            <ul className="divide-y divide-border">
              {(grantsQ.data ?? []).map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{g.contact?.name ?? "Cliente"}</span>
                      <Badge variant={g.status === "inadimplente" ? "destructive" : "secondary"}>{STATUS_LABELS[g.status] ?? g.status}</Badge>
                    </div>
                    <p className="text-caption text-muted-foreground">
                      {formatMoney(g.amount)} · prazo {(g.payment_terms_days ?? []).join("/") || "—"} dias · alçada de {allowanceOwner(g.allowance_id)} ·
                      concedido por {g.granter?.name ?? "—"} em {new Date(g.granted_at).toLocaleDateString("pt-BR")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={updateGrant.isPending} onClick={() => updateGrant.mutate({ id: g.id, status: "liberado" })}>
                      Liberar
                    </Button>
                    {g.status === "inadimplente" ? (
                      <Button size="sm" variant="outline" disabled={updateGrant.isPending} onClick={() => updateGrant.mutate({ id: g.id, status: "ativo" })}>
                        Voltar para ativo
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" disabled={updateGrant.isPending} onClick={() => updateGrant.mutate({ id: g.id, status: "inadimplente" })}>
                        Marcar inadimplente
                      </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={updateGrant.isPending} onClick={() => updateGrant.mutate({ id: g.id, status: "cancelado" })}>
                      Cancelar
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? `Alçada de ${memberName(form.profileId)}` : "Nova alçada de crédito comercial"}</DialogTitle>
            <DialogDescription>Valores em reais, sem centavos.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            {!editingId && (
              <div className="space-y-1.5">
                <Label htmlFor="cca-profile">Pessoa da equipe</Label>
                <Select value={form.profileId} onValueChange={(v) => setForm((f) => ({ ...f, profileId: v }))}>
                  <SelectTrigger id="cca-profile">
                    <SelectValue placeholder="Escolha" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableMembers.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="cca-budget">Total da alçada (R$)</Label>
                <MoneyInput id="cca-budget" wholeReais value={form.budgetTotal === "" ? null : Number(form.budgetTotal)} onValueChange={(v) => setForm((f) => ({ ...f, budgetTotal: v == null ? "" : String(v) }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cca-per-client">Máximo por cliente (R$)</Label>
                <MoneyInput id="cca-per-client" wholeReais value={form.maxPerClient === "" ? null : Number(form.maxPerClient)} onValueChange={(v) => setForm((f) => ({ ...f, maxPerClient: v == null ? "" : String(v) }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cca-max-clients">Clientes ao mesmo tempo</Label>
                <Input
                  id="cca-max-clients"
                  inputMode="numeric"
                  placeholder="Sem limite"
                  value={form.maxClients}
                  onChange={(e) => setForm((f) => ({ ...f, maxClients: digits(e.target.value) }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cca-release-days">Volta ao saldo após (dias)</Label>
                <Input
                  id="cca-release-days"
                  inputMode="numeric"
                  value={form.releaseAfterDays}
                  onChange={(e) => setForm((f) => ({ ...f, releaseAfterDays: digits(e.target.value) }))}
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="cca-second-order">Exigir 2º pedido registrado para liberar</Label>
              <Switch
                id="cca-second-order"
                checked={form.releaseRequiresSecondOrder}
                onCheckedChange={(v) => setForm((f) => ({ ...f, releaseRequiresSecondOrder: v }))}
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="cca-active">Alçada ativa</Label>
              <Switch id="cca-active" checked={form.active} onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button disabled={save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Salvando…" : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
