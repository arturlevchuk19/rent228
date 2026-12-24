const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function EventWorkTotals({ actual, budget, showLabel = true }: { showLabel?: boolean; actual: number; budget: number | null }) {
  return <span className="block font-medium tabular-nums">
    {showLabel && <span className="block">Итого работы по факту / по смете (нал.)</span>}
    <span className={budget !== null && actual > budget ? 'text-red-500' : undefined}>
      {money.format(actual)} BYN / {budget === null ? 'нет сметы' : money.format(budget) + ' BYN'}
    </span>
  </span>;
}
