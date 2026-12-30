import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MessageCircle, UserRoundCheck } from "lucide-react";

import type { ContactRow } from "@/components/contacts/ContactFormDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useCurrentProfile } from "@/lib/api/session";
import { useReturnSettings } from "@/lib/api/return-settings";
import { formatDate } from "@/lib/format";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";
import { HANDOFF_REASONS, VISIT_LABELS, buildHandoffMessage, whatsappLink } from "@/lib/televendas";

type Seller = { id: string; name: string; phone: string | null; region: string | null };
type Handoff = {
  id: string;
  reason: string;
  interest: string | null;
  message: string | null;
  visit_status: string;
  handed_off_at: string;
  seller: { name: string; phone: string | null } | null;
};

export function ContactHandoffCard({
  contact,
  readOnly,
}: {
  contact: ContactRow;
  readOnly: boolean;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  const handoffsQ = useQuery({
    queryKey: ["lead-handoffs", contact.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("lead_handoffs")
        .select(
          "id, reason, interest, message, visit_status, handed_off_at, seller:external_sellers(name, phone)",
        )
        .eq("contact_id", contact.id)
        .order("handed_off_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Handoff[];
    },
  });
  const handoffs = handoffsQ.data ?? [];

  const setVisit = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase
        .from("lead_handoffs")
        .update({ visit_status: status })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Visita atualizada");
      qc.invalidateQueries({ queryKey: ["lead-handoffs"] });
      qc.invalidateQueries({ queryKey: ["seller-results"] });
    },
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível atualizar a visita.")),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-card-title">Vendedor externo</CardTitle>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)} disabled={readOnly}>
          <UserRoundCheck className="mr-1 h-4 w-4" /> Passar para vendedor
        </Button>
      </CardHeader>
      <CardContent>
        {handoffsQ.isError ? (
          <p className="text-caption text-destructive">Não foi possível carregar as passagens.</p>
        ) : handoffs.length === 0 ? (
          <p className="text-caption text-muted-foreground">
            Este cliente ainda não foi passado para um vendedor externo.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {handoffs.map((h) => {
              const link = whatsappLink(h.seller?.phone, h.message ?? undefined);
              return (
                <li key={h.id} className="flex flex-wrap items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-foreground">
                      {h.seller?.name ?? "Vendedor"}
                    </div>
                    <div className="text-caption text-muted-foreground">
                      {formatDate(h.handed_off_at)} · {h.reason}
                      {h.interest ? ` · ${h.interest}` : ""}
                    </div>
                  </div>
                  <Select
                    value={h.visit_status}
                    onValueChange={(status) => setVisit.mutate({ id: h.id, status })}
                    disabled={readOnly || setVisit.isPending}
                  >
                    <SelectTrigger
                      className="w-40"
                      aria-label={`Visita de ${h.seller?.name ?? "vendedor"}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(VISIT_LABELS).map(([v, l]) => (
                        <SelectItem key={v} value={v}>
                          {l}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {link && (
                    <Button size="sm" variant="ghost" asChild>
                      <a href={link} target="_blank" rel="noreferrer noopener">
                        <MessageCircle className="mr-1 h-4 w-4" /> Abrir WhatsApp
                      </a>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      {open && <HandoffDialog contact={contact} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function HandoffDialog({ contact, onClose }: { contact: ContactRow; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: profile } = useCurrentProfile();
  const { data: settings } = useReturnSettings();
  const [sellerId, setSellerId] = useState("");
  const [reason, setReason] = useState(HANDOFF_REASONS[0]);
  const [interest, setInterest] = useState((contact.products_interest ?? []).join(", "));
  // null = texto automático; ao editar à mão, a mensagem para de se atualizar sozinha.
  const [custom, setCustom] = useState<string | null>(null);

  const sellersQ = useQuery({
    queryKey: ["external-sellers", "active"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("external_sellers")
        .select("id, name, phone, region")
        .eq("active", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as Seller[];
    },
  });
  const sellers = sellersQ.data ?? [];
  const seller = sellers.find((s) => s.id === sellerId);
  const message =
    custom ??
    (seller
      ? buildHandoffMessage({
          sellerName: seller.name,
          userName: profile?.name ?? "",
          reason,
          interest,
          followupDays: settings?.handoff_followup_days ?? 10,
          contact,
        })
      : "");
  const link = whatsappLink(seller?.phone, message);

  const save = useMutation({
    mutationFn: async () => {
      if (!seller) throw new Error("Escolha o vendedor.");
      const { error } = await supabase.from("lead_handoffs").insert({
        tenant_id: contact.tenant_id,
        contact_id: contact.id,
        external_seller_id: seller.id,
        reason,
        interest: interest.trim() || null,
        message: message.trim() || null,
      });
      if (error) throw error;
    },
  });

  const submit = (openWhatsapp: boolean) => {
    // A aba abre já no clique; depois do salvamento o navegador a bloquearia como pop-up.
    const tab = openWhatsapp && link ? window.open("", "_blank") : null;
    save.mutate(undefined, {
      onSuccess: () => {
        if (tab && link) tab.location.href = link;
        toast.success(`Passado para ${seller?.name}`);
        for (const key of [
          "lead-handoffs",
          "seller-results",
          "contact-notes-feed",
          "contact-activities",
        ])
          qc.invalidateQueries({ queryKey: [key] });
        onClose();
      },
      onError: (e) => {
        tab?.close();
        toast.error(userFacingErrorMessage(e, "Não foi possível passar o cliente."));
      },
    });
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Passar para vendedor externo</DialogTitle>
          <DialogDescription>{contact.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label>Vendedor</Label>
            <Select value={sellerId} onValueChange={setSellerId}>
              <SelectTrigger aria-label="Vendedor">
                <SelectValue placeholder="Selecione…" />
              </SelectTrigger>
              <SelectContent>
                {sellers.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                    {s.region ? ` · ${s.region}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {sellersQ.isSuccess && sellers.length === 0 && (
              <p className="text-caption text-destructive">
                Nenhum vendedor cadastrado. Cadastre em Configurações &gt; Vendedores externos.
              </p>
            )}
            {seller && !link && (
              <p className="text-caption text-destructive">
                {seller.name} está sem telefone válido no cadastro: o WhatsApp não vai abrir.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Motivo</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger aria-label="Motivo">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HANDOFF_REASONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="handoff-interest">Produto de interesse</Label>
            <Input
              id="handoff-interest"
              value={interest}
              onChange={(e) => setInterest(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="handoff-message">Mensagem para o vendedor</Label>
            <Textarea
              id="handoff-message"
              rows={10}
              value={message}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="Escolha o vendedor para montar a mensagem."
            />
            <p className="text-caption text-muted-foreground">
              O WhatsApp abre com o texto pronto; falta só tocar em enviar.
            </p>
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => submit(false)}
            disabled={!seller || save.isPending}
          >
            Só registrar
          </Button>
          <Button onClick={() => submit(true)} disabled={!seller || !link || save.isPending}>
            <MessageCircle className="mr-1 h-4 w-4" /> Registrar e abrir WhatsApp
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
