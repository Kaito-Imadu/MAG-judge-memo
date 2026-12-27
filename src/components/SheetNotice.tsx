import { useEffect } from 'react';
import type { Notice, NoticeKind } from '../hooks/useSheetNotice';

const SHOW_MS = 8000;

interface Props {
  notice: Notice | null;
  onUndo: Record<Exclude<NoticeKind, 'info'>, () => void>;
  onClose: () => void;
}

/** 用紙を削除・切り取り・コピー・貼り付けした直後の知らせ。しばらくすると消える */
export default function SheetNotice({ notice, onUndo, onClose }: Props) {
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(onClose, SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [notice, onClose]);

  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 bottom-32 z-[60] flex justify-center px-4">
      {notice && (
        <div className="sheet-notice pointer-events-auto flex max-w-full items-center gap-2 rounded-xl bg-gray-900 py-1 pl-4 pr-1 text-sm font-bold text-white shadow-2xl">
          <span className="line-clamp-2">{notice.text}</span>
          {notice.kind !== 'info' && (
            <button onClick={onUndo[notice.kind]} className="min-h-11 shrink-0 rounded-lg px-4 text-sky-300 active:bg-white/10">取り消す</button>
          )}
          <button onClick={onClose} aria-label="知らせを閉じる" className="min-h-11 min-w-11 shrink-0 rounded-lg text-gray-300 active:bg-white/10">×</button>
        </div>
      )}
    </div>
  );
}
