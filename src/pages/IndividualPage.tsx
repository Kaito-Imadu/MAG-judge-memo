import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { db } from '../db/database';
import type { Session, MemoRecord } from '../db/database';
import type { Apparatus } from '../types';
import JudgeSheet from '../components/JudgeSheet';
import SheetGate from '../components/SheetGate';
import MissingSession from '../components/MissingSession';
import SheetThumbnail from '../components/SheetThumbnail';
import { hasMemoContent } from '../utils/memoContent';
import { removeMemoPage, restoreMemoPage, type PageRemoval } from '../utils/memoPages';
import { useScrollToActive } from '../hooks/useScrollToActive';
import { useSheetHistory } from '../hooks/useSheetHistory';
import { useSheetNotice } from '../hooks/useSheetNotice';
import { useSheetClipboard } from '../hooks/useSheetClipboard';
import SheetNotice from '../components/SheetNotice';
import { releaseCut, sheetLabel } from '../utils/sheetClipboard';
import { useSheetPageAction } from '../hooks/useSheetPageAction';
import { blockedByOtherPane } from '../utils/splitView';

// サムネイル描画用定数
const THUMB_W = 240;
const THUMB_H = 135;

interface AppPageState {
  currentPage: number;
  totalPages: number;
}

function ThumbCard({ page, rec, apparatus, eJudgeCount, isActive, onClick, onDelete }: {
  page: number;
  rec: MemoRecord | undefined;
  apparatus: Apparatus;
  eJudgeCount: number;
  isActive: boolean;
  onClick: () => void;
  onDelete: () => void;
}) {
  const cardRef = useScrollToActive(isActive);
  return (
    <div ref={cardRef}
      className={`flex flex-col items-center gap-0.5 p-1 rounded-lg border-2 transition-all
                  ${
        isActive
          ? 'border-accent bg-accent/5 shadow-md'
          : 'border-gray-200 dark:border-gray-700 hover:border-accent/50 hover:shadow'
      }`}>
      <button onClick={onClick} className="w-full active:scale-95">
        <SheetThumbnail rec={rec} apparatus={apparatus} eJudgeCount={eJudgeCount} mode="individual"
          width={THUMB_W} height={THUMB_H} />
      </button>
      <div className="flex items-center gap-1 w-full px-1">
        <button onClick={onClick} className={`min-h-[44px] min-w-[44px] text-left text-xs font-bold ${isActive ? 'text-accent' : 'text-gray-500'}`}>
          #{page}
        </button>
        {hasMemoContent(rec) ? (
          <span className="text-success text-[10px] font-bold ml-auto">済</span>
        ) : (
          <span className="text-gray-400 text-[10px] ml-auto">未記入</span>
        )}
        <button onClick={onDelete}
          className="text-danger text-xs font-bold px-3 min-h-[44px] rounded hover:bg-red-50 dark:hover:bg-red-900/20">
          削除
        </button>
      </div>
    </div>
  );
}

// 既存レコードから種目別ページ状態の初期値を構築
function initStateFromRecords(recs: MemoRecord[]): Partial<Record<Apparatus, AppPageState>> {
  const byApp: Partial<Record<Apparatus, AppPageState>> = {};
  for (const r of recs) {
    const cur = byApp[r.apparatus];
    const maxPage = cur ? Math.max(cur.totalPages, r.pageNumber) : r.pageNumber;
    byApp[r.apparatus] = { currentPage: maxPage, totalPages: maxPage };
  }
  return byApp;
}

export default function IndividualPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null>(null);
  const [missing, setMissing] = useState(false);
  const [apparatus, setApparatus] = useState<Apparatus>('FX');
  const [pageStateByApp, setPageStateByApp] = useState<Partial<Record<Apparatus, AppPageState>>>({});
  const [showPageList, setShowPageList] = useState(false);
  const [pageRecords, setPageRecords] = useState<MemoRecord[]>([]);
  const [deletedPage, setDeletedPage] = useState<(PageRemoval & { apparatus: Apparatus }) | null>(null);
  const [sheetRevision, setSheetRevision] = useState(0);
  const { sheetRef, busy, run } = useSheetPageAction();
  const { removing, notice, notify, remove, closeNotice } = useSheetNotice();
  const { clip, arriving, pasteRevision, copy, cut, paste, undoPaste } = useSheetClipboard({ run, notify, remove, closeNotice });

  // 現在の種目のページ状態を取得（未設定なら {1, 1}）
  const getAppState = (a: Apparatus): AppPageState =>
    pageStateByApp[a] ?? { currentPage: 1, totalPages: 1 };
  const { currentPage, totalPages } = getAppState(apparatus);

  // ページ番号を振り直すと sheetRevision が変わり、履歴は最初からになる
  const history = useSheetHistory(session ? `${apparatus}:${currentPage}` : null, { resetKey: sheetRevision });
  const openVisited = (sheet: string) => run(() => {
    const [a, page] = sheet.split(':') as [Apparatus, string];
    setApparatus(a);
    updateAppState(a, { currentPage: Number(page) });
  });

  const updateAppState = (a: Apparatus, patch: Partial<AppPageState>) => {
    setPageStateByApp(prev => ({
      ...prev,
      [a]: { ...(prev[a] ?? { currentPage: 1, totalPages: 1 }), ...patch },
    }));
  };

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    (async () => {
      const s = await db.sessions.get(sessionId);
      if (cancelled) return;
      const recs = await db.memoRecords.where('sessionId').equals(sessionId).toArray();
      if (cancelled) return;
      recs.sort((a, b) => a.pageNumber - b.pageNumber);
      setPageRecords(recs);
      setPageStateByApp(initStateFromRecords(recs));
      // 最後に記入した種目から再開する
      const latest = recs.filter(hasMemoContent).sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))[0];
      if (latest) setApparatus(latest.apparatus);
      if (s) setSession(s);
      setMissing(!s);
    })();
    return () => { cancelled = true; };
  }, [sessionId]);

  const refreshRecords = async () => {
    if (!sessionId) return [] as MemoRecord[];
    const recs = await db.memoRecords.where('sessionId').equals(sessionId).toArray();
    recs.sort((a, b) => a.pageNumber - b.pageNumber);
    setPageRecords(recs);
    return recs;
  };

  const openPageList = () => run(async () => {
    await refreshRecords();
    setShowPageList(true);
  });

  const jumpToPage = (page: number) => {
    updateAppState(apparatus, { currentPage: page });
    setShowPageList(false);
  };

  const deletePage = (page: number) => {
    if (sessionId && blockedByOtherPane(sessionId)) return;
    if (!sessionId || totalPages <= 1 || !window.confirm(`${apparatus} の #${page} を削除しますか？`)) return;
    closeNotice();
    return run(() => removePage(page));
  };

  const removePage = async (page: number) => {
    const { removal, records } = await removeMemoPage({ sessionId: sessionId!, apparatus }, page);
    // 最後の1枚を消したときは、白紙の1ページ目になる
    const count = Math.max(1, totalPages - 1);
    setPageRecords(records);
    setDeletedPage({ ...removal, apparatus });
    updateAppState(apparatus, {
      totalPages: count,
      currentPage: currentPage > page ? currentPage - 1 : Math.min(currentPage, count),
    });
    setSheetRevision(v => v + 1);
  };

  const deleteSheet = () => {
    if (!sessionId || blockedByOtherPane(sessionId)) return;
    const label = `${apparatus} の ${currentPage}ページ目`;
    if (!window.confirm(`${label}を削除しますか？`)) return;
    return run(() => remove(`${label}を削除しました`, () => removePage(currentPage)));
  };

  const undoDeletePage = () => {
    if (!sessionId || !deletedPage || deletedPage.apparatus !== apparatus || blockedByOtherPane(sessionId)) return;
    return run(async () => {
      const { records } = await restoreMemoPage({ sessionId, apparatus }, deletedPage);
      await releaseCut(deletedPage.record);
      setPageRecords(records);
      // 最後の1枚を消した後の白紙は、何も書いていなければ数えない
      const lastPage = Math.max(deletedPage.page, ...records.filter(r => r.apparatus === apparatus).map(r => r.pageNumber));
      updateAppState(apparatus, {
        totalPages: totalPages === 1 ? lastPage : totalPages + 1,
        currentPage: deletedPage.page,
      });
      closeNotice();
      setDeletedPage(null);
      setSheetRevision(v => v + 1);
    });
  };

  if (missing) return <MissingSession />;
  if (!session || !sessionId || session.id !== sessionId) return null;

  const recordId = `individual:${sessionId}:${apparatus}:${currentPage}`;

  const goPrev = () => run(() => updateAppState(apparatus, { currentPage: Math.max(1, currentPage - 1) }));
  const goNext = () => run(() => updateAppState(apparatus, { currentPage: Math.min(totalPages, currentPage + 1) }));
  const addPage = () => run(() => {
    setDeletedPage(null);
    closeNotice();
    const newPage = totalPages + 1;
    updateAppState(apparatus, { currentPage: newPage, totalPages: newPage });
    setShowPageList(false);
  });

  const handleApparatusChange = (a: Apparatus) => {
    closeNotice();
    setApparatus(a);
  };

  const thisSheet = { recordId, name: '', label: sheetLabel('', apparatus, currentPage) };
  const cutSheet = () => {
    if (!blockedByOtherPane(sessionId)) return cut(thisSheet, () => removePage(currentPage));
  };
  const emptyRecord = (a: Apparatus, page: number): MemoRecord => ({
    id: `individual:${sessionId}:${a}:${page}`, sessionId, athleteName: '', apparatus: a, pageNumber: page,
    strokes: [], updatedAt: new Date(),
  });
  const pasteHere = () => paste(emptyRecord(apparatus, currentPage), session.eJudgeCount, {
    open: refreshRecords,
    undone: async () => {
      await refreshRecords();
      setApparatus(apparatus);
      updateAppState(apparatus, { currentPage });
    },
  });
  // 新しいページは、コピー元と同じ種目に作る
  const pasteAsNewPage = async () => {
    if (!clip || blockedByOtherPane(sessionId)) return;
    const a = clip.record.apparatus;
    const before = getAppState(a);
    const page = before.totalPages === 1 &&
      await db.memoRecords.where('[sessionId+apparatus]').equals([sessionId, a]).count() === 0 ? 1 : before.totalPages + 1;
    return paste(emptyRecord(a, page), session.eJudgeCount, {
      open: async () => {
        await refreshRecords();
        setApparatus(a);
        updateAppState(a, { currentPage: page, totalPages: page });
        setDeletedPage(null);
      },
      undone: async () => {
        await refreshRecords();
        updateAppState(a, before);
        setApparatus(apparatus);
      },
    });
  };

  const recsForApp = pageRecords.filter(r => r.apparatus === apparatus);

  const pageNav = (
    <>
      <div className="w-px h-4 bg-gray-300" />
      <button onClick={goPrev} disabled={currentPage <= 1}
        className="px-1.5 py-0.5 rounded text-xs bg-white dark:bg-gray-700 text-gray-500 disabled:opacity-30 min-h-[44px]">
        ◀
      </button>
      <button onClick={openPageList} title="ページ一覧を開く"
        className="text-xs text-gray-600 dark:text-gray-300 font-mono min-w-[40px] text-center
                   hover:bg-gray-200 dark:hover:bg-gray-600 rounded px-1 py-0.5 min-h-[44px]">
        {currentPage} / {totalPages}
      </button>
      <button onClick={goNext} disabled={currentPage >= totalPages}
        className="px-1.5 py-0.5 rounded text-xs bg-white dark:bg-gray-700 text-gray-500 disabled:opacity-30 min-h-[44px]">
        ▶
      </button>
      <button onClick={openPageList}
        className="px-2 py-0.5 rounded text-xs bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 font-bold min-h-[44px]
                   hover:bg-gray-200 dark:hover:bg-gray-600">
        一覧
      </button>
      <button onClick={addPage} title="次のページを追加" aria-label="次のページを追加"
        className="px-2 py-0.5 rounded text-xs bg-accent text-white font-bold min-h-[44px]">
        + <span className="toolbar-label">次のページ</span>
      </button>
    </>
  );

  const sheetCovered = showPageList;

  return (
    <div className="relative h-full" inert={busy}>
      <div className={`h-full ${removing ? 'sheet-removing' : arriving ? 'sheet-arriving' : ''}`} inert={sheetCovered}>
        <SheetGate recordId={recordId} onOpenList={openPageList} onHome={() => navigate('/')}>
          <JudgeSheet
            key={`${recordId}:${sheetRevision}:${pasteRevision}`}
            ref={sheetRef}
            apparatus={apparatus}
            eJudgeCount={session.eJudgeCount}
            recordId={recordId}
            sessionId={sessionId}
            sessionName={session.name}
            mode="individual"
            athleteName=""
            pageNumber={currentPage}
            showApparatusTabs={true}
            toolbarExtra={pageNav}
            onHistoryBack={history.previous === undefined ? undefined : () => openVisited(history.previous)}
            onHistoryForward={history.next === undefined ? undefined : () => openVisited(history.next)}
            onDelete={deleteSheet}
            clipboard={{ clip, onCopy: () => copy(thisSheet), onCut: cutSheet, onPasteHere: pasteHere, onPasteAsNewPage: pasteAsNewPage }}
            onHome={() => navigate('/')}
            onApparatusChange={handleApparatusChange}
            suppressSave={sheetCovered || removing}
          />
        </SheetGate>
      </div>
      <SheetNotice
        notice={sheetCovered || (notice?.kind === 'removed' && deletedPage?.apparatus !== apparatus) ? null : notice}
        onUndo={{ removed: undoDeletePage, pasted: undoPaste }} onClose={closeNotice} />

      {/* サムネイル付きページ一覧パネル */}
      {showPageList && (
        <div className="absolute inset-0 z-50 flex overlay-inset">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowPageList(false)} />

          <div className="relative m-auto w-[90vw] max-w-[900px] max-h-full bg-white dark:bg-gray-800
                          rounded-xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-2 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-1 shrink-0">
              <h3 className="font-bold text-gray-700 dark:text-gray-300">
                {apparatus} のページ一覧
              </h3>
              <div className="flex items-center gap-2">
                <button onClick={addPage}
                  className="px-3 py-1.5 min-h-[44px] rounded-lg bg-accent text-white font-bold text-sm">
                  + ページ追加
                </button>
                {deletedPage?.apparatus === apparatus && (
                  <button onClick={undoDeletePage}
                    className="px-4 py-1.5 min-h-[44px] rounded-lg bg-amber-100 text-amber-700 font-bold text-sm
                               dark:bg-amber-900/30 dark:text-amber-300">
                    削除を取り消し
                  </button>
                )}
                <button onClick={() => setShowPageList(false)}
                  className="text-gray-400 hover:text-gray-600 text-xl min-w-[44px] min-h-[44px] flex items-center justify-center">
                  ×
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              <div className="grid gap-2"
                style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${THUMB_W + 12}px), 1fr))` }}>
                {/* 上が最新（高いページ番号が上）になるよう逆順 */}
                {Array.from({ length: totalPages }, (_, i) => totalPages - i).map(page => {
                  const rec = recsForApp.find(r => r.pageNumber === page);
                  return (
                    <ThumbCard
                      key={page}
                      page={page}
                      rec={rec}
                      apparatus={apparatus}
                      eJudgeCount={session.eJudgeCount}
                      isActive={page === currentPage}
                      onClick={() => jumpToPage(page)}
                      onDelete={() => deletePage(page)}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
