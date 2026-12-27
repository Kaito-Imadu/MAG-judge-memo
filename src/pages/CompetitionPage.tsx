import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { db } from '../db/database';
import type { Session, MemoRecord, Rotation } from '../db/database';
import type { Apparatus } from '../types';
import JudgeSheet from '../components/JudgeSheet';
import SheetGate from '../components/SheetGate';
import SheetThumbnail from '../components/SheetThumbnail';
import RankingModal from '../components/RankingModal';
import MissingSession from '../components/MissingSession';
import AddRotationModal from '../components/AddRotationModal';
import EditRotationModal from '../components/EditRotationModal';
import { calcFinal, getEFinal, getBonusValue, formatScore, formatNatural, formatBonus, E_FINAL_DECIMALS, FINAL_SCORE_DECIMALS } from '../utils/scoreCalc';
import { rankBy } from '../hooks/useSessionScores';
import { hasMemoContent } from '../utils/memoContent';
import { readSessionPages, removeMemoPages, restoreMemoPages, type PageRemoval } from '../utils/memoPages';
import { useSheetHistory } from '../hooks/useSheetHistory';
import { useSheetNotice } from '../hooks/useSheetNotice';
import { useSheetClipboard } from '../hooks/useSheetClipboard';
import SheetNotice from '../components/SheetNotice';
import { releaseCut, sheetLabel } from '../utils/sheetClipboard';
import { planCompetitionPages, planPasteHere } from '../utils/sheetPaste';
import { useSheetSelection, type SelectionMark } from '../hooks/useSheetSelection';
import { SelectMark, SelectionBar, SelectionHeaderButtons } from '../components/SheetSelection';
import PasteTeamModal from '../components/PasteTeamModal';
import { useSheetPageAction } from '../hooks/useSheetPageAction';
import { blockedByOtherPane } from '../utils/splitView';
import { useScrollToActive } from '../hooks/useScrollToActive';

// サムネイル描画用定数（内部解像度。表示は列幅にフィット）
const THUMB_W = 420;
const THUMB_H = 252;

// サムネイルカード
function ThumbCard({ rec, name, apparatus, eJudgeCount, isActive, mark, onClick, onDelete, rank }: {
  rec: MemoRecord | undefined;
  name: string;
  apparatus: Apparatus;
  eJudgeCount: number;
  isActive: boolean;
  mark?: SelectionMark; // 選択中だけ
  onClick: () => void;
  onDelete: () => void;
  rank?: number;
}) {
  const ds = rec?.digitalScores;
  const eFinalVal = ds ? getEFinal(ds) : undefined;
  const finalVal = ds ? calcFinal(ds, apparatus) : undefined;
  const bonus = getBonusValue(ds, apparatus);
  const decimals = E_FINAL_DECIMALS;
  const cardRef = useScrollToActive(isActive);

  return (
    <div ref={cardRef}
      className={`flex flex-col items-center gap-0.5 p-1 rounded-lg border-2 transition-all
                  ${
        isActive
          ? 'border-accent bg-accent/5 shadow-md'
          : 'border-gray-200 dark:border-gray-700 hover:border-accent/50 hover:shadow'
      }`}>
      <button onClick={onClick} disabled={mark === 'disabled'} aria-pressed={mark && mark === 'on'} className="w-full active:scale-95 relative">
        <SheetThumbnail rec={rec} apparatus={apparatus} eJudgeCount={eJudgeCount} mode="competition"
          width={THUMB_W} height={THUMB_H} />
        {rank !== undefined && (
          <span
            className={`absolute top-1 left-1 px-1.5 py-0.5 rounded-md text-xs font-bold leading-tight shadow
                        ${rank === 1 ? 'bg-yellow-400 text-yellow-900' :
                          rank === 2 ? 'bg-gray-300 text-gray-800' :
                          rank === 3 ? 'bg-amber-600 text-white' :
                                       'bg-primary text-white'}`}
          >
            {rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `${rank}位`}
          </span>
        )}
        <SelectMark mark={mark} />
      </button>
      {/* 行1: 選手名 + 状態 + 削除 */}
      <div className="flex items-center gap-1 w-full px-1 mt-1">
        <button onClick={onClick}
          className={`text-sm font-bold truncate flex-1 text-left ${
            name
              ? (isActive ? 'text-accent' : 'text-gray-700 dark:text-gray-200')
              : 'text-gray-400'
          }`}>
          {name || '選手名未入力'}
        </button>
        {hasMemoContent(rec) && (
          <span className="text-success text-[11px] font-bold shrink-0">済</span>
        )}
        {!mark && (
          <button onClick={onDelete}
            className="text-danger text-xs font-bold px-3 min-h-[44px] rounded hover:bg-red-50 dark:hover:bg-red-900/20 shrink-0">
            削除
          </button>
        )}
      </div>
      {/* 行2: スコア（デジタルスコアがある時のみ）*/}
      {ds && (
        <div className="flex items-center gap-2 w-full px-1 text-xs font-mono text-gray-600 dark:text-gray-400">
          <span>D <span className="font-bold text-gray-800 dark:text-gray-200">{formatNatural(ds.d) || '-'}</span></span>
          <span>E <span className="font-bold text-gray-800 dark:text-gray-200">{formatScore(eFinalVal, decimals) || '-'}</span></span>
          <span>ND <span className="font-bold text-gray-800 dark:text-gray-200">{formatNatural(ds.nd ?? 0)}</span></span>
          {bonus > 0 && <span className="text-success font-bold">{formatBonus(bonus)}</span>}
          <span className="ml-auto text-primary dark:text-accent font-bold text-sm">{formatScore(finalVal, FINAL_SCORE_DECIMALS) || '-'}</span>
        </div>
      )}
    </div>
  );
}

export default function CompetitionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null>(null);
  const [missing, setMissing] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [showPageList, setShowPageList] = useState(false);
  const [pageRecords, setPageRecords] = useState<MemoRecord[]>([]);
  const [rotations, setRotations] = useState<Rotation[]>([]);
  const [deletedPage, setDeletedPage] = useState<{ removals: PageRemoval[]; total: number } | null>(null);
  const selection = useSheetSelection();
  const [choosingTeam, setChoosingTeam] = useState(false);
  const [showRanking, setShowRanking] = useState(false);
  const [showAddRotation, setShowAddRotation] = useState(false);
  const [editingRotation, setEditingRotation] = useState<Rotation | null>(null);
  const [pageListSort, setPageListSort] = useState<'order' | 'rank'>('order');
  const [rankKey, setRankKey] = useState<'final' | 'd' | 'eFinal' | 'nd'>('final');
  const [pageListQuery, setPageListQuery] = useState('');
  const [nameEdits, setNameEdits] = useState<Record<number, string>>({});
  const [sheetRevision, setSheetRevision] = useState(0);
  const { sheetRef, busy, run } = useSheetPageAction();
  const { removing, dropping, notice, notify, remove, closeNotice } = useSheetNotice();
  const { clip, arriving, pasteRevision, copy, cut, paste, undoPaste } = useSheetClipboard({ run, notify, remove, closeNotice });
  // ページ番号を振り直すと sheetRevision が変わり、履歴は最初からになる
  const history = useSheetHistory(session ? String(currentPage) : null, { resetKey: sheetRevision });
  const openVisited = (page: string) => run(() => setCurrentPage(Number(page)));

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
      const rots = await db.rotations.where('sessionId').equals(sessionId).toArray();
      if (cancelled) return;
      rots.sort((a, b) => a.order - b.order);
      setRotations(rots);
      if (s) setSession(s);
      setMissing(!s?.apparatus);
      const maxPage = recs.length > 0 ? Math.max(...recs.map(r => r.pageNumber)) : 0;
      const total = Math.max(1, maxPage);
      setTotalPages(total);
      // 最後に記入したページから再開する。まだ何も書いていなければ 1 人目
      setCurrentPage(recs.findLast(hasMemoContent)?.pageNumber ?? 1);
      // セッション作成直後 (?new=1) はローテ追加モーダルを自動表示
      if (searchParams.get('new') === '1' && recs.length === 0) {
        setShowAddRotation(true);
        // クエリパラメータをクリア
        const next = new URLSearchParams(searchParams);
        next.delete('new');
        setSearchParams(next, { replace: true });
      }
    })();
    return () => { cancelled = true; };
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 一覧の検索用: ページ番号 → 選手名。
  // 保存済みレコードの digitalAthleteName を優先し、未入力ならローテ登録時の名前を使う。
  const pageAthleteName = useCallback((page: number): string => {
    const rec = pageRecords.find(r => r.pageNumber === page);
    const saved = (rec?.digitalAthleteName ?? '').trim();
    if (saved) return saved;
    const rot = rec?.rotationId
      ? rotations.find(r => r.id === rec.rotationId)
      : rotations.find(r => page >= r.startPage && page < r.startPage + r.athletes.length);
    if (!rot) return '';
    return (rot.athletes[page - rot.startPage] ?? '').trim();
  }, [pageRecords, rotations]);

  const pageListQueryNorm = pageListQuery.trim().toLowerCase();
  const matchesPageQuery = useCallback((page: number): boolean => {
    if (!pageListQueryNorm) return true;
    return pageAthleteName(page).toLowerCase().includes(pageListQueryNorm);
  }, [pageAthleteName, pageListQueryNorm]);

  const applyPages = ({ records, rotations }: Awaited<ReturnType<typeof readSessionPages>>) => {
    setPageRecords(records);
    setRotations(rotations);
    setNameEdits({});
    return records;
  };

  const refreshRecords = async () => {
    if (!sessionId) return [];
    return applyPages(await db.transaction('r', db.memoRecords, db.rotations, () => readSessionPages(sessionId)));
  };

  const syncPages = async () => {
    const records = await refreshRecords();
    setTotalPages(prev => Math.max(prev, records.at(-1)?.pageNumber ?? 1));
  };

  const openPageList = () => run(async () => {
    await syncPages();
    setPageListQuery('');
    selection.stop();
    setShowPageList(true);
  });

  const openAddRotation = () => run(async () => {
    await syncPages();
    setShowPageList(false);
    setShowAddRotation(true);
  });

  const showUpdatedRotation = (firstPage: number) => run(async () => {
    const records = await refreshRecords();
    const count = records.at(-1)?.pageNumber ?? 1;
    setTotalPages(count);
    setCurrentPage(Math.min(firstPage, count));
    setSheetRevision(v => v + 1);
    setDeletedPage(null);
    closeNotice();
    setShowAddRotation(false);
    setEditingRotation(null);
  });

  const jumpToPage = (page: number) => {
    setCurrentPage(page);
    setShowPageList(false);
  };

  const deletePage = (page: number) => {
    if (sessionId && blockedByOtherPane(sessionId)) return;
    if (!sessionId || totalPages <= 1 || !window.confirm('このページのメモも含めて削除しますか？')) return;
    closeNotice();
    return run(() => removePages([page]));
  };

  const removePages = async (pages: number[]) => {
    const { removals, ...rest } = await removeMemoPages({ sessionId: sessionId! }, pages);
    // すべて消したときは、白紙の1ページ目になる
    const count = Math.max(1, totalPages - pages.length);
    applyPages(rest);
    setDeletedPage({ removals, total: totalPages });
    setTotalPages(count);
    setCurrentPage(prev => Math.min(prev - pages.filter(page => page < prev).length, count));
    setSheetRevision(v => v + 1);
  };

  const deleteSheet = () => {
    if (!sessionId || blockedByOtherPane(sessionId)) return;
    const name = (nameEdits[currentPage] ?? '').trim() || pageAthleteName(currentPage);
    const label = name ? `「${name}」の採点画面` : `${currentPage}ページ目の採点画面`;
    if (!window.confirm(`${label}を削除しますか？`)) return;
    return run(() => remove(`${label}を削除しました`, () => removePages([currentPage])));
  };

  const undoDeletePage = () => {
    if (!sessionId || !deletedPage || blockedByOtherPane(sessionId)) return;
    return run(async () => {
      const { removals, total } = deletedPage;
      const restored = await restoreMemoPages({ sessionId }, removals);
      await releaseCut(removals.map(r => r.record));
      // ここから setSheetRevision まで await を挟まない。選手名だけが先に変わると、
      // 開いている用紙がその名前で自動保存され、戻した記録を上書きする
      const records = applyPages(restored);
      // すべて消した後の白紙は、何も書いていなければ数えない
      setTotalPages(prev => Math.max(total, records.at(-1)?.pageNumber ?? 1, prev === 1 ? 1 : prev + removals.length));
      closeNotice();
      setCurrentPage(Math.min(...removals.map(r => r.page)));
      setDeletedPage(null);
      setSheetRevision(v => v + 1);
    });
  };

  if (missing) return <MissingSession />;
  if (!session?.apparatus || !sessionId || session.id !== sessionId) return null;

  const recordId = `comp:${sessionId}:${currentPage}`;

  const goPrev = () => run(() => setCurrentPage(p => Math.max(1, p - 1)));
  const goNext = () => run(() => setCurrentPage(p => Math.min(totalPages, p + 1)));
  const addPage = () => run(() => {
    const newPage = totalPages + 1;
    setTotalPages(newPage);
    setCurrentPage(newPage);
    setDeletedPage(null);
    closeNotice();
    setShowPageList(false);
  });

  // ページ → ローテーション解決（rotationId直接 / 無ければ startPage 範囲でフォールバック）
  const resolveRotation = (record: MemoRecord | undefined, pageNo: number): Rotation | undefined => {
    if (record?.rotationId) {
      const direct = rotations.find(r => r.id === record.rotationId);
      if (direct) return direct;
    }
    return rotations.find(r =>
      pageNo >= r.startPage && pageNo < r.startPage + r.athletes.length,
    );
  };

  // 現在ページのローテーション（団体名表示用）
  const currentRecord = pageRecords.find(r => r.pageNumber === currentPage);
  const currentRotation = resolveRotation(currentRecord, currentPage);
  const currentTeamName = currentRotation?.teamName;
  // 団体設定ができる前のセッションでも、団体が登録済みなら編集できるようにする
  const teamsEnabled = !!session?.teamScoring || rotations.some(r => r.teamName);

  const digitalNameDraft = nameEdits[currentPage] ?? currentRecord?.digitalAthleteName ?? '';

  // Canvas ヘッダーに重ねる「選手名」直接入力欄 + 団体名バッジ
  // 「FX ゆか」ラベル(おおよそ x=10 + 80px)の右側に配置するため左パディングを取る
  const headerOverlay = (
    <div className="flex items-center gap-2 pl-32 pr-3 h-full">
      {currentTeamName && (
        <span
          className="max-w-[38%] truncate px-2 py-1 rounded-md border border-gray-400 dark:border-gray-500
                     bg-white/90 dark:bg-gray-800/80 text-gray-700 dark:text-gray-200
                     text-xs font-bold whitespace-nowrap min-h-[28px] flex items-center"
        >
          {currentTeamName}
        </span>
      )}
      <input
        type="text"
        aria-label="選手名"
        value={digitalNameDraft}
        onChange={e => {
          const name = e.target.value;
          setNameEdits(prev => ({ ...prev, [currentPage]: name }));
        }}
        placeholder="選手名"
        className="px-2 py-1 text-base font-bold rounded bg-white/90 dark:bg-gray-800/80 border border-gray-300 dark:border-gray-600 dark:text-gray-100 min-h-[36px] min-w-0 w-56 focus:outline-none focus:border-accent"
      />
    </div>
  );

  const pageId = (page: number) => `comp:${sessionId}:${page}`;
  const sheetAt = (page: number) => {
    const name = (nameEdits[page] ?? '').trim() || pageAthleteName(page);
    return { recordId: pageId(page), name, label: sheetLabel(name, session.apparatus!, page) };
  };
  const cutPages = (pages: number[], leaveList?: () => void) => {
    if (blockedByOtherPane(sessionId)) return;
    return cut(pages.map(sheetAt), () => removePages(pages), { animate: pages.includes(currentPage), leaveList });
  };
  // 名簿の枠に貼るときは、その枠の選手名と所属を保つ
  const pasteHere = () => paste(sessionId, held => planPasteHere(session, held, {
    id: recordId, sessionId, athleteName: '', apparatus: session.apparatus!, pageNumber: currentPage,
    digitalAthleteName: sheetAt(currentPage).name || held.items[0].name, rotationId: currentRotation?.id,
  }), {
    open: refreshRecords,
    undone: async () => { await refreshRecords(); setCurrentPage(currentPage); },
  });
  const pasteAsNewPages = (teamName?: string) => {
    setChoosingTeam(false);
    if (blockedByOtherPane(sessionId)) return;
    return paste(sessionId, async held => {
      // まだ何も書いていないセッションでは、白紙の1ページ目から入れる
      const empty = totalPages === 1 && await db.memoRecords.where('sessionId').equals(sessionId).count() === 0;
      return planCompetitionPages(session, held, empty ? 0 : totalPages, teamName);
    }, {
      open: async ({ records }) => {
        await refreshRecords();
        setTotalPages(records.at(-1)!.pageNumber);
        setCurrentPage(records[0].pageNumber);
        setDeletedPage(null);
        setShowPageList(false);
      },
      undone: async () => {
        await refreshRecords();
        setTotalPages(totalPages);
        setCurrentPage(currentPage);
      },
    });
  };
  const startPaste = () => { if (teamsEnabled) setChoosingTeam(true); else void pasteAsNewPages(); };
  const teamNames = [...new Set(rotations.map(r => r.teamName?.trim() ?? '').filter(Boolean))];

  // 一覧での選択。名前だけ登録したページも、名簿ごと移せるように選べる
  const isSelectable = (page: number) => {
    const rec = pageRecords.find(r => r.pageNumber === page);
    return hasMemoContent(rec) || (!!rec && !!pageAthleteName(page));
  };
  const allPageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1);
  const selectedPages = allPageNumbers.filter(page => selection.has(pageId(page)));
  const leaveList = () => setShowPageList(false);
  const cardProps = (page: number) => ({
    mark: selection.mark(pageId(page), isSelectable(page)),
    onClick: () => {
      if (!selection.selecting) jumpToPage(page);
      else if (isSelectable(page)) selection.toggle(pageId(page));
    },
    onDelete: () => deletePage(page),
  });

  const nextPage = currentPage < totalPages ? currentPage + 1 : null;
  const nextName = nextPage && ((nameEdits[nextPage] ?? '').trim() || pageAthleteName(nextPage));

  const pageNav = (
    <>
      <div className="w-px h-4 bg-gray-300" />
      <button onClick={() => run(() => setShowRanking(true))}
        title="ランキングを表示" aria-label="順位"
        className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold min-h-[44px]
                   bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600">
        <span>🏆</span>
        <span className="toolbar-label">順位</span>
      </button>
      <div className="w-px h-4 bg-gray-300" />
      <button onClick={goPrev} disabled={currentPage <= 1}
        className="px-3 py-1 rounded-lg text-base font-bold bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 disabled:opacity-30 min-h-[44px] min-w-[44px] hover:bg-gray-200 dark:hover:bg-gray-600 active:bg-gray-300">
        ◀
      </button>
      <button onClick={openPageList} title="選手一覧を開く"
        className="text-xs text-gray-600 dark:text-gray-300 font-mono min-w-[44px] text-center
                   hover:bg-gray-200 dark:hover:bg-gray-600 rounded px-1 py-0.5 min-h-[28px]">
        {currentPage} / {totalPages}
      </button>
      <button onClick={goNext} disabled={currentPage >= totalPages}
        className="px-3 py-1 rounded-lg text-base font-bold bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 disabled:opacity-30 min-h-[44px] min-w-[44px] hover:bg-gray-200 dark:hover:bg-gray-600 active:bg-gray-300">
        ▶
      </button>
      <button onClick={openPageList}
        className="px-3 py-1.5 rounded-lg text-sm bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 font-bold min-h-[40px]
                   hover:bg-gray-200 dark:hover:bg-gray-600">
        一覧
      </button>
      <button onClick={nextPage ? goNext : addPage}
        title={nextPage ? '次の選手へ進む' : '選手を1人追加する'}
        className="px-3 py-1.5 rounded-lg text-sm bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold min-h-[40px]
                   max-w-[11rem] truncate
                   border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-600 whitespace-nowrap">
        {nextPage ? `次 ${nextName || '次の選手'}` : '+ 次の選手'}
      </button>
      <button onClick={openAddRotation}
        className="px-3 py-1.5 rounded-lg text-sm bg-accent text-white font-bold min-h-[40px] hover:bg-accent/90 whitespace-nowrap">
        + ローテ追加
      </button>
    </>
  );

  const sheetCovered = showPageList || showAddRotation || editingRotation !== null || showRanking || choosingTeam;

  return (
    <div className="relative h-full" inert={busy}>
      <div className={`h-full ${dropping ? 'sheet-removing' : arriving ? 'sheet-arriving' : ''}`} inert={sheetCovered}>
        <SheetGate recordId={recordId} onEnter={syncPages} onOpenList={openPageList} onHome={() => navigate('/')}>
          <JudgeSheet
            key={`${recordId}:${sheetRevision}:${pasteRevision}`}
            ref={sheetRef}
            apparatus={session.apparatus}
            eJudgeCount={session.eJudgeCount}
            recordId={recordId}
            sessionId={sessionId}
            sessionName={session.name}
            mode="competition"
            athleteName=""
            pageNumber={currentPage}
            showApparatusTabs={false}
            toolbarExtra={pageNav}
            onHistoryBack={history.previous === undefined ? undefined : () => openVisited(history.previous)}
            onHistoryForward={history.next === undefined ? undefined : () => openVisited(history.next)}
            onDelete={deleteSheet}
            clipboard={{
              clip, onCopy: () => copy([sheetAt(currentPage)]), onCut: () => cutPages([currentPage]),
              onPasteHere: pasteHere, onPasteAll: startPaste, pasteAllLabel: '新しいページに貼り付け',
            }}
            onHome={() => navigate('/')}
            digitalAthleteName={digitalNameDraft}
            headerOverlay={headerOverlay}
            suppressSave={sheetCovered || removing}
            rotationId={currentRotation?.id}
          />
        </SheetGate>
      </div>
      <SheetNotice notice={sheetCovered ? null : notice}
        onUndo={{ removed: undoDeletePage, pasted: undoPaste }} onClose={closeNotice} />

      {showRanking && (
        <RankingModal
          sessionId={sessionId}
          sessionName={session.name}
          sessionDate={session.date}
          mode="competition"
          apparatus={session.apparatus}
          eJudgeCount={session.eJudgeCount}
          teamScoring={session.teamScoring}
          onClose={() => setShowRanking(false)}
          onJumpToPage={(page) => { setCurrentPage(page); setShowPageList(false); }}
        />
      )}

      {choosingTeam && clip && (
        <PasteTeamModal clip={clip} teams={teamNames} onClose={() => setChoosingTeam(false)} onPaste={pasteAsNewPages} />
      )}

      {showAddRotation && (
        <AddRotationModal
          session={session}
          startAfterPage={totalPages === 1 && pageRecords.length === 0 ? 0 : totalPages}
          teamsEnabled={teamsEnabled}
          onClose={() => setShowAddRotation(false)}
          onCreated={showUpdatedRotation}
        />
      )}

      {editingRotation && (
        <EditRotationModal
          session={session}
          rotation={editingRotation}
          teamsEnabled={teamsEnabled}
          onClose={() => setEditingRotation(null)}
          onSaved={({ newStart }) => showUpdatedRotation(newStart)}
        />
      )}

      {/* サムネイル付きページ一覧パネル */}
      {showPageList && (
        <div className="absolute inset-0 z-50 flex overlay-inset">
          {/* 背景タップで閉じる */}
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowPageList(false)} />

          {/* 中央パネル */}
          <div className="relative m-auto w-[95vw] max-w-[1200px] max-h-full bg-white dark:bg-gray-800
                          rounded-xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between shrink-0 flex-wrap gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <h3 className="font-bold text-gray-700 dark:text-gray-300">
                  選手一覧 — {session.apparatus}
                </h3>
                {/* 並べ替えトグル */}
                <div className="flex rounded-lg overflow-hidden border border-gray-300 dark:border-gray-600">
                  <button onClick={() => setPageListSort('order')}
                    className={`px-2.5 py-1 text-xs font-bold min-h-[44px] ${
                      pageListSort === 'order' ? 'bg-accent text-white' : 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                    }`}>
                    ローテ順
                  </button>
                  <button onClick={() => setPageListSort('rank')}
                    className={`px-2.5 py-1 text-xs font-bold min-h-[44px] ${
                      pageListSort === 'rank' ? 'bg-accent text-white' : 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                    }`}>
                    ランキング順
                  </button>
                </div>
                {/* ランキングモードの指標切替 */}
                {pageListSort === 'rank' && (
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-gray-500 dark:text-gray-400">指標:</span>
                    {([
                      { k: 'final' as const, label: '決定点' },
                      { k: 'd' as const, label: 'D' },
                      { k: 'eFinal' as const, label: 'E' },
                      { k: 'nd' as const, label: 'ND' },
                    ]).map(opt => (
                      <button key={opt.k} onClick={() => setRankKey(opt.k)}
                        className={`px-3 py-1 rounded text-xs font-bold min-h-[44px] ${
                          rankKey === opt.k
                            ? 'bg-primary text-white'
                            : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                        }`}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <div className="relative">
                  <input
                    value={pageListQuery}
                    onChange={e => setPageListQuery(e.target.value)}
                    placeholder="選手名で検索"
                    className="w-48 pl-2.5 pr-11 py-1.5 min-h-[44px] rounded-lg text-sm
                               bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200
                               border border-gray-300 dark:border-gray-600
                               focus:outline-none focus:border-accent"
                  />
                  {pageListQuery && (
                    <button onClick={() => setPageListQuery('')}
                      className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 rounded
                                 text-gray-400 hover:text-gray-600 text-sm leading-none"
                      aria-label="検索をクリア">
                      ×
                    </button>
                  )}
                </div>
                <SelectionHeaderButtons selection={selection} clip={clip}
                  canSelect={allPageNumbers.some(isSelectable)} onPaste={startPaste} />
                {/* 選択中は、ページ番号が変わる操作を出さない */}
                {!selection.selecting && <>
                <button onClick={addPage}
                  className="px-3 py-1.5 min-h-[44px] rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold text-sm
                             border border-gray-300 dark:border-gray-600 whitespace-nowrap">
                  + 選手を追加
                </button>
                <button onClick={openAddRotation}
                  className="px-3 py-1.5 min-h-[44px] rounded-lg bg-accent text-white font-bold text-sm whitespace-nowrap">
                  + ローテ追加
                </button>
                {deletedPage && (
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

            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {pageListSort === 'rank' ? (() => {
                // ランキング順: フラットに並べ替え、未入力は末尾。
                // 決定点/D/E は高い順、ND は少ない順（=良い順）
                const allPages = Array.from({ length: totalPages }, (_, i) => i + 1);
                const entries = allPages.map(page => {
                  const rec = pageRecords.find(r => r.pageNumber === page);
                  const ds = rec?.digitalScores;
                  const d = ds?.d;
                  const eFinal = ds ? getEFinal(ds) : undefined;
                  const nd = ds?.nd;
                  const final = ds ? calcFinal(ds, session.apparatus!) : undefined;
                  return { page, rec, d, eFinal, nd, final };
                });
                const getScore = (e: typeof entries[number]): number | undefined => {
                  if (rankKey === 'final') return e.final;
                  if (rankKey === 'd') return e.d;
                  if (rankKey === 'eFinal') return e.eFinal;
                  // ND: 少ない方が良いので符号反転
                  if (rankKey === 'nd') return typeof e.nd === 'number' ? -e.nd : undefined;
                  return undefined;
                };
                // 順位は全ページで付けてから、検索に一致するものだけ表示する
                const ranked = rankBy(entries, getScore).filter(r => matchesPageQuery(r.item.page));
                if (ranked.length === 0) {
                  return <div className="text-center text-sm text-gray-400 italic py-8">該当する選手がいません</div>;
                }
                return (
                  <div className="grid gap-3"
                    style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${THUMB_W + 12}px), 1fr))` }}>
                    {ranked.map(r => (
                      <ThumbCard
                        key={r.item.page}
                        rec={r.item.rec}
                        name={pageAthleteName(r.item.page)}
                        apparatus={session.apparatus!}
                        eJudgeCount={session.eJudgeCount}
                        isActive={r.item.page === currentPage}
                        rank={r.rank}
                        {...cardProps(r.item.page)}
                      />
                    ))}
                  </div>
                );
              })() : (() => {
                // ページ順に走査し、連続して同じローテに属するページを1グループに。
                // ローテ無し（個人）も連続するならまとめる。
                // → 結果としてセッション内に追加した順序で表示される。
                const recByPage = new Map<number, MemoRecord>();
                pageRecords.forEach(r => recByPage.set(r.pageNumber, r));

                const resolveRotationForPage = (p: number): Rotation | null => {
                  const rec = recByPage.get(p);
                  if (rec?.rotationId) {
                    const direct = rotations.find(r => r.id === rec.rotationId);
                    if (direct) return direct;
                  }
                  if (!rec?.rotationId) {
                    const byRange = rotations.find(r =>
                      p >= r.startPage && p < r.startPage + r.athletes.length,
                    );
                    if (byRange) return byRange;
                  }
                  return null;
                };

                const allPages = Array.from({ length: totalPages }, (_, i) => i + 1);
                const groups: { rotation: Rotation | null; pages: number[] }[] = [];
                let currentKey: string | null | undefined = undefined;
                let currentRot: Rotation | null = null;
                let currentPages: number[] = [];
                for (const p of allPages) {
                  const rot = resolveRotationForPage(p);
                  const key = rot?.id ?? null;
                  if (key === currentKey) {
                    currentPages.push(p);
                  } else {
                    if (currentPages.length > 0) {
                      groups.push({ rotation: currentRot, pages: currentPages });
                    }
                    currentRot = rot;
                    currentKey = key;
                    currentPages = [p];
                  }
                }
                if (currentPages.length > 0) {
                  groups.push({ rotation: currentRot, pages: currentPages });
                }

                const pageRangeLabel = (pages: number[]): string =>
                  pages.length === 1 ? `Page ${pages[0]}` : `Page ${pages[0]}-${pages[pages.length - 1]}`;

                // 検索時は一致するページだけを残し、残らないローテは丸ごと畳む。
                // 見出しの人数・ページ範囲はローテ本来の情報なので絞り込み前の g.pages を使う。
                const visibleGroups = groups
                  .map(g => ({ ...g, visiblePages: g.pages.filter(matchesPageQuery) }))
                  .filter(g => g.visiblePages.length > 0);
                if (visibleGroups.length === 0) {
                  return <div className="text-center text-sm text-gray-400 italic py-8">該当する選手がいません</div>;
                }

                // 上が最新（直近に追加されたローテーション）になるよう逆順表示
                return [...visibleGroups].reverse().map((g, gi) => (
                  <div key={`${g.rotation?.id ?? 'solo'}-${gi}`}>
                    <div className="flex items-center gap-2 mb-2 px-1">
                      {g.rotation?.teamName ? (
                        <span className="max-w-[38%] truncate px-2 py-1 rounded-md border border-gray-400 dark:border-gray-500
                                         text-gray-700 dark:text-gray-200 text-xs font-bold">
                          {g.rotation.teamName}
                        </span>
                      ) : (
                        <span className="px-2 py-1 rounded-md border border-gray-300 dark:border-gray-600 border-dashed
                                         text-gray-500 dark:text-gray-400 text-xs font-bold">
                          個人
                        </span>
                      )}
                      <span className="text-xs text-gray-500">
                        {g.pages.length}選手 / {pageRangeLabel(g.pages)}
                      </span>
                      {g.rotation && !selection.selecting && (
                        <button
                          onClick={() => run(() => setEditingRotation(g.rotation!))}
                          className="ml-auto text-xs px-4 py-1 min-h-[44px] rounded-md
                                     border border-gray-300 dark:border-gray-600
                                     text-gray-600 dark:text-gray-300
                                     hover:border-accent hover:text-accent"
                          title="ローテーション編集"
                        >
                          編集
                        </button>
                      )}
                    </div>
                    <div className="grid gap-3"
                      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${THUMB_W + 12}px), 1fr))` }}>
                      {g.visiblePages.map(page => {
                        const rec = pageRecords.find(r => r.pageNumber === page);
                        return (
                          <ThumbCard
                            key={page}
                            rec={rec}
                            name={pageAthleteName(page)}
                            apparatus={session.apparatus!}
                            eJudgeCount={session.eJudgeCount}
                            isActive={page === currentPage}
                            {...cardProps(page)}
                          />
                        );
                      })}
                    </div>
                  </div>
                ));
              })()}
            </div>
            <SelectionBar selection={selection}
              visibleIds={allPageNumbers.filter(page => matchesPageQuery(page) && isSelectable(page)).map(pageId)}
              onCopy={() => copy(selectedPages.map(sheetAt), leaveList)} onCut={() => cutPages(selectedPages, leaveList)} />
          </div>
        </div>
      )}
    </div>
  );
}
