import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Building2,
  Check,
  ChevronsUpDown,
  Plus,
  Upload,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import {
  uploadContactAvatar,
  removeContactAvatar,
  useContactAvatarUrl,
} from "@/lib/api/contact-avatar";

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
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cleanCnpj, isValidCnpj } from "@/lib/credit";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentProfile, useTenantProfiles } from "@/lib/api/session";
import { usePluginActive } from "@/lib/api/plugins";
import { cn } from "@/lib/utils";
import {
  CLIENT_ORIGIN_LABELS,
  LEAD_ORIGIN_LABELS,
  PRODUCT_OPTIONS,
  SEGMENT_LABELS,
  UF_OPTIONS,
  isServedUf,
  normalizeCity,
  type ClientOrigin,
  type CustomerSegment,
  type LeadOrigin,
} from "@/lib/stefanello-contact";
import { CompanyFormDialog, type CompanyRow } from "@/components/companies/CompanyFormDialog";

export type ContactRow = {
  id: string;
  tenant_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: string | null;
  tags: string[];
  notes: string | null;
  ai_paused: boolean;
  created_at: string;
  company_id?: string | null;
  status?: string | null;
  job_title?: string | null;
  department?: string | null;
  address_street?: string | null;
  address_city?: string | null;
  address_state?: string | null;
  address_zip?: string | null;
  address_country?: string | null;
  birthday?: string | null;
  website?: string | null;
  instagram?: string | null;
  linkedin?: string | null;
  description?: string | null;
  avatar_url?: string | null;
  owner_id?: string | null;
  cnpj?: string | null;
  credit_condition?: string | null;
  credit_limit?: number | null;
  credit_max_term_days?: number | null;
  erp_code?: string | null;
  recurrence_days?: number | null;
  next_call_at?: string | null;
  order_weekday?: number | null;
  lead_origin?: LeadOrigin | null;
  segment?: CustomerSegment | null;
  monthly_volume_kg?: number | null;
  current_supplier?: string | null;
  products_interest?: string[] | null;
  client_origin?: ClientOrigin | null;
  opened_by?: string | null;
  portfolio_owner_id?: string | null;
  follow_up_owner_id?: string | null;
  portfolio_transferred_at?: string | null;
  out_of_area?: boolean | null;
};

type CompanyOption = Pick<CompanyRow, "id" | "name">;
type StatusOption = { slug: string; label: string; color: string };

const suggestedTags = ["Quente", "Frio", "Indicação", "Site", "VIP"];

const baseSchema = z.object({
  name: z.string().min(1, "Nome é obrigatório"),
  phone: z.string().optional(),
  email: z.string().email("E-mail inválido").optional().or(z.literal("")),
  notes: z.string().optional(),
  status: z.string().optional(),
  job_title: z.string().optional(),
  department: z.string().optional(),
  address_street: z.string().optional(),
  address_city: z.string().optional(),
  address_state: z.string().optional(),
  address_zip: z.string().optional(),
  address_country: z.string().optional(),
  birthday: z.string().optional(),
  website: z.string().url("URL inválida").optional().or(z.literal("")),
  instagram: z.string().optional(),
  linkedin: z.string().url("URL inválida").optional().or(z.literal("")),
  description: z.string().optional(),
  cnpj: z
    .string()
    .refine(
      (v) => !v.trim() || isValidCnpj(v),
      "CNPJ inválido. Confira os números.",
    ),
  erp_code: z.string(),
  owner_id: z.string(),
  lead_origin: z.string(),
  segment: z.string(),
  monthly_volume_kg: z.string().regex(/^\d*$/, "Use só números inteiros"),
  current_supplier: z.string(),
  products_interest: z.array(z.string()),
  client_origin: z.string(),
  opened_by: z.string(),
  portfolio_owner_id: z.string(),
  follow_up_owner_id: z.string(),
  portfolio_transferred_at: z.string(),
});
type FormValues = z.infer<typeof baseSchema>;

const REQUIRED_FIELDS = {
  lead_origin: "Escolha a origem",
  segment: "Escolha o segmento",
  address_city: "Cidade é obrigatória",
  address_state: "Escolha a UF",
  monthly_volume_kg: "Informe o volume estimado",
  current_supplier: "Informe o fornecedor atual",
  products_interest: "Marque ao menos um produto",
  owner_id: "Escolha o responsável",
} as const;

const isBlank = (v: unknown) =>
  v == null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && v.length === 0);

/**
 * Contato novo exige todos os campos comerciais. Na edição, um campo que já
 * estava vazio (lead vindo do WhatsApp ou de CSV) não trava o salvamento, mas
 * um campo preenchido não pode ser apagado.
 */
const buildSchema = (contact: ContactRow | undefined, canAssign: boolean) =>
  baseSchema.superRefine((values, ctx) => {
    for (const [field, message] of Object.entries(REQUIRED_FIELDS)) {
      const key = field as keyof typeof REQUIRED_FIELDS;
      if (key === "owner_id" && !canAssign) continue;
      if (!isBlank(values[key]) || (contact && isBlank(contact[key]))) continue;
      ctx.addIssue({ code: "custom", path: [key], message });
    }
  });

const toDateInput = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const NONE = "__none__";

function SelectField({
  label,
  value,
  onChange,
  options,
  error,
  placeholder = "Selecione…",
  allowNone = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  error?: string;
  placeholder?: string;
  allowNone?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select
        value={value || (allowNone ? NONE : "")}
        onValueChange={(v) => onChange(v === NONE ? "" : v)}
      >
        <SelectTrigger aria-label={label.replace(" *", "")} aria-invalid={!!error}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {allowNone && <SelectItem value={NONE}>Ninguém</SelectItem>}
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && <p className="text-caption text-destructive">{error}</p>}
    </div>
  );
}

const toOptions = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export function ContactFormDialog({
  open,
  onOpenChange,
  contact,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  contact?: ContactRow;
}) {
  const { data: profile } = useCurrentProfile();
  const { data: tenantProfiles = [] } = useTenantProfiles();
  // Vendedor não escolhe responsável nem mexe na comissão: o lead que ele cria fica com ele.
  const canAssign = profile?.role === "admin" || profile?.role === "manager";
  const qc = useQueryClient();
  const companiesActive = usePluginActive("companies");
  const [tags, setTags] = useState<string[]>(contact?.tags ?? []);
  const [customTag, setCustomTag] = useState("");
  const [companyId, setCompanyId] = useState<string | null>(contact?.company_id ?? null);
  const [companyPopoverOpen, setCompanyPopoverOpen] = useState(false);
  const [companySearch, setCompanySearch] = useState("");
  const [openNewCompany, setOpenNewCompany] = useState(false);
  const [avatarPath, setAvatarPath] = useState<string | null>(contact?.avatar_url ?? null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editing = !!contact;
  const savedAvatarQuery = useContactAvatarUrl(
    !avatarRemoved && !avatarPreview ? avatarPath : null,
  );

  const companiesQuery = useQuery({
    queryKey: ["companies-lite", profile?.tenant_id],

    enabled: !!profile && companiesActive,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("crm_companies")
        .select("id, name")
        .is("deleted_at", null)
        .order("name");
      if (error) throw error;
      return (data ?? []) as CompanyOption[];
    },
  });
  const companies = companiesQuery.data ?? [];
  const selectedCompany = companies.find((c) => c.id === companyId) ?? null;

  const statusesQuery = useQuery({
    queryKey: ["contact-statuses", profile?.tenant_id],
    enabled: !!profile,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contact_statuses")
        .select("slug, label, color")
        .order("sort_order", { ascending: true });
      if (error) throw error;
      return (data ?? []) as StatusOption[];
    },
  });
  const statuses = statusesQuery.data ?? [];

  const routeCitiesQuery = useQuery({
    queryKey: ["route-cities", profile?.tenant_id],
    enabled: !!profile && open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("service_route_cities")
        .select("city, uf")
        .eq("active", true)
        .order("city");
      if (error) throw error;
      return (data ?? []) as { city: string; uf: string }[];
    },
  });
  const routeCities = routeCitiesQuery.data ?? [];

  const routingQuery = useQuery({
    queryKey: ["uf-routing", profile?.tenant_id],
    enabled: !!profile && open,
    queryFn: async () => {
      const { data, error } = await supabase.from("uf_routing_rules").select("uf, owner_id");
      if (error) throw error;
      return (data ?? []) as { uf: string; owner_id: string | null }[];
    },
  });

  const emptyDefaults: FormValues = {
    name: "",
    phone: "",
    email: "",
    notes: "",
    status: "lead",
    job_title: "",
    department: "",
    address_street: "",
    address_city: "",
    address_state: "",
    address_zip: "",
    address_country: "",
    birthday: "",
    website: "",
    instagram: "",
    linkedin: "",
    description: "",
    cnpj: "",
    erp_code: "",
    owner_id: "",
    lead_origin: "",
    segment: "",
    monthly_volume_kg: "",
    current_supplier: "",
    products_interest: [],
    client_origin: "",
    opened_by: "",
    portfolio_owner_id: "",
    follow_up_owner_id: "",
    portfolio_transferred_at: "",
  };
  const buildDefaults = (c?: ContactRow): FormValues => ({
    ...emptyDefaults,
    name: c?.name ?? "",
    phone: c?.phone ?? "",
    email: c?.email ?? "",
    notes: c?.notes ?? "",
    status: c?.status ?? "lead",
    job_title: c?.job_title ?? "",
    department: c?.department ?? "",
    address_street: c?.address_street ?? "",
    address_city: c?.address_city ?? "",
    address_state: c?.address_state?.trim().toUpperCase() ?? "",
    address_zip: c?.address_zip ?? "",
    address_country: c?.address_country ?? "",
    birthday: c?.birthday ?? "",
    website: c?.website ?? "",
    instagram: c?.instagram ?? "",
    linkedin: c?.linkedin ?? "",
    description: c?.description ?? "",
    cnpj: c?.cnpj ?? "",
    erp_code: c?.erp_code ?? "",
    owner_id: c?.owner_id ?? "",
    lead_origin: c?.lead_origin ?? "",
    segment: c?.segment ?? "",
    monthly_volume_kg: c?.monthly_volume_kg?.toString() ?? "",
    current_supplier: c?.current_supplier ?? "",
    products_interest: c?.products_interest ?? [],
    client_origin: c?.client_origin ?? "",
    opened_by: c?.opened_by ?? "",
    portfolio_owner_id: c?.portfolio_owner_id ?? "",
    follow_up_owner_id: c?.follow_up_owner_id ?? "",
    portfolio_transferred_at: toDateInput(c?.portfolio_transferred_at),
  });

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitted },
  } = useForm<FormValues>({
    resolver: zodResolver(buildSchema(contact, canAssign)),
    defaultValues: buildDefaults(contact),
  });

  useEffect(() => {
    if (open) {
      reset(buildDefaults(contact));
      setTags(contact?.tags ?? []);
      setCustomTag("");
      setCompanyId(contact?.company_id ?? null);
      setCompanySearch("");
      setAvatarPath(contact?.avatar_url ?? null);
      setAvatarFile(null);
      setAvatarPreview(null);
      setAvatarRemoved(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contact, reset]);

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreview(null);
      return;
    }
    const url = URL.createObjectURL(avatarFile);
    setAvatarPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [avatarFile]);

  const mutation = useMutation({
    mutationFn: async (data: FormValues) => {
      if (!profile) throw new Error("Sessão inválida");
      const payload = {
        name: data.name,
        phone: data.phone || null,
        email: data.email || null,
        notes: data.notes || null,
        tags,
        company_id: companyId,
        status: data.status || "lead",
        job_title: data.job_title || null,
        department: data.department || null,
        address_street: data.address_street || null,
        address_city: data.address_city || null,
        address_state: data.address_state || null,
        address_zip: data.address_zip || null,
        address_country: data.address_country || null,
        birthday: data.birthday || null,
        website: data.website || null,
        instagram: data.instagram || null,
        linkedin: data.linkedin || null,
        description: data.description || null,
        // Só letras e números: é a chave para cruzar com o Cigam.
        cnpj: cleanCnpj(data.cnpj) || null,
        erp_code: data.erp_code.trim() || null,
        lead_origin: (data.lead_origin || null) as LeadOrigin | null,
        // `source` acompanha a origem do funil; texto antigo só fica se não houver origem.
        source: data.lead_origin || contact?.source || null,
        segment: (data.segment || null) as CustomerSegment | null,
        monthly_volume_kg: data.monthly_volume_kg ? Number(data.monthly_volume_kg) : null,
        current_supplier: data.current_supplier.trim() || null,
        products_interest: data.products_interest,
        ...(canAssign ? { owner_id: data.owner_id || null } : {}),
      };
      const uf = data.address_state ?? "";

      // Comissão só na edição: na criação o banco define quem abriu e a origem do cliente.
      const ownerChanged = data.portfolio_owner_id !== (contact?.portfolio_owner_id ?? "");
      const dateChanged =
        data.portfolio_transferred_at !== toDateInput(contact?.portfolio_transferred_at);
      const commission = {
        client_origin: (data.client_origin || null) as ClientOrigin | null,
        opened_by: data.opened_by || null,
        portfolio_owner_id: data.portfolio_owner_id || null,
        follow_up_owner_id: data.follow_up_owner_id || null,
        ...(dateChanged
          ? {
              portfolio_transferred_at: data.portfolio_transferred_at
                ? new Date(`${data.portfolio_transferred_at}T12:00:00`).toISOString()
                : null,
            }
          : ownerChanged && contact?.portfolio_owner_id
            ? { portfolio_transferred_at: new Date().toISOString() }
            : {}),
      };

      let contactId = contact?.id ?? null;
      if (editing && contact) {
        const { error } = await supabase
          .from("contacts")
          .update({
            ...payload,
            ...(canAssign ? commission : {}),
            // UF corrigida para RS/SC tira o contato de "Fora da área".
            ...(contact.out_of_area && isServedUf(uf) && uf !== contact.address_state
              ? { out_of_area: false, out_of_area_at: null }
              : {}),
          })
          .eq("id", contact.id);
        if (error) throw error;
      } else {
        const { data: inserted, error } = await supabase
          .from("contacts")
          .insert({
            ...payload,
            tenant_id: profile.tenant_id,
            ...(isServedUf(uf)
              ? {}
              : { out_of_area: true, out_of_area_at: new Date().toISOString() }),
          })
          .select("id")
          .single();
        if (error) throw error;
        contactId = inserted.id;
      }

      // Handle avatar changes
      if (contactId) {
        if (avatarRemoved && avatarPath) {
          try {
            await removeContactAvatar(avatarPath);
          } catch {
            /* ignore missing */
          }
          await supabase.from("contacts").update({ avatar_url: null }).eq("id", contactId);
        }
        if (avatarFile) {
          const newPath = await uploadContactAvatar({
            tenantId: profile.tenant_id,
            contactId,
            file: avatarFile,
          });
          await supabase.from("contacts").update({ avatar_url: newPath }).eq("id", contactId);
        }
      }
    },

    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contacts"] });
      qc.invalidateQueries({ queryKey: ["contact", contact?.id] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      const oldCompanyId = contact?.company_id ?? null;
      const newCompanyId = companyId;
      if (oldCompanyId !== newCompanyId) {
        if (oldCompanyId) qc.invalidateQueries({ queryKey: ["company-contacts", oldCompanyId] });
        if (newCompanyId) qc.invalidateQueries({ queryKey: ["company-contacts", newCompanyId] });
        qc.invalidateQueries({ queryKey: ["company-deals"] });
      }
      toast.success(editing ? "Contato atualizado" : "Contato criado");
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message ?? "Erro ao salvar"),
  });

  const uf = watch("address_state") ?? "";
  const city = watch("address_city") ?? "";
  const products = watch("products_interest");
  const ownerId = watch("owner_id");
  const memberOptions = tenantProfiles.map((p) => ({ value: p.id, label: p.name }));
  const productOptions = Array.from(
    new Set<string>([...PRODUCT_OPTIONS, ...(contact?.products_interest ?? [])]),
  );
  // Valor antigo digitado à mão ("Rio Grande do Sul") continua visível em vez de sumir.
  const ufOptions = Array.from(
    new Set([
      ...UF_OPTIONS,
      ...(contact?.address_state ? [buildDefaults(contact).address_state!] : []),
    ]),
  ).map((v) => ({ value: v, label: v }));
  const cityOnRoute = routeCities.some(
    (c) => c.uf === uf && normalizeCity(c.city) === normalizeCity(city),
  );
  const setField = (field: keyof FormValues, value: string | string[]) =>
    setValue(field, value as never, { shouldDirty: true, shouldValidate: isSubmitted });
  const changeUf = (next: string) => {
    const routedOwner = (code: string) =>
      routingQuery.data?.find((r) => r.uf === code)?.owner_id ?? "";
    setField("address_state", next);
    // Sugere o responsável da UF sem passar por cima de uma escolha manual.
    if (!editing && canAssign && (!ownerId || ownerId === routedOwner(uf))) {
      setField("owner_id", routedOwner(next));
    }
  };
  const statusValue = watch("status");

  const addCustomTag = () => {
    const t = customTag.trim();
    if (t && !tags.includes(t)) setTags((p) => [...p, t]);
    setCustomTag("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Editar contato" : "Novo contato"}</DialogTitle>
          <DialogDescription>Preencha as informações do contato.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
          {/* Avatar */}
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-border bg-muted flex items-center justify-center">
              {avatarPreview ? (
                <img src={avatarPreview} alt="" className="h-full w-full object-cover" />
              ) : !avatarRemoved && savedAvatarQuery.data ? (
                <img src={savedAvatarQuery.data} alt="" className="h-full w-full object-cover" />
              ) : (
                <UserIcon className="h-7 w-7 text-muted-foreground" aria-hidden />
              )}
            </div>
            <div className="flex flex-col gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 5 * 1024 * 1024) {
                    toast.error("Imagem deve ter até 5 MB");
                    return;
                  }
                  setAvatarFile(f);
                  setAvatarRemoved(false);
                }}
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-4 w-4 mr-1.5" /> Enviar foto
                </Button>
                {(avatarPath || avatarFile) && !avatarRemoved && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setAvatarFile(null);
                      setAvatarRemoved(true);
                    }}
                  >
                    <Trash2 className="h-4 w-4 mr-1.5" /> Remover
                  </Button>
                )}
              </div>
              <p className="text-caption text-muted-foreground">JPG/PNG, até 5 MB.</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="name">Nome *</Label>
            <Input id="name" {...register("name")} aria-invalid={!!errors.name} />
            {errors.name && <p className="text-caption text-destructive">{errors.name.message}</p>}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="phone">Telefone</Label>
              <Input id="phone" {...register("phone")} placeholder="(11) 99999-0000" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email">E-mail</Label>
              <Input id="email" type="email" {...register("email")} aria-invalid={!!errors.email} />
              {errors.email && (
                <p className="text-caption text-destructive">{errors.email.message}</p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectField
              label="Origem *"
              value={watch("lead_origin")}
              onChange={(v) => setField("lead_origin", v)}
              options={toOptions(LEAD_ORIGIN_LABELS)}
              error={errors.lead_origin?.message}
            />
            <div className="space-y-1.5">
              <Label>Situação</Label>
              <Select value={statusValue ?? "lead"} onValueChange={(v) => setValue("status", v)}>
                <SelectTrigger aria-label="Situação">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statuses.map((s) => (
                    <SelectItem key={s.slug} value={s.slug}>
                      <span className="flex items-center gap-2">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: s.color }}
                        />
                        {s.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-4 rounded-md border border-border p-3">
            <div className="text-caption font-medium text-muted-foreground">Dados comerciais</div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_8rem]">
              <div className="space-y-1.5">
                <Label htmlFor="address_city">Cidade *</Label>
                <Input
                  id="address_city"
                  list="route-cities"
                  autoComplete="off"
                  {...register("address_city")}
                  aria-invalid={!!errors.address_city}
                />
                <datalist id="route-cities">
                  {routeCities
                    .filter((c) => !uf || c.uf === uf)
                    .map((c) => (
                      <option key={`${c.uf}-${c.city}`} value={c.city} />
                    ))}
                </datalist>
                {errors.address_city && (
                  <p className="text-caption text-destructive">{errors.address_city.message}</p>
                )}
              </div>
              <SelectField
                label="UF *"
                value={uf}
                onChange={changeUf}
                options={ufOptions}
                error={errors.address_state?.message}
                placeholder="UF"
              />
            </div>
            {uf && !isServedUf(uf) ? (
              <p className="text-caption text-destructive">
                {uf} não é atendido: o contato entra em Fora da área.
              </p>
            ) : uf && city.trim() && routeCitiesQuery.isSuccess ? (
              <p className="text-caption text-muted-foreground">
                {cityOnRoute ? "Cidade na rota." : "Cidade sem rota cadastrada."}
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cnpj">CNPJ</Label>
                <Input id="cnpj" {...register("cnpj")} aria-invalid={!!errors.cnpj} />
                {errors.cnpj ? (
                  <p className="text-caption text-destructive">{errors.cnpj.message}</p>
                ) : (
                  <p className="text-caption text-muted-foreground">
                    Com o CNPJ, a avaliação de crédito começa sozinha.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="erp_code">Código do cliente no Cigam</Label>
                <Input id="erp_code" {...register("erp_code")} />
              </div>
              <SelectField
                label="Segmento *"
                value={watch("segment")}
                onChange={(v) => setField("segment", v)}
                options={toOptions(SEGMENT_LABELS)}
                error={errors.segment?.message}
              />
              <div className="space-y-1.5">
                <Label htmlFor="monthly_volume_kg">Volume estimado por mês (kg) *</Label>
                <Input
                  id="monthly_volume_kg"
                  inputMode="numeric"
                  {...register("monthly_volume_kg")}
                  aria-invalid={!!errors.monthly_volume_kg}
                />
                {errors.monthly_volume_kg && (
                  <p className="text-caption text-destructive">
                    {errors.monthly_volume_kg.message}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="current_supplier">Fornecedor atual *</Label>
                <Input
                  id="current_supplier"
                  {...register("current_supplier")}
                  placeholder="Se não souber, escreva Não informado"
                  aria-invalid={!!errors.current_supplier}
                />
                {errors.current_supplier && (
                  <p className="text-caption text-destructive">{errors.current_supplier.message}</p>
                )}
              </div>
              {canAssign ? (
                <SelectField
                  label="Responsável *"
                  value={ownerId}
                  onChange={(v) => setField("owner_id", v)}
                  options={memberOptions}
                  error={errors.owner_id?.message}
                />
              ) : (
                <div className="space-y-1.5">
                  <Label>Responsável</Label>
                  <p className="py-2 text-body text-foreground">
                    {editing
                      ? (tenantProfiles.find((p) => p.id === contact?.owner_id)?.name ?? "—")
                      : (profile?.name ?? "Você")}
                  </p>
                </div>
              )}
            </div>
            {canAssign && !editing && (
              <p className="text-caption text-muted-foreground">
                Em RS e SC, o responsável vem da regra da UF. Ao abrir um negócio em Lead novo, essa
                regra vale de novo, mesmo que você escolha outra pessoa aqui.
              </p>
            )}
            <fieldset className="space-y-1.5">
              <legend className="text-body font-medium">Produtos de interesse *</legend>
              <div className="flex flex-wrap gap-3">
                {productOptions.map((p) => (
                  <label key={p} className="flex cursor-pointer items-center gap-2 text-body">
                    <Checkbox
                      checked={products.includes(p)}
                      onCheckedChange={(v) =>
                        setField(
                          "products_interest",
                          v ? [...products, p] : products.filter((x) => x !== p),
                        )
                      }
                    />
                    <span className="first-letter:uppercase">{p}</span>
                  </label>
                ))}
              </div>
              {errors.products_interest && (
                <p className="text-caption text-destructive">{errors.products_interest.message}</p>
              )}
            </fieldset>
          </div>

          {editing && canAssign && (
            <div className="space-y-4 rounded-md border border-border p-3">
              <div className="text-caption font-medium text-muted-foreground">Comissão</div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SelectField
                  label="Origem do cliente"
                  value={watch("client_origin")}
                  onChange={(v) => setField("client_origin", v)}
                  options={toOptions(CLIENT_ORIGIN_LABELS)}
                />
                <SelectField
                  label="Quem abriu"
                  value={watch("opened_by")}
                  onChange={(v) => setField("opened_by", v)}
                  options={memberOptions}
                  allowNone
                />
                <SelectField
                  label="Dono da carteira"
                  value={watch("portfolio_owner_id")}
                  onChange={(v) => setField("portfolio_owner_id", v)}
                  options={memberOptions}
                  allowNone
                />
                <SelectField
                  label="Acompanhamento"
                  value={watch("follow_up_owner_id")}
                  onChange={(v) => setField("follow_up_owner_id", v)}
                  options={memberOptions}
                  allowNone
                />
                <div className="space-y-1.5">
                  <Label htmlFor="portfolio_transferred_at">Data da transferência</Label>
                  <Input
                    id="portfolio_transferred_at"
                    type="date"
                    {...register("portfolio_transferred_at")}
                  />
                </div>
              </div>
              <p className="text-caption text-muted-foreground">
                Ao trocar o dono da carteira sem mudar a data, a transferência fica com a data de
                hoje.
              </p>
            </div>
          )}
          {companiesActive && (
            <div className="space-y-1.5">
              <Label htmlFor="company-combobox-trigger">Empresa</Label>
              <Popover open={companyPopoverOpen} onOpenChange={setCompanyPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="company-combobox-trigger"
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-label="Empresa"
                    aria-expanded={companyPopoverOpen}
                    className="w-full justify-between font-normal"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                      {selectedCompany?.name ?? "Sem empresa"}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                  <Command shouldFilter={false}>
                    <CommandInput
                      placeholder="Buscar empresa…"
                      value={companySearch}
                      onValueChange={setCompanySearch}
                    />
                    <CommandList>
                      <CommandEmpty>Nenhuma empresa encontrada.</CommandEmpty>
                      <CommandGroup>
                        <CommandItem
                          value="__none__"
                          onSelect={() => {
                            setCompanyId(null);
                            setCompanyPopoverOpen(false);
                          }}
                        >
                          <Check
                            className={cn(
                              "h-4 w-4",
                              companyId === null ? "opacity-100" : "opacity-0",
                            )}
                          />
                          Sem empresa
                        </CommandItem>
                        {companies
                          .filter((c) =>
                            c.name.toLowerCase().includes(companySearch.trim().toLowerCase()),
                          )
                          .map((c) => (
                            <CommandItem
                              key={c.id}
                              value={c.id}
                              onSelect={() => {
                                setCompanyId(c.id);
                                setCompanyPopoverOpen(false);
                              }}
                            >
                              <Check
                                className={cn(
                                  "h-4 w-4",
                                  companyId === c.id ? "opacity-100" : "opacity-0",
                                )}
                              />
                              {c.name}
                            </CommandItem>
                          ))}
                      </CommandGroup>
                      {companySearch.trim() && (
                        <CommandGroup>
                          <CommandItem
                            value="__create__"
                            onSelect={() => {
                              setCompanyPopoverOpen(false);
                              setOpenNewCompany(true);
                            }}
                          >
                            <Plus className="h-4 w-4" />
                            Criar empresa "{companySearch.trim()}"
                          </CommandItem>
                        </CommandGroup>
                      )}
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          )}

          <details
            className="rounded-md border border-border p-3"
            open={!!errors.website || !!errors.linkedin || undefined}
          >
            <summary className="cursor-pointer text-body font-medium">
              Mais informações (cargo, redes, endereço)
            </summary>
            <div className="mt-4 space-y-4">
              {/* Cargo & departamento */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="job_title">Cargo</Label>
                  <Input
                    id="job_title"
                    {...register("job_title")}
                    placeholder="Ex: Diretor Comercial"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="department">Departamento</Label>
                  <Input id="department" {...register("department")} placeholder="Ex: Vendas" />
                </div>
              </div>

              {/* Aniversário + site */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="birthday">Aniversário</Label>
                  <Input id="birthday" type="date" {...register("birthday")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="website">Site</Label>
                  <Input
                    id="website"
                    type="url"
                    {...register("website")}
                    placeholder="https://…"
                    aria-invalid={!!errors.website}
                  />
                  {errors.website && (
                    <p className="text-caption text-destructive">{errors.website.message}</p>
                  )}
                </div>
              </div>

              {/* Redes sociais */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="instagram">Instagram</Label>
                  <Input id="instagram" {...register("instagram")} placeholder="@usuario" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="linkedin">LinkedIn</Label>
                  <Input
                    id="linkedin"
                    type="url"
                    {...register("linkedin")}
                    placeholder="https://linkedin.com/in/…"
                    aria-invalid={!!errors.linkedin}
                  />
                  {errors.linkedin && (
                    <p className="text-caption text-destructive">{errors.linkedin.message}</p>
                  )}
                </div>
              </div>

              {/* Endereço */}
              <div className="space-y-3 rounded-md border border-border p-3">
                <div className="text-caption font-medium text-muted-foreground">Endereço</div>
                <div className="space-y-1.5">
                  <Label htmlFor="address_street">Rua / número</Label>
                  <Input id="address_street" {...register("address_street")} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="address_zip">CEP</Label>
                    <Input id="address_zip" {...register("address_zip")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="address_country">País</Label>
                    <Input
                      id="address_country"
                      {...register("address_country")}
                      placeholder="Brasil"
                    />
                  </div>
                </div>
              </div>
            </div>
          </details>

          {/* Descrição livre */}
          <div className="space-y-1.5">
            <Label htmlFor="description">Descrição</Label>
            <Textarea
              id="description"
              rows={3}
              {...register("description")}
              placeholder="Contexto do contato, preferências, histórico…"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Etiquetas</Label>
            <div className="flex flex-wrap gap-3 rounded-md border border-border p-3">
              {Array.from(new Set([...suggestedTags, ...tags])).map((t) => {
                const checked = tags.includes(t);
                return (
                  <label key={t} className="flex items-center gap-2 text-body cursor-pointer">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(v) =>
                        setTags((prev) => (v ? [...prev, t] : prev.filter((x) => x !== t)))
                      }
                    />
                    {t}
                  </label>
                );
              })}
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="Adicionar etiqueta…"
                value={customTag}
                onChange={(e) => setCustomTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomTag();
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addCustomTag}>
                Adicionar
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="notes">Notas</Label>
            <Textarea id="notes" rows={3} {...register("notes")} />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? "Salvando…" : editing ? "Salvar" : "Criar contato"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <CompanyFormDialog
        open={openNewCompany}
        onOpenChange={setOpenNewCompany}
        defaultName={companySearch.trim()}
        onCreated={(created) => {
          qc.invalidateQueries({ queryKey: ["companies-lite"] });
          qc.invalidateQueries({ queryKey: ["companies"] });
          setCompanyId(created.id);
          setCompanySearch("");
        }}
      />
    </Dialog>
  );
}
