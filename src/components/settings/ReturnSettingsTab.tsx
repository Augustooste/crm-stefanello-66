import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import {
  RETURN_SETTINGS_KEY,
  useReturnSettings,
  type ReturnSettings,
} from "@/lib/api/return-settings";
import { useCurrentProfile } from "@/lib/api/session";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";
import { LOST_REASON_LABELS, type LostReasonCode } from "@/lib/lost-reasons";

const FOLLOWUPS = [
  [
    "default_recurrence_days",
    "Rechamar cliente que comprou",
    "Ciclo padrão. Na ficha dá para mudar por cliente.",
  ],
  [
    "handoff_followup_days",
    "Retorno sobre o vendedor externo",
    "Também aparece na mensagem enviada a ele.",
  ],
  [
    "sample_followup_days",
    "Depois de entregar a amostra",
    "Tarefa para saber o que o cliente achou.",
  ],
  ["delivery_followup_days", "Depois da 1ª entrega", "Tarefa para saber se chegou tudo certo."],
] as const;
type FollowupKey = (typeof FOLLOWUPS)[number][0];

// Duplicado ou inválido nunca volta: não é um cliente.
const REASONS = (Object.keys(LOST_REASON_LABELS) as LostReasonCode[]).filter(
  (code) => code !== "duplicado_invalido",
);

type Form = Record<FollowupKey | LostReasonCode, string>;

const toForm = (s: ReturnSettings): Form =>
  Object.fromEntries([
    ...FOLLOWUPS.map(([key]) => [key, String(s[key])]),
    ...REASONS.map((code) => [code, s.lost_return_days[code]?.toString() ?? ""]),
  ]) as Form;

export function parseReturnForm(form: Form): ReturnSettings {
  const days = (raw: string, label: string) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error(`${label}: use de 1 a 365 dias.`);
    return n;
  };
  return {
    ...(Object.fromEntries(
      FOLLOWUPS.map(([key, label]) => [key, days(form[key], label)]),
    ) as Record<FollowupKey, number>),
    lost_return_days: Object.fromEntries(
      REASONS.filter((code) => form[code].trim()).map((code) => [
        code,
        days(form[code], LOST_REASON_LABELS[code]),
      ]),
    ),
  };
}

export function ReturnSettingsTab() {
  const qc = useQueryClient();
  const { data: profile } = useCurrentProfile();
  const settingsQ = useReturnSettings();
  const [form, setForm] = useState<Form | null>(null);

  useEffect(() => {
    if (settingsQ.data) setForm(toForm(settingsQ.data));
  }, [settingsQ.data]);

  const save = useMutation({
    mutationFn: async (f: Form) => {
      const values = parseReturnForm(f);
      if (!profile) throw new Error("Sessão inválida.");
      const { data, error } = await supabase
        .from("tenant_commercial_settings")
        .update(values)
        .eq("tenant_id", profile.tenant_id)
        .select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw new Error("Só o administrador pode mudar os prazos.");
    },
    onSuccess: () => {
      toast.success("Prazos salvos");
      qc.invalidateQueries({ queryKey: [RETURN_SETTINGS_KEY] });
    },
    onError: (e) => toast.error(userFacingErrorMessage(e, "Não foi possível salvar os prazos.")),
  });

  if (settingsQ.isError)
    return <p className="text-caption text-destructive">Não foi possível carregar os prazos.</p>;
  if (!form) return <Skeleton className="h-64 w-full" />;

  const field = (key: keyof Form, label: string, hint?: string, placeholder?: string) => (
    <div key={key} className="flex items-center justify-between gap-4 py-3">
      <div>
        <Label htmlFor={`days-${key}`}>{label}</Label>
        {hint && <p className="text-caption text-muted-foreground">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Input
          id={`days-${key}`}
          className="w-28 text-right"
          inputMode="numeric"
          maxLength={3}
          placeholder={placeholder}
          value={form[key]}
          onChange={(e) => setForm({ ...form, [key]: e.target.value.replace(/\D/g, "") })}
        />
        <span className="text-caption text-muted-foreground">dias</span>
      </div>
    </div>
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(form);
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>Quando o lead perdido volta</CardTitle>
          <CardDescription>
            Passado o prazo, ele volta para Lead novo e aparece em Hoje no Atendimento. Em branco,
            não volta sozinho.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {REASONS.map((code) => field(code, LOST_REASON_LABELS[code], undefined, "Não volta"))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Quando falar de novo</CardTitle>
          <CardDescription>Prazos dos lembretes de acompanhamento.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {FOLLOWUPS.map(([key, label, hint]) => field(key, label, hint))}
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Salvando…" : "Salvar prazos"}
        </Button>
        <p className="text-caption text-muted-foreground">
          Vale daqui para frente; datas já marcadas não mudam.
        </p>
      </div>
    </form>
  );
}
