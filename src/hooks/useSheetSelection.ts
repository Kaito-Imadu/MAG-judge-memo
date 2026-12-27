import { useState } from 'react';

export type SelectionMark = 'on' | 'off' | 'disabled';

/** 一覧で複数の用紙を選ぶ。id は用紙の recordId */
export function useSheetSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);

  const toggle = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  // 見えている分がすべて選ばれていれば外す
  const toggleAll = (ids: string[]) => setSelected(prev => {
    const next = new Set(prev);
    const all = ids.every(id => next.has(id));
    ids.forEach(id => { if (all) next.delete(id); else next.add(id); });
    return next;
  });

  return {
    selecting: selected !== null,
    count: selected?.size ?? 0,
    has: (id: string) => selected?.has(id) ?? false,
    /** 選択中でなければ undefined */
    mark: (id: string, selectable: boolean): SelectionMark | undefined =>
      selected === null ? undefined : !selectable ? 'disabled' : selected.has(id) ? 'on' : 'off',
    start: () => setSelected(new Set()),
    stop: () => setSelected(null),
    toggle,
    toggleAll,
  };
}
