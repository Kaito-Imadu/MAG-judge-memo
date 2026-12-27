import { useLayoutEffect, useRef } from 'react';

// 一覧を開いたとき、いま採点しているカードが見える位置までスクロールしておく。
// 一覧を開いたまま貼り付けたときなどは、focused にしたカードへ動かす
export function useScrollToActive(isActive: boolean, focused = false) {
  const ref = useRef<HTMLDivElement>(null);
  const activeOnOpen = useRef(isActive);
  useLayoutEffect(() => {
    if (activeOnOpen.current) ref.current?.scrollIntoView({ block: 'center' });
  }, []);
  useLayoutEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'center' });
  }, [focused]);
  return ref;
}
