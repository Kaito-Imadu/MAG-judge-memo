import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { useThemeColor } from '../hooks/useThemeColor';
import { applyTopInsetExtra, loadJudgeSettings } from '../utils/settings';
import { setSplitOpen, type PaneMessage } from '../utils/splitView';

const PANES = [
  { id: 1, title: '1つ目の画面' },
  { id: 2, title: '2つ目の画面' },
];
// これより狭いとスコア欄の文字が重なる
const MIN_RATIO = 0.38;

// 2画面表示の親。閉じた後に残った画面は読み込み直さず、ストップウォッチと取り消し履歴を保つ
export default function SplitView() {
  useThemeColor('brand');
  const [openIds, setOpenIds] = useState(PANES.map(pane => pane.id));
  const [homeIds, setHomeIds] = useState<number[]>([]);
  const [ratio, setRatio] = useState(0.5);
  const boxRef = useRef<HTMLDivElement>(null);
  const frames = useRef(new Map<number, HTMLIFrameElement>());

  useEffect(() => {
    const onMessage = (event: MessageEvent<PaneMessage>) => {
      if (event.origin !== window.location.origin || event.data?.type !== 'mag-pane') return;
      const id = PANES.find(pane => frames.current.get(pane.id)?.contentWindow === event.source)?.id;
      if (id === undefined) return;
      const message = event.data;
      if ('close' in message) {
        setOpenIds(ids => ids.filter(open => open !== id));
      } else {
        setHomeIds(ids => [...ids.filter(home => home !== id), ...(message.home ? [id] : [])]);
      }
    };
    // 上端の余白は子の設定画面から変わる
    const onStorage = () => applyTopInsetExtra(loadJudgeSettings().topInsetExtra);
    window.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // 残った画面もホームに戻ったら、ふつうの1画面に戻す
  const finished = openIds.length === 0 || (openIds.length === 1 && homeIds.includes(openIds[0]));
  useEffect(() => { if (finished) setSplitOpen(false); }, [finished]);

  const onDrag = (event: PointerEvent<HTMLDivElement>) => {
    const box = boxRef.current;
    if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = box.getBoundingClientRect();
    const sideBySide = getComputedStyle(box).flexDirection === 'row';
    const next = sideBySide
      ? (event.clientX - rect.left) / rect.width
      : (event.clientY - rect.top) / rect.height;
    setRatio(Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, next)));
  };

  const split = openIds.length === 2;
  return (
    <div className="split-view">
      <div ref={boxRef} className="split-panes" style={{ '--split': split ? ratio : 1 } as CSSProperties}>
        {PANES.map(({ id, title }) => openIds.includes(id) && (
          <iframe key={id} title={title} src={`${import.meta.env.BASE_URL}?pane=${id}`}
            ref={element => {
              if (element) frames.current.set(id, element);
              else frames.current.delete(id);
            }} />
        ))}
        {split && (
          <div className="split-divider" role="separator" aria-label="2画面の境界"
            onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={onDrag}
            onDoubleClick={() => setRatio(0.5)} />
        )}
      </div>
    </div>
  );
}
