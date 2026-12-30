import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { formatMoney } from "@/lib/money";
import { MoneyInput } from "./MoneyInput";

function Field({ start = null, whole = false }: { start?: number | null; whole?: boolean }) {
  const [value, setValue] = useState<number | null>(start);
  return (
    <>
      <MoneyInput aria-label="Valor" value={value} onValueChange={setValue} wholeReais={whole} />
      <output>{String(value)}</output>
      <button onClick={() => setValue(null)}>limpar</button>
    </>
  );
}

const field = () => screen.getByLabelText<HTMLInputElement>("Valor");
const saved = () => screen.getByRole("status").textContent;

describe("MoneyInput", () => {
  it.each([
    ["1500", "1.500", "1.500,00", "1500"],
    ["1.500,50", "1.500,50", "1.500,50", "1500.5"],
    ["1234567,8", "1.234.567,8", "1.234.567,80", "1234567.8"],
    [",5", "0,5", "0,50", "0.5"],
    ["abc", "", "", "null"],
  ])("digitar %s", async (typed, during, after, value) => {
    const user = userEvent.setup();
    render(<Field />);
    await user.type(field(), typed);
    expect(field()).toHaveValue(during);
    await user.tab();
    expect(field()).toHaveValue(after);
    expect(saved()).toBe(value);
  });

  it("não aceita centavos em campo de reais inteiros", async () => {
    const user = userEvent.setup();
    render(<Field whole />);
    await user.type(field(), "5000,75");
    await user.tab();
    expect(field()).toHaveValue("5.000,00");
    expect(saved()).toBe("5000");
  });

  it("mostra o valor salvo, apaga e limpa por fora", async () => {
    const user = userEvent.setup();
    render(<Field start={5000} />);
    expect(field()).toHaveValue("5.000,00");
    await user.type(field(), "{Backspace>4/}");
    expect(field()).toHaveValue("500");
    await user.click(screen.getByText("limpar"));
    expect(field()).toHaveValue("");
  });

  it("mantém o cursor ao editar no meio", async () => {
    const user = userEvent.setup();
    render(<Field start={1500} />);
    await user.type(field(), "9", { initialSelectionStart: 1, initialSelectionEnd: 1 });
    expect(field()).toHaveValue("19.500,00");
    expect(field().selectionStart).toBe(2);
  });

  it("entende valor colado com ponto decimal", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.click(field());
    await user.paste("1500.50");
    expect(field()).toHaveValue("1.500,50");
  });

  it("formata para exibição", () => expect(formatMoney(2500)).toBe("R$ 2.500,00"));
});
