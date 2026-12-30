import { describe, expect, it } from "vitest";
import {
  boardColumns,
  boardKind,
  columnKey,
  nextCallDay,
  workday,
  type BoardContact,
  buildHandoffMessage,
  daysBetween,
  formatDay,
  parseMoney,
  percent,
  stoppedBuying,
  whatsappLink,
} from "./televendas";

describe("televendas", () => {
  it.each([
    ["1.500", 1500],
    ["1.500,50", 1500.5],
    ["1500.50", 1500.5],
    ["R$ 500", 500],
    ["2.349,72", 2349.72],
    ["0", null],
    ["-5", null],
    ["abc", null],
    ["", null],
  ])("lê o valor %s", (raw, expected) => expect(parseMoney(raw)).toBe(expected));

  it("monta o link do WhatsApp com 55 e sem duplicar", () => {
    expect(whatsappLink("(54) 99999-0000")).toBe("https://wa.me/5554999990000");
    expect(whatsappLink("+55 54 99999-0000", "Olá & tchau")).toBe(
      "https://wa.me/5554999990000?text=Ol%C3%A1%20%26%20tchau",
    );
    expect(whatsappLink("999")).toBeNull();
    expect(whatsappLink(null)).toBeNull();
  });

  it("escreve a mensagem só com o que existe no cadastro", () => {
    const text = buildHandoffMessage({
      sellerName: "Adriano Souza",
      userName: "Viviane",
      reason: "Pediu atendimento presencial",
      interest: "mussarela",
      followupDays: 15,
      contact: { name: "Pizzaria X", phone: null, address_city: "Erechim", address_state: "RS" },
    });
    expect(text).toContain("Olá, Adriano! Aqui é Viviane, do televendas da Stefanello.");
    expect(text).toContain("Cidade: Erechim/RS");
    expect(text).toContain("Interesse: mussarela");
    expect(text).not.toMatch(/Telefone|undefined|null/);
    expect(text.split("\n").at(-1)).toBe(
      "*Em 15 dias vamos te chamar de novo para acompanhar o andamento desse atendimento.*",
    );
  });

  it("ajusta o próximo contato ao dia de pedido, igual ao banco", () => {
    expect(nextCallDay("2026-12-29", 7, 1)).toBe("2027-01-04");
    expect(nextCallDay("2026-12-28", 7, 1)).toBe("2027-01-04");
    expect(nextCallDay("2026-12-29", 7, null)).toBe("2027-01-05");
    expect(nextCallDay("2026-12-29", 15, 1)).toBe("2027-01-11");
    expect(workday("2027-01-01", 1)).toBe("2027-01-04");
  });

  it("monta as colunas por dia, chegando na segunda da outra semana", () => {
    expect(boardColumns("2026-12-29").map((c) => c.title)).toEqual([
      "Sem data",
      "Atrasados",
      "Hoje",
      "Quarta 30/12",
      "Quinta 31/12",
      "Sexta 01/01",
      "Segunda 04/01",
      "Terça 05/01",
    ]);
    expect(boardColumns("2026-12-29", new Set(["2027-01-02"])).map((c) => c.title)).toContain(
      "Sábado 02/01",
    );
    expect(columnKey(null, "2026-12-29")).toBe("sem-data");
    expect(columnKey("2026-12-28", "2026-12-29")).toBe("atrasados");
    expect(columnKey("2026-12-29", "2026-12-29")).toBe("2026-12-29");
  });

  it("separa lead, cliente e quem não é trabalho agora", () => {
    const base = {
      recurrence_days: null,
      next_call_at: null,
      out_of_area: false,
      deals: [],
    } as unknown as BoardContact;
    const deal = (status: string, board_key = "main") => ({
      status,
      stage: null,
      board: { board_key },
    });
    expect(boardKind(base)).toBe("lead");
    expect(boardKind({ ...base, deals: [deal("open")] })).toBe("lead");
    expect(boardKind({ ...base, deals: [deal("lost")] })).toBeNull();
    expect(boardKind({ ...base, out_of_area: true })).toBeNull();
    expect(boardKind({ ...base, recurrence_days: 7 })).toBe("cliente");
    expect(boardKind({ ...base, recurrence_days: 0 })).toBeNull();
  });

  it("formata a data sem mudar de dia", () => {
    expect(formatDay("2026-12-29")).toBe("29/12/2026");
    expect(daysBetween("2026-12-28", "2027-01-02")).toBe(5);
  });

  it("só avisa que parou de comprar depois de dois ciclos", () => {
    expect(stoppedBuying("2026-12-15", 7, "2026-12-29")).toBe(false);
    expect(stoppedBuying("2026-12-14", 7, "2026-12-29")).toBe(true);
    expect(stoppedBuying("2026-01-01", 0, "2026-12-29")).toBe(false);
    expect(stoppedBuying(null, 7, "2026-12-29")).toBe(false);
  });

  it("calcula a conversão sem dividir por zero", () => {
    expect(percent(4, 10)).toBe("40%");
    expect(percent(0, 0)).toBe("—");
  });
});
