import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";

import { Input } from "@/components/ui/input";
import { formatMoney, moneyText, moneyTyping, moneyValue } from "@/lib/money";
import { parseMoney } from "@/lib/televendas";

type Props = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type"> & {
  value: number | null;
  onValueChange: (value: number | null) => void;
  /** Campos que o banco guarda em reais inteiros (alçada e limite de crédito): centavos ficam 00. */
  wholeReais?: boolean;
};

/** Campo de dinheiro: põe os pontos de milhar enquanto digita e completa a vírgula ao sair. */
export function MoneyInput({ value, onValueChange, wholeReais = false, onBlur, ...props }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const caretFromEnd = useRef<number | null>(null);
  const [text, setText] = useState(() => moneyText(value));

  // Só troca o texto quando o valor muda por fora (abrir outro registro, limpar o formulário).
  useEffect(() => {
    setText((current) => (moneyValue(current) === value ? current : moneyText(value)));
  }, [value]);

  // Os pontos inseridos deslocam o cursor; mantém a distância até o fim do texto.
  useLayoutEffect(() => {
    if (caretFromEnd.current === null || !ref.current) return;
    const at = Math.max(0, text.length - caretFromEnd.current);
    ref.current.setSelectionRange(at, at);
    caretFromEnd.current = null;
  }, [text]);

  const apply = (next: string) => {
    setText(next);
    onValueChange(moneyValue(next));
  };

  return (
    <Input
      placeholder="0,00"
      {...props}
      ref={ref}
      type="text"
      inputMode={wholeReais ? "numeric" : "decimal"}
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const raw = e.target.value;
        const next = moneyTyping(raw, wholeReais);
        if (next !== raw)
          caretFromEnd.current = raw.length - (e.target.selectionStart ?? raw.length);
        apply(next);
      }}
      onPaste={(e) => {
        // Colar "1500.50" ou "R$ 1.500,50": aqui o ponto pode ser decimal.
        const pasted = parseMoney(e.clipboardData.getData("text"));
        if (pasted === null) return;
        e.preventDefault();
        apply(moneyText(wholeReais ? Math.trunc(pasted) : pasted));
      }}
      onBlur={(e) => {
        setText(moneyText(moneyValue(text)));
        onBlur?.(e);
      }}
    />
  );
}

// Muito acima de um pedido normal do televendas (1º pedido médio de R$ 745): costuma ser zero a mais.
const HIGH_ORDER_VALUE = 20_000;

/** Aviso, sem bloquear, para valor de pedido que parece erro de digitação. */
export function HighValueNotice({ value }: { value: number | null }) {
  if (value == null || value < HIGH_ORDER_VALUE) return null;
  return (
    <p role="status" className="text-caption font-medium text-destructive">
      Valor muito alto: {formatMoney(value)}. Confira antes de salvar.
    </p>
  );
}
