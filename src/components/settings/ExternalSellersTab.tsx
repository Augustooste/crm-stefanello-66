import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentProfile } from "@/lib/api/session";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";
import { whatsappLink } from "@/lib/televendas";

type Form = { id: string | null; name: string; phone: string; region: string; active: boolean };
const EMPTY: Form = { id: null, name: "", phone: "", region: "", active: true };

export function ExternalSellersTab() {
  const qc = useQueryClient();
  const { data: profile } = useCurrentProfile();
  const [form, setForm] = useState<Form | null>(null);

  const sellersQ = useQuery({
    queryKey: ["external-sellers", "all"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("external_sellers")
        .select("id, name, phone, region, active")
        .order("active", { ascending: false })
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const save = useMutation({
    mutationFn: async (f: Form) => {
      if (!f.name.trim()) throw new Error("Informe o nome do vendedor.");
      if (!whatsappLink(f.phone)) throw new Error("Informe o WhatsApp com DDD.");
      if (!profile) throw new Error("Sessão inválida.");
      const values = {
        name: f.name.trim(),
        phone: f.phone.trim(),
        region: f.region.trim() || null,
        active: f.active,
      };
      const { error } = f.id
        ? await supabase.from("external_sellers").update(values).eq("id", f.id)
        : await supabase
            .from("external_sellers")
            .insert({ ...values, tenant_id: profile.tenant_id });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Vendedor salvo");
      setForm(null);
      qc.invalidateQueries({ queryKey: ["external-sellers"] });
    },
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível salvar o vendedor.")),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Vendedores externos</CardTitle>
          <CardDescription>
            Quem recebe os clientes que pedem atendimento presencial. Eles não precisam de login.
          </CardDescription>
        </div>
        <Button size="sm" onClick={() => setForm(EMPTY)}>
          <Plus className="mr-1.5 h-4 w-4" /> Novo vendedor
        </Button>
      </CardHeader>
      <CardContent>
        {sellersQ.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : sellersQ.isError ? (
          <p className="text-caption text-destructive">Não foi possível carregar os vendedores.</p>
        ) : sellersQ.data?.length === 0 ? (
          <p className="text-caption text-muted-foreground">Nenhum vendedor cadastrado.</p>
        ) : (
          <ul className="divide-y divide-border">
            {sellersQ.data?.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <div className="flex items-center gap-2 font-medium text-foreground">
                    {s.name} {!s.active && <Badge variant="secondary">Inativo</Badge>}
                  </div>
                  <p className="text-caption text-muted-foreground">
                    {[s.phone, s.region].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Editar ${s.name}`}
                  onClick={() =>
                    setForm({
                      id: s.id,
                      name: s.name,
                      phone: s.phone ?? "",
                      region: s.region ?? "",
                      active: s.active,
                    })
                  }
                >
                  <Pencil className="mr-1.5 h-4 w-4" /> Editar
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <Dialog open={!!form} onOpenChange={(v) => !v && setForm(null)}>
        {form && (
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{form.id ? "Editar vendedor" : "Novo vendedor externo"}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="es-name">Nome</Label>
                <Input
                  id="es-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="es-phone">WhatsApp com DDD</Label>
                <Input
                  id="es-phone"
                  inputMode="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="(54) 99999-0000"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="es-region">Região ou cidades</Label>
                <Input
                  id="es-region"
                  value={form.region}
                  onChange={(e) => setForm({ ...form, region: e.target.value })}
                />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="es-active">Recebe novos clientes</Label>
                <Switch
                  id="es-active"
                  checked={form.active}
                  onCheckedChange={(active) => setForm({ ...form, active })}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setForm(null)}>
                Cancelar
              </Button>
              <Button onClick={() => save.mutate(form)} disabled={save.isPending}>
                Salvar
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Card>
  );
}
