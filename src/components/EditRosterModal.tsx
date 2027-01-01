import { useEffect, useRef, useState } from 'react';
import type { Session } from '../db/database';
import { useDragSort } from '../hooks/useDragSort';
import { loadRoster, saveRoster, type RosterDraft, type RosterHead, type RosterItem } from '../utils/roster';
import { blockedByOtherPane } from '../utils/splitView';

interface Props {
  session: Session;
  teamsEnabled: boolean; // 「団体なし」のセッションでは団体名の欄を出さない
  focusPage: number;     // 開いたときに見せておくページ
  onClose: () => void;
  onSaved: (moved: Map<number, number>) => void; // 編集前のページ → 編集後のページ
}

const ROW_GAP = 6;
const isRotation = (head: RosterHead) => !!head.rotation || !!head.teamName.trim();
const smallButton = 'h-12 shrink-0 rounded-lg text-sm font-bold disabled:opacity-20';

/** 大会モードの全選手を1つの並びで編集する。ローテをまたいで動かすと、動かした先のローテに入る */
export default function EditRosterModal({ session, teamsEnabled, focusPage, onClose, onSaved }: Props) {
  const [draft, setDraft] = useState<RosterDraft | null>(null);
  const [edited, setEdited] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<HTMLDivElement>(null);
  const items = draft?.items ?? [];

  useEffect(() => {
    let cancelled = false;
    loadRoster(session.id)
      .then(loaded => { if (!cancelled) setDraft(loaded); })
      .catch(() => { if (!cancelled) setError('選手を読み込めませんでした。閉じてから、もう一度開いてください。'); });
    return () => { cancelled = true; };
  }, [session.id]);

  const loaded = draft !== null;
  useEffect(() => { if (loaded) focusRef.current?.scrollIntoView({ block: 'center' }); }, [loaded]);

  const change = (update: (items: RosterItem[]) => RosterItem[]) => {
    setEdited(true);
    setError(null);
    setDraft(prev => prev && { ...prev, items: update(prev.items) });
  };
  const move = (from: number, to: number) => change(prev => {
    const next = [...prev];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  const { dragging, handleProps, isDragged, rowStyle } = useDragSort({ scrollerRef, count: items.length, first: 1, gap: ROW_GAP, onMove: move });

  const rename = (index: number, name: string) =>
    change(prev => prev.map((item, i) => i === index && item.kind === 'row' ? { ...item, name } : item));
  const renameTeam = (index: number, teamName: string) =>
    change(prev => prev.map((item, i) => i === index && item.kind === 'head' ? { ...item, teamName } : item));
  // その区切りの最後に足す
  const add = (headIndex: number) => {
    const key = crypto.randomUUID();
    change(prev => {
      const next = prev.findIndex((item, i) => i > headIndex && item.kind === 'head');
      const at = next < 0 ? prev.length : next;
      return [...prev.slice(0, at), { kind: 'row', key, name: '', hasContent: false }, ...prev.slice(at)];
    });
  };
  const remove = (index: number) => {
    const item = items[index];
    if (item.kind !== 'row') return;
    if (item.hasContent && !window.confirm(`「${item.name || '選手名未入力'}」の採点メモも消えます。削除しますか？`)) return;
    change(prev => prev.filter((_, i) => i !== index));
  };

  const close = () => {
    if (!edited || window.confirm('変更を保存せずに閉じますか？')) onClose();
  };

  const canSave = edited && items.some(item => item.kind === 'row' && (item.page !== undefined || item.name.trim()));
  const save = async () => {
    if (!draft || !canSave || submitting || blockedByOtherPane(session.id)) return;
    setSubmitting(true);
    try {
      onSaved(await saveRoster(session, draft));
    } catch (e) {
      setError(`保存できませんでした。${e instanceof Error ? e.message : ''}`);
      setSubmitting(false);
    }
  };

  // 選手の番号とローテの番号は、いまの並びで数える
  const numbers = items.map((item, i) => items.slice(0, i + 1).filter(other =>
    other.kind === 'row' ? item.kind === 'row' : item.kind === 'head' && isRotation(other)).length);
  const rowCount = items.filter(item => item.kind === 'row').length;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 overlay-inset" onClick={() => { if (!edited) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="edit-roster-title" onClick={e => e.stopPropagation()}
        className="flex h-full w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-gray-800 dark:text-gray-100">
        <div className="flex items-center gap-3 border-b border-gray-200 px-4 py-2 dark:border-gray-700">
          <div className="min-w-0 flex-1">
            <h3 id="edit-roster-title" className="font-bold text-primary dark:text-accent">選手・順番の編集{loaded && `（${rowCount}名）`}</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">左端をつまんで動かします。採点メモも一緒に動きます。</p>
          </div>
          <button onClick={close} className={`${smallButton} bg-gray-100 px-4 text-gray-600 dark:bg-gray-700 dark:text-gray-200`}>キャンセル</button>
          <button onClick={() => void save()} disabled={!canSave || submitting}
            className="h-12 shrink-0 rounded-lg bg-accent px-6 text-sm font-bold text-white disabled:opacity-40">{submitting ? '保存中…' : '保存'}</button>
        </div>
        {error && <p role="alert" className="bg-red-50 px-4 py-2 text-sm text-danger dark:bg-red-900/20">{error}</p>}

        <div ref={scrollerRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3" style={{ gap: ROW_GAP }}>
          {items.map((item, i) => item.kind === 'head' ? (
            <div key={item.key} style={rowStyle(i)}
              className={`flex h-12 shrink-0 items-center gap-2 rounded-lg bg-gray-100 px-3 dark:bg-gray-700 ${dragging ? 'transition-transform' : ''}`}>
              <span className="shrink-0 text-sm font-bold text-gray-700 dark:text-gray-200">{isRotation(item) ? `ローテ${numbers[i]}` : 'ローテなし'}</span>
              {teamsEnabled ? (
                <input value={item.teamName} onChange={e => renameTeam(i, e.target.value)}
                  aria-label="団体名" placeholder="団体名（個人なら空欄）"
                  className="h-11 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 text-sm font-bold focus:border-accent focus:outline-none dark:border-gray-600 dark:bg-gray-800" />
              ) : <span className="flex-1" />}
              <button onClick={() => add(i)} className={`${smallButton} px-3 text-accent dark:text-sky-300`}>＋ 選手を追加</button>
            </div>
          ) : (
            <div key={item.key} ref={item.page === focusPage ? focusRef : undefined} style={rowStyle(i)}
              className={`flex h-12 shrink-0 items-center gap-1.5 rounded-lg bg-white dark:bg-gray-800 ${
                isDragged(i) ? 'relative z-10 shadow-xl ring-2 ring-accent' : dragging ? 'transition-transform' : ''}`}>
              <button {...handleProps(i)} aria-label={`${item.name || '選手'}を動かす`}
                className="flex h-12 w-14 shrink-0 cursor-grab items-center justify-center rounded-lg bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
              </button>
              <span className="w-7 shrink-0 text-center font-mono text-sm text-gray-500 dark:text-gray-400">{numbers[i]}</span>
              <input value={item.name} onChange={e => rename(i, e.target.value)} autoFocus={item.page === undefined}
                aria-label={`${numbers[i]}人目の選手名`} placeholder="選手名"
                className="h-12 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 text-base font-bold focus:border-accent focus:outline-none dark:border-gray-600 dark:bg-gray-700" />
              {item.hasContent && <span className="shrink-0 text-xs font-bold text-success">済</span>}
              <button onClick={() => move(i, i - 1)} disabled={i <= 1} aria-label="上へ" className={`${smallButton} w-11 text-gray-500 dark:text-gray-300`}>▲</button>
              <button onClick={() => move(i, i + 1)} disabled={i === items.length - 1} aria-label="下へ" className={`${smallButton} w-11 text-gray-500 dark:text-gray-300`}>▼</button>
              <button onClick={() => remove(i)} className={`${smallButton} px-3 text-danger`}>削除</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
