import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, RefObject } from 'react';

const EDGE = 70;       // 端からこの範囲（px）まで動かすと、自動でスクロールする
const MAX_SPEED = 14;  // 1フレームの最大スクロール量（px）

interface Drag { pointerId: number; from: number; startY: number; startScroll: number; dy: number; step: number }

interface Options {
  scrollerRef: RefObject<HTMLDivElement | null>;
  count: number;
  first: number;  // これより前には動かせない
  gap: number;    // 行の間隔（px）。行の高さはすべて同じにする
  onMove: (from: number, to: number) => void;
}

/**
 * つまみを動かして並べ替える。指を離すまでは見た目だけを動かす
 * （途中で行を入れ替えると、つまんでいる要素が動いて iPad で指の追跡が切れるため）
 */
export function useDragSort({ scrollerRef, count, first, gap, onMove }: Options) {
  const pointerY = useRef(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = drag !== null;

  // 並びの外へは動かさない（はみ出した行がスクロール範囲を広げ続けるのを防ぐ）
  const dy = drag ? Math.max((first - drag.from) * drag.step, Math.min((count - 1 - drag.from) * drag.step, drag.dy)) : 0;
  const to = drag ? drag.from + Math.round(dy / drag.step) : -1;

  const follow = useCallback(() => setDrag(d => d && scrollerRef.current && {
    ...d, dy: pointerY.current - d.startY + scrollerRef.current.scrollTop - d.startScroll,
  }), [scrollerRef]);

  useEffect(() => {
    if (!dragging) return;
    let frame = 0;
    const tick = () => {
      const scroller = scrollerRef.current;
      if (scroller) {
        const { top, bottom } = scroller.getBoundingClientRect();
        const y = pointerY.current;
        const over = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0;
        if (over) {
          const before = scroller.scrollTop;
          scroller.scrollTop += Math.max(-MAX_SPEED, Math.min(MAX_SPEED, over / 4));
          if (scroller.scrollTop !== before) follow();
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [dragging, follow, scrollerRef]);

  const end = (e: PointerEvent, commit: boolean) => {
    if (drag?.pointerId !== e.pointerId) return;
    setDrag(null);
    if (commit && to !== drag.from) onMove(drag.from, to);
  };

  /** つまみに付ける。つまみは行の直下に置く */
  const handleProps = (index: number) => ({
    style: { touchAction: 'none' } satisfies CSSProperties,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (drag || !scrollerRef.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      pointerY.current = e.clientY;
      setDrag({
        pointerId: e.pointerId, from: index, startY: e.clientY, startScroll: scrollerRef.current.scrollTop,
        dy: 0, step: e.currentTarget.parentElement!.offsetHeight + gap,
      });
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag?.pointerId !== e.pointerId) return;
      pointerY.current = e.clientY;
      follow();
    },
    onPointerUp: (e: PointerEvent) => end(e, true),
    onPointerCancel: (e: PointerEvent) => end(e, false),
  });

  const offsetOf = (index: number) => {
    if (!drag) return 0;
    if (index === drag.from) return dy;
    if (index > drag.from && index <= to) return -drag.step;
    if (index < drag.from && index >= to) return drag.step;
    return 0;
  };

  return {
    dragging, handleProps,
    isDragged: (index: number) => drag?.from === index,
    /** 行に付ける見た目のずれ */
    rowStyle: (index: number): CSSProperties | undefined => {
      const offset = offsetOf(index);
      return offset ? { transform: `translateY(${offset}px)` } : undefined;
    },
  };
}
