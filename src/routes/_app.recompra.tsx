import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, PhoneCall } from "lucide-react";

import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { RegisterCallDialog } from "@/components/contacts/RegisterCallDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { formatBRL } from "@/lib/format";
import {
  daysBetween,
  formatDay,
  groupCalls,
  isoDay,
  percent,
  recurrenceLabel,
  stoppedBuying,
  summarizeSellers,
  whatsappLink,
  type CallRow,
  type SellerResult,
} from "@/lib/televendas";

export const Route = createFileRoute("/_app/recompra")({
  head: () => ({
    meta: [
      { title: "Recompra — Laticínio Stefanello" },
      {
        name: "description",
        content: "Clientes para rechamar e resultado dos vendedores externos.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RecompraPage,
});

type Purchase = {
  contact_id: string | null;
  orders_count: number | null;
  total_value: number | null;
  last_order_at: string | null;
};
type Row = CallRow & { purchase?: Purchase };

function RecompraPage() {
  return (
    <div className="col-span-12 flex flex-col gap-4">
      <PageHeader
        title="Recompra"
        description="Clientes para rechamar e resultado dos vendedores externos."
      />
      <Tabs defaultValue="rechamar">
        <TabsList>
          <TabsTrigger value="rechamar">Rechamar</TabsTrigger>
          <TabsTrigger value="externos">Vendedores externos</TabsTrigger>
        </TabsList>
        <TabsContent value="rechamar" className="mt-4">
          <CallsTab />
        </TabsContent>
        <TabsContent value="externos" className="mt-4">
          <SellersTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function CallsTab() {
  const [calling, setCalling] = useState<Row | null>(null);
  const today = isoDay();
  const query = useQuery({
    queryKey: ["recompra", today],
    queryFn: async () => {
      const [calls, purchases] = await Promise.all([
        supabase
          .from("contacts")
          .select("id, name, phone, address_city, address_state, recurrence_days, next_call_at")
          .is("deleted_at", null)
          .not("next_call_at", "is", null)
          .lte("next_call_at", isoDay(new Date(), 7))
          .order("next_call_at")
          .limit(500),
        supabase
          .from("v_stef_customer_purchases")
          .select("contact_id, orders_count, total_value, last_order_at"),
      ]);
      if (calls.error) throw calls.error;
      if (purchases.error) throw purchases.error;
      const byContact = new Map((purchases.data as Purchase[]).map((p) => [p.contact_id, p]));
      return (calls.data as CallRow[]).map((c): Row => ({ ...c, purchase: byContact.get(c.id) }));
    },
  });
  const groups = useMemo(() => groupCalls(query.data ?? [], today), [query.data, today]);

  if (query.isLoading) return <Skeleton className="h-64 w-full" />;
  if (query.isError)
    return (
      <EmptyState
        title="Não foi possível carregar"
        description="Tente novamente em instantes."
        actionLabel="Tentar novamente"
        onAction={() => query.refetch()}
      />
    );
  if (!query.data?.length)
    return (
      <EmptyState
        title="Ninguém para rechamar"
        description="Quando um cliente compra, ele aparece aqui na data do próximo contato."
      />
    );

  return (
    <div className="space-y-6">
      {(
        [
          ["Atrasados", groups.atrasados],
          ["Hoje", groups.hoje],
          ["Próximos 7 dias", groups.proximos],
        ] as const
      ).map(([title, rows]) =>
        rows.length === 0 ? null : (
          <section key={title} aria-label={title} className="space-y-3">
            <h2 className="text-card-title font-semibold text-foreground">
              {title} <span className="text-muted-foreground">({rows.length})</span>
            </h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {rows.map((r) => (
                <CallCard key={r.id} row={r} today={today} onCall={() => setCalling(r)} />
              ))}
            </div>
          </section>
        ),
      )}
      {calling && (
        <RegisterCallDialog contact={calling} open onOpenChange={(v) => !v && setCalling(null)} />
      )}
    </div>
  );
}

function CallCard({ row, today, onCall }: { row: Row; today: string; onCall: () => void }) {
  const late = daysBetween(row.next_call_at, today);
  const link = whatsappLink(row.phone);
  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <Link
            to="/contatos/$id"
            params={{ id: row.id }}
            className="font-medium text-foreground hover:underline"
          >
            {row.name}
          </Link>
          {stoppedBuying(row.purchase?.last_order_at, row.recurrence_days, today) && (
            <StatusBadge variant="destructive">Parou de comprar</StatusBadge>
          )}
        </div>
        <p className="text-caption text-muted-foreground">
          {[row.address_city, row.address_state].filter(Boolean).join("/") || "Sem cidade"} ·{" "}
          {recurrenceLabel(row.recurrence_days)}
        </p>
        <p className="text-caption text-muted-foreground">
          {row.purchase
            ? `Última compra ${formatDay(row.purchase.last_order_at)} · total ${formatBRL(Number(row.purchase.total_value))} em ${row.purchase.orders_count} pedido(s)`
            : "Ainda sem compra"}
        </p>
        <p className={late > 0 ? "text-caption font-medium text-destructive" : "text-caption"}>
          Rechamar em {formatDay(row.next_call_at)}
          {late > 0 ? ` (${late} ${late === 1 ? "dia" : "dias"} de atraso)` : ""}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {link && (
            <Button size="sm" variant="outline" asChild>
              <a href={link} target="_blank" rel="noreferrer noopener">
                <MessageCircle className="mr-1 h-4 w-4" /> WhatsApp
              </a>
            </Button>
          )}
          <Button size="sm" onClick={onCall}>
            <PhoneCall className="mr-1 h-4 w-4" /> Registrar contato
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function SellersTab() {
  const [month, setMonth] = useState(isoDay().slice(0, 7));
  const query = useQuery({
    queryKey: ["seller-results", month],
    enabled: /^\d{4}-\d{2}$/.test(month),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("v_stef_external_seller_results")
        .select("month, external_seller_id, seller_name, received, visited, bought, revenue")
        .eq("month", `${month}-01`)
        .order("received", { ascending: false });
      if (error) throw error;
      return (data ?? []) as SellerResult[];
    },
  });
  const rows = query.data ?? [];
  const total = summarizeSellers(rows);

  return (
    <div className="space-y-4">
      <div className="w-48 space-y-1.5">
        <Label htmlFor="seller-month">Mês em que foi passado</Label>
        <Input
          id="seller-month"
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
      </div>
      {query.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : query.isError ? (
        <EmptyState title="Não foi possível carregar" description="Tente novamente em instantes." />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nenhum cliente passado neste mês"
          description="Use o botão Passar para vendedor na ficha do contato."
        />
      ) : (
        <>
          <p className="text-body text-foreground">
            {total.received} cliente(s) passado(s), {total.bought} compraram (
            {percent(total.bought, total.received)}), somando {formatBRL(total.revenue)}.
          </p>
          <div className="rounded-lg border border-border bg-surface">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Vendedor</TableHead>
                  <TableHead className="text-right">Recebidos</TableHead>
                  <TableHead className="text-right">Visitou</TableHead>
                  <TableHead className="text-right">Compraram</TableHead>
                  <TableHead className="text-right">Conversão</TableHead>
                  <TableHead className="text-right">Valor comprado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.external_seller_id}>
                    <TableCell className="font-medium">{r.seller_name}</TableCell>
                    <TableCell className="text-right">{r.received}</TableCell>
                    <TableCell className="text-right">{r.visited}</TableCell>
                    <TableCell className="text-right">{r.bought}</TableCell>
                    <TableCell className="text-right">
                      {percent(r.bought ?? 0, r.received ?? 0)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatBRL(Number(r.revenue ?? 0))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right">{total.received}</TableCell>
                  <TableCell className="text-right">{total.visited}</TableCell>
                  <TableCell className="text-right">{total.bought}</TableCell>
                  <TableCell className="text-right">
                    {percent(total.bought, total.received)}
                  </TableCell>
                  <TableCell className="text-right">{formatBRL(total.revenue)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
          <p className="text-caption text-muted-foreground">
            A compra conta para o mês em que o cliente foi passado, mesmo que o pedido saia depois.
          </p>
        </>
      )}
    </div>
  );
}
