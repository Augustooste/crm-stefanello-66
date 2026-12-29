import { describe, expect, it } from "vitest";
import {
  buildHandoffMessage,
  daysBetween,
  formatDay,
  groupCalls,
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
      contact: { name: "Pizzaria X", phone: null, address_city: "Erechim", address_state: "RS" },
    });
    expect(text).toContain("Olá, Adriano! Aqui é Viviane, do televendas da Stefanello.");
    expect(text).toContain("Cidade: Erechim/RS");
    expect(text).toContain("Interesse: mussarela");
    expect(text).not.toMatch(/Telefone|undefined|null/);
  });

  it("separa atrasados, hoje e próximos e formata sem mudar de dia", () => {
    const g = groupCalls(
      ["2026-12-28", "2026-12-29", "2027-01-02"].map((next_call_at) => ({ next_call_at })),
      "2026-12-29",
    );
    expect([g.atrasados.length, g.hoje.length, g.proximos.length]).toEqual([1, 1, 1]);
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
