import { useLayoutEffect, useRef } from 'react';

// 一覧を開いたとき、いま採点しているカードが見える位置までスクロールしておく
export function useScrollToActive(isActive: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const activeOnOpen = useRef(isActive);
  useLayoutEffect(() => {
    if (activeOnOpen.current) ref.current?.scrollIntoView({ block: 'center' });
  }, []);
  return ref;
}
