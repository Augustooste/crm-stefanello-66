import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { toast } from "sonner";
import { MessageCircle } from "lucide-react";

import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { RegisterCallDialog } from "@/components/contacts/RegisterCallDialog";
import { Button } from "@/components/ui/button";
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
import { creditSummary, type ContactCredit } from "@/lib/credit";
import { formatMoney } from "@/lib/money";
import { userFacingErrorMessage } from "@/lib/integrations/friendly-errors";
import { normalizeCity } from "@/lib/stefanello-contact";
import { cn } from "@/lib/utils";
import {
  boardColumns,
  boardHorizon,
  boardKind,
  columnKey,
  daysBetween,
  formatDay,
  isoDay,
  openStage,
  percent,
  recurrenceLabel,
  stoppedBuying,
  summarizeSellers,
  whatsappLink,
  type BoardColumn,
  type BoardContact,
  type BoardKind,
  type SellerResult,
} from "@/lib/televendas";

export const Route = createFileRoute("/_app/atendimento")({
  head: () => ({
    meta: [
      { title: "Atendimento — Laticínio Stefanello" },
      {
        name: "description",
        content: "Leads e clientes no dia em que precisam ser atendidos.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AtendimentoPage,
});

type Purchase = {
  contact_id: string | null;
  orders_count: number | null;
  total_value: number | null;
  last_order_at: string | null;
};
type Row = BoardContact & ContactCredit & { kind: BoardKind; purchase?: Purchase };
type Board = { rows: Row[]; later: number };

const PAGE = 1000;
const COLUMN_LIMIT = 50;
const COLUMNS =
  "id, name, phone, address_city, address_state, recurrence_days, order_weekday, next_call_at, out_of_area, cnpj, credit_condition, credit_limit, credit_max_term_days, deals(status, stage:board_stages(name), board:boards(board_key))";

async function fetchBoard(today: string): Promise<Board> {
  const horizon = boardHorizon(today);
  const contacts: (BoardContact & ContactCredit)[] = [];
  // Em páginas: a API devolve no máximo 1.000 linhas e a carteira pode passar disso.
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("contacts")
      .select(COLUMNS)
      .is("deleted_at", null)
      .or(
        `next_call_at.lte.${horizon},and(next_call_at.is.null,recurrence_days.is.null,out_of_area.is.false)`,
      )
      .order("next_call_at", { ascending: true, nullsFirst: true })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    contacts.push(...((data ?? []) as unknown as (BoardContact & ContactCredit)[]));
    if ((data ?? []).length < PAGE) break;
  }
  const later = await supabase
    .from("contacts")
    .select("id", { count: "exact", head: true })
    .is("deleted_at", null)
    .gt("next_call_at", horizon);
  if (later.error) throw later.error;

  const rows = contacts.flatMap((c): Row[] => {
    const kind = boardKind(c);
    return kind ? [{ ...c, kind }] : [];
  });
  const clientIds = rows.filter((r) => r.kind === "cliente").map((r) => r.id);
  const purchases = new Map<string | null, Purchase>();
  for (let i = 0; i < clientIds.length; i += 100) {
    const { data, error } = await supabase
      .from("v_stef_customer_purchases")
      .select("contact_id, orders_count, total_value, last_order_at")
      .in("contact_id", clientIds.slice(i, i + 100));
    if (error) throw error;
    for (const p of (data ?? []) as Purchase[]) purchases.set(p.contact_id, p);
  }
  return {
    rows: rows.map((r) => ({ ...r, purchase: purchases.get(r.id) })),
    later: later.count ?? 0,
  };
}

function AtendimentoPage() {
  return (
    <div className="col-span-12 flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Atendimento"
        description="Leads e clientes no dia em que precisam ser atendidos."
      />
      <Tabs defaultValue="agenda">
        <TabsList>
          <TabsTrigger value="agenda">Agenda</TabsTrigger>
          <TabsTrigger value="externos">Vendedores externos</TabsTrigger>
        </TabsList>
        <TabsContent value="agenda" className="mt-4">
          <BoardTab />
        </TabsContent>
        <TabsContent value="externos" className="mt-4">
          <SellersTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BoardTab() {
  const qc = useQueryClient();
  const today = isoDay();
  const [filter, setFilter] = useState<"todos" | BoardKind>("todos");
  const [search, setSearch] = useState("");
  const [calling, setCalling] = useState<Row | null>(null);
  const [dragging, setDragging] = useState<Row | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const key = ["atendimento", today];
  const query = useQuery({ queryKey: key, queryFn: () => fetchBoard(today) });
  const all = useMemo(() => query.data?.rows ?? [], [query.data]);

  const { columns, byColumn } = useMemo(() => {
    const term = normalizeCity(search);
    const shown = all.filter(
      (r) =>
        (filter === "todos" || r.kind === filter) &&
        (!term ||
          normalizeCity(`${r.name} ${r.address_city ?? ""} ${r.phone ?? ""}`).includes(term)),
    );
    const map = new Map<string, Row[]>();
    for (const r of shown) {
      const k = columnKey(r.next_call_at, today);
      map.set(k, [...(map.get(k) ?? []), r]);
    }
    return { columns: boardColumns(today, new Set(map.keys())), byColumn: map };
  }, [all, filter, search, today]);

  const move = useMutation({
    mutationFn: async ({ row, day }: { row: Row; day: string }) => {
      const { data, error } = await supabase
        .from("contacts")
        .update({ next_call_at: day })
        .eq("id", row.id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Você não tem acesso para mudar este contato.");
    },
    onMutate: async ({ row, day }) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<Board>(key);
      qc.setQueryData<Board>(
        key,
        (old) =>
          old && {
            ...old,
            rows: old.rows.map((r) => (r.id === row.id ? { ...r, next_call_at: day } : r)),
          },
      );
      return { previous };
    },
    onSuccess: (_d, { row, day }) => toast.success(`${row.name}: ${formatDay(day)}`),
    onError: (e, _v, ctx) => {
      qc.setQueryData(key, ctx?.previous);
      toast.error(userFacingErrorMessage(e, "Não foi possível mudar o dia."));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["atendimento"] });
      qc.invalidateQueries({ queryKey: ["contact"] });
    },
  });

  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const row = all.find((r) => r.id === e.active.id);
    const day = columns.find((c) => c.key === e.over?.id)?.day;
    if (row && day && row.next_call_at !== day) move.mutate({ row, day });
  };

  if (query.isLoading) return <Skeleton className="h-96 w-full" />;
  if (query.isError)
    return (
      <EmptyState
        title="Não foi possível carregar"
        description="Tente novamente em instantes."
        actionLabel="Tentar novamente"
        onAction={() => query.refetch()}
      />
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Buscar no atendimento"
          placeholder="Buscar por nome, cidade ou telefone…"
          className="w-72"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {(
          [
            ["todos", "Todos"],
            ["lead", "Leads"],
            ["cliente", "Clientes"],
          ] as const
        ).map(([v, label]) => (
          <Button
            key={v}
            size="sm"
            variant={filter === v ? "default" : "outline"}
            aria-pressed={filter === v}
            onClick={() => setFilter(v)}
          >
            {label} ({v === "todos" ? all.length : all.filter((r) => r.kind === v).length})
          </Button>
        ))}
        {!!query.data?.later && (
          <span className="text-caption text-muted-foreground">
            + {query.data.later} com data mais adiante
          </span>
        )}
      </div>
      <DndContext
        sensors={sensors}
        onDragStart={(e) => setDragging(all.find((r) => r.id === e.active.id) ?? null)}
        onDragCancel={() => setDragging(null)}
        onDragEnd={onDragEnd}
      >
        <div className="flex gap-3 overflow-x-auto pb-3">
          {columns.map((c) => (
            <Column
              key={c.key}
              column={c}
              rows={byColumn.get(c.key) ?? []}
              today={today}
              onCall={setCalling}
            />
          ))}
        </div>
        {/* Fora das colunas: dentro delas o cartão seria cortado pela rolagem. */}
        <DragOverlay dropAnimation={null}>
          {dragging && (
            <div className="w-60 rounded-md border border-primary bg-surface p-3 font-medium text-foreground shadow-lg">
              {dragging.name}
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {calling && (
        <RegisterCallDialog
          contact={calling}
          isLead={calling.kind === "lead"}
          open
          onOpenChange={(v) => !v && setCalling(null)}
        />
      )}
    </div>
  );
}

function Column({
  column,
  rows,
  today,
  onCall,
}: {
  column: BoardColumn;
  rows: Row[];
  today: string;
  onCall: (row: Row) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const { setNodeRef, isOver } = useDroppable({ id: column.key, disabled: !column.day });
  const late = column.key === "atrasados" && rows.length > 0;
  return (
    <section
      ref={setNodeRef}
      aria-label={column.title}
      className={cn(
        "flex max-h-[70vh] w-64 shrink-0 flex-col rounded-lg border border-border bg-muted/40",
        column.key === today && "border-primary",
        isOver && "bg-accent",
      )}
    >
      <h2
        className={cn(
          "flex justify-between px-3 py-2 text-body font-semibold",
          late ? "text-destructive" : "text-foreground",
        )}
      >
        {column.title} <span className="text-muted-foreground">{rows.length}</span>
      </h2>
      <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
        {(showAll ? rows : rows.slice(0, COLUMN_LIMIT)).map((r) => (
          <BoardCard key={r.id} row={r} today={today} onCall={() => onCall(r)} />
        ))}
        {!showAll && rows.length > COLUMN_LIMIT && (
          <Button size="sm" variant="ghost" className="w-full" onClick={() => setShowAll(true)}>
            Mostrar mais {rows.length - COLUMN_LIMIT}
          </Button>
        )}
      </div>
    </section>
  );
}

function BoardCard({ row, today, onCall }: { row: Row; today: string; onCall: () => void }) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: row.id });
  const link = whatsappLink(row.phone);
  const credit = creditSummary(row);
  const late = row.next_call_at ? daysBetween(row.next_call_at, today) : 0;
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      className={cn(
        "cursor-grab space-y-1.5 rounded-md border border-border bg-surface p-3 shadow-sm",
        isDragging && "opacity-40",
      )}
    >
      <Link
        to="/contatos/$id"
        params={{ id: row.id }}
        className="block font-medium text-foreground hover:underline"
      >
        {row.name}
      </Link>
      <div className="flex flex-wrap gap-1">
        <StatusBadge variant={row.kind === "lead" ? "warning" : "success"}>
          {row.kind === "lead" ? (openStage(row) ?? "Lead") : "Cliente"}
        </StatusBadge>
        {(row.kind === "lead" || row.credit_condition) && (
          <StatusBadge variant={credit.variant}>{credit.label}</StatusBadge>
        )}
        {stoppedBuying(row.purchase?.last_order_at, row.recurrence_days, today) && (
          <StatusBadge variant="destructive">Parou de comprar</StatusBadge>
        )}
      </div>
      <p className="text-caption text-muted-foreground">
        {[row.address_city, row.address_state].filter(Boolean).join("/") || "Sem cidade"}
        {row.kind === "cliente" && ` · ${recurrenceLabel(row.recurrence_days)}`}
      </p>
      {row.purchase && (
        <p className="text-caption text-muted-foreground">
          Última {formatDay(row.purchase.last_order_at)} · total{" "}
          {formatMoney(Number(row.purchase.total_value))}
        </p>
      )}
      {late > 0 && (
        <p className="text-caption font-medium text-destructive">
          {late} {late === 1 ? "dia" : "dias"} de atraso
        </p>
      )}
      <div className="flex gap-1 pt-1">
        <Button size="sm" className="h-8 flex-1 px-2" onClick={onCall}>
          Registrar
        </Button>
        {link && (
          <Button size="sm" variant="outline" className="h-8 px-2" asChild>
            <a
              href={link}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`WhatsApp de ${row.name}`}
            >
              <MessageCircle className="h-4 w-4" />
            </a>
          </Button>
        )}
      </div>
    </div>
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
            {percent(total.bought, total.received)}), somando {formatMoney(total.revenue)}.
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
                      {formatMoney(Number(r.revenue ?? 0))}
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
                  <TableCell className="text-right">{formatMoney(total.revenue)}</TableCell>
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
