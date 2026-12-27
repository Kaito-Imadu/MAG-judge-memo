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
import { removeMemoPages, restoreMemoPages, type PageRemoval } from '../utils/memoPages';
import { useScrollToActive } from '../hooks/useScrollToActive';
import { useSheetHistory } from '../hooks/useSheetHistory';
import { useSheetNotice } from '../hooks/useSheetNotice';
import { useSheetClipboard } from '../hooks/useSheetClipboard';
import SheetNotice from '../components/SheetNotice';
import { releaseCut, sheetLabel } from '../utils/sheetClipboard';
import { planIndividualPages, planPasteHere } from '../utils/sheetPaste';
import { useSheetSelection, type SelectionMark } from '../hooks/useSheetSelection';
import { SelectMark, SelectionBar, SelectionHeaderButtons } from '../components/SheetSelection';
import { useSheetPageAction } from '../hooks/useSheetPageAction';
import { blockedByOtherPane } from '../utils/splitView';

// サムネイル描画用定数
const THUMB_W = 240;
const THUMB_H = 135;

interface AppPageState {
  currentPage: number;
  totalPages: number;
}

function ThumbCard({ page, rec, apparatus, eJudgeCount, isActive, mark, onClick, onDelete }: {
  page: number;
  rec: MemoRecord | undefined;
  apparatus: Apparatus;
  eJudgeCount: number;
  isActive: boolean;
  mark?: SelectionMark; // 選択中だけ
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
      <button onClick={onClick} disabled={mark === 'disabled'} aria-pressed={mark && mark === 'on'} className="relative w-full active:scale-95">
        <SheetThumbnail rec={rec} apparatus={apparatus} eJudgeCount={eJudgeCount} mode="individual"
          width={THUMB_W} height={THUMB_H} />
        <SelectMark mark={mark} />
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
        {!mark && (
          <button onClick={onDelete}
            className="text-danger text-xs font-bold px-3 min-h-[44px] rounded hover:bg-red-50 dark:hover:bg-red-900/20">
            削除
          </button>
        )}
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
  const [deletedPage, setDeletedPage] = useState<{ removals: PageRemoval[]; total: number; apparatus: Apparatus } | null>(null);
  const selection = useSheetSelection();
  const [sheetRevision, setSheetRevision] = useState(0);
  const { sheetRef, busy, run } = useSheetPageAction();
  const { removing, dropping, notice, notify, remove, closeNotice } = useSheetNotice();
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
    selection.stop();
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
    return run(() => removePages([page]));
  };

  const removePages = async (pages: number[]) => {
    const { removals, records } = await removeMemoPages({ sessionId: sessionId!, apparatus }, pages);
    // すべて消したときは、白紙の1ページ目になる
    const count = Math.max(1, totalPages - pages.length);
    setPageRecords(records);
    setDeletedPage({ removals, total: totalPages, apparatus });
    updateAppState(apparatus, {
      totalPages: count,
      currentPage: Math.min(currentPage - pages.filter(page => page < currentPage).length, count),
    });
    setSheetRevision(v => v + 1);
  };

  const deleteSheet = () => {
    if (!sessionId || blockedByOtherPane(sessionId)) return;
    const label = `${apparatus} の ${currentPage}ページ目`;
    if (!window.confirm(`${label}を削除しますか？`)) return;
    return run(() => remove(`${label}を削除しました`, () => removePages([currentPage])));
  };

  const undoDeletePage = () => {
    if (!sessionId || !deletedPage || deletedPage.apparatus !== apparatus || blockedByOtherPane(sessionId)) return;
    return run(async () => {
      const { removals, total } = deletedPage;
      const { records } = await restoreMemoPages({ sessionId, apparatus }, removals);
      await releaseCut(removals.map(r => r.record));
      setPageRecords(records);
      updateAppState(apparatus, {
        // すべて消した後の白紙は、何も書いていなければ数えない
        totalPages: Math.max(total, totalPages === 1 ? 1 : totalPages + removals.length, ...records.filter(r => r.apparatus === apparatus).map(r => r.pageNumber)),
        currentPage: Math.min(...removals.map(r => r.page)),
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

  const pageId = (page: number) => `individual:${sessionId}:${apparatus}:${page}`;
  const sheetAt = (page: number) => ({ recordId: pageId(page), name: '', label: sheetLabel('', apparatus, page) });
  const selectedPages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(page => selection.has(pageId(page)));
  const leaveList = () => setShowPageList(false);
  const cutPages = (pages: number[], leave?: () => void) => {
    if (blockedByOtherPane(sessionId)) return;
    return cut(pages.map(sheetAt), () => removePages(pages), { animate: pages.includes(currentPage), leaveList: leave });
  };
  const pasteHere = () => paste(sessionId, held => planPasteHere(session, held, {
    id: recordId, sessionId, athleteName: '', apparatus, pageNumber: currentPage,
  }), {
    open: refreshRecords,
    undone: async () => {
      await refreshRecords();
      setApparatus(apparatus);
      updateAppState(apparatus, { currentPage });
    },
  });
  // 新しいページは、コピー元と同じ種目に作る
  const pasteAsNewPages = () => {
    if (blockedByOtherPane(sessionId)) return;
    return paste(sessionId, async held => {
      const saved = new Set((await db.memoRecords.where('sessionId').equals(sessionId).toArray()).map(r => r.apparatus));
      return planIndividualPages(session, held, a => {
        const last = getAppState(a).totalPages;
        return last === 1 && !saved.has(a) ? 0 : last;
      });
    }, {
      open: async ({ records }) => {
        await refreshRecords();
        // 種目ごとに、貼り付けた最初のページを開いておく
        for (const r of [...records].reverse()) {
          const last = Math.max(...records.filter(x => x.apparatus === r.apparatus).map(x => x.pageNumber));
          updateAppState(r.apparatus, { currentPage: r.pageNumber, totalPages: last });
        }
        setApparatus(records[0].apparatus);
        setDeletedPage(null);
        setShowPageList(false);
      },
      undone: async () => {
        await refreshRecords();
        setPageStateByApp(pageStateByApp);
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
      <div className={`h-full ${dropping ? 'sheet-removing' : arriving ? 'sheet-arriving' : ''}`} inert={sheetCovered}>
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
            clipboard={{
              clip, onCopy: () => copy([sheetAt(currentPage)]), onCut: () => cutPages([currentPage]),
              onPasteHere: pasteHere, onPasteAll: pasteAsNewPages, pasteAllLabel: '新しいページに貼り付け',
            }}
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
                <SelectionHeaderButtons selection={selection} clip={clip}
                  canSelect={recsForApp.some(hasMemoContent)} onPaste={pasteAsNewPages} />
                {!selection.selecting && <>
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
                </>}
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
                      mark={selection.mark(pageId(page), hasMemoContent(rec))}
                      onClick={() => {
                        if (!selection.selecting) jumpToPage(page);
                        else if (hasMemoContent(rec)) selection.toggle(pageId(page));
                      }}
                      onDelete={() => deletePage(page)}
                    />
                  );
                })}
              </div>
            </div>
            <SelectionBar selection={selection} visibleIds={recsForApp.filter(hasMemoContent).map(r => r.id)}
              onCopy={() => copy(selectedPages.map(sheetAt), leaveList)} onCut={() => cutPages(selectedPages, leaveList)} />
          </div>
        </div>
      )}
    </div>
  );
}
