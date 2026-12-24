import type { NDRule } from '../constants/deductions';

interface Props {
  rules: NDRule[];
  items: Record<string, number>;
  onChange: (items: Record<string, number>) => void;
}

// ND の項目を選んで合計に反映する。テンキーの横に、どの欄を入力中でも出しておく
export default function NDItemPanel({ rules, items, onChange }: Props) {
  const setCount = (rule: NDRule, key: string, count: number) => {
    const next = { ...items };
    if (!rule.repeatable) rule.options.forEach(o => { delete next[o.key]; });
    if (count > 0) next[key] = count;
    else delete next[key];
    onChange(next);
  };

  return (
    <div role="group" aria-label="ND の項目" className="flex flex-col gap-1.5">
      <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">ND の項目</h3>
      {rules.map(rule => (
        <div key={rule.label}>
          {rule.options.length > 1 && (
            <div className="mb-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">{rule.label}</div>
          )}
          <div className="flex gap-1">
            {rule.options.map(({ key, label, value }) => {
              const count = items[key] ?? 0;
              return (
                <div key={key} className="flex min-w-0 flex-1 gap-0.5">
                  <button
                    aria-pressed={count > 0}
                    aria-label={`${rule.label} ${label} ${value.toFixed(1)}`}
                    onClick={() => setCount(rule, key, rule.repeatable ? count + 1 : count ? 0 : 1)}
                    className={`nd-option ${label ? 'flex-col' : 'justify-between'}`}
                  >
                    <span>{label || rule.label}</span>
                    <span className="font-mono tabular-nums">
                      {value.toFixed(1)}{count > 1 ? ` ×${count}` : ''}
                    </span>
                  </button>
                  {rule.repeatable && count > 0 && (
                    <button aria-label={`${rule.label} ${label} を1回減らす`}
                      onClick={() => setCount(rule, key, count - 1)}
                      className="nd-option !w-11 shrink-0 justify-center text-lg">−</button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
