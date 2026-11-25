import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { db } from '../db/database';
import type { Session, MemoRecord, Rotation } from '../db/database';
import type { Apparatus } from '../types';
import JudgeSheet from '../components/JudgeSheet';
import { renderSheetCanvas, loadVaultImage } from '../utils/renderSheet';
import RankingModal from '../components/RankingModal';
import AddRotationModal from '../components/AddRotationModal';
import EditRotationModal from '../components/EditRotationModal';
import { calcFinal, getEFinal, getBonusValue, formatScore, formatBonus, eFinalDecimals, FINAL_SCORE_DECIMALS } from '../utils/scoreCalc';
import { rankBy } from '../hooks/useSessionScores';
import { hasMemoContent } from '../utils/memoContent';
import { readSessionPages, removeMemoPage, restoreMemoPage, type PageRemoval } from '../utils/memoPages';
import { useSheetPageAction } from '../hooks/useSheetPageAction';

// サムネイル描画用定数（内部解像度。表示は列幅にフィット）
const THUMB_W = 420;
const THUMB_H = 252;
function drawThumbnail(
  canvas: HTMLCanvasElement,
  rec: MemoRecord | undefined,
  apparatus: Apparatus,
  eJudgeCount: number,
  vaultImg: HTMLImageElement | null,
) {
  const c = canvas.getContext('2d');
  if (!c) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = THUMB_W * dpr;
  canvas.height = THUMB_H * dpr;
  c.scale(dpr, dpr);
  c.clearRect(0, 0, THUMB_W, THUMB_H);

  // 背景
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, THUMB_W, THUMB_H);

  // フルサイズで採点シートを描画してフィット縮小
  const srcW = rec?.canvasW ?? 1024;
  const srcH = rec?.canvasH ?? 700;
  const sheet = renderSheetCanvas({
    w: srcW,
    h: srcH,
    apparatus,
    eJudgeCount,
    mode: 'competition',
    athleteName: '',
    strokes: rec?.strokes ?? [],
    lines: rec?.lines,
    vaultImg: apparatus === 'VT' ? vaultImg : null,
    digitalScores: rec?.digitalScores,
    digitalAthleteName: rec?.digitalAthleteName,
  });

  const sheetW = sheet.width;
  const sheetH = sheet.height;
  const scale = Math.min(THUMB_W / sheetW, THUMB_H / sheetH);
  const drawW = sheetW * scale;
  const drawH = sheetH * scale;
  const offX = (THUMB_W - drawW) / 2;
  const offY = (THUMB_H - drawH) / 2;
  c.drawImage(sheet, offX, offY, drawW, drawH);

  // 枠線
  c.strokeStyle = '#e0e0e0';
  c.lineWidth = 1;
  c.strokeRect(0, 0, THUMB_W, THUMB_H);

  // 未記入の場合は半透明オーバーレイ + ラベル
  if (!hasMemoContent(rec)) {
    c.fillStyle = '#ffffffcc';
    c.fillRect(0, 0, THUMB_W, THUMB_H);
    c.fillStyle = '#999';
    c.font = '12px "Noto Sans JP", sans-serif';
    c.textAlign = 'center';
    c.fillText('未記入', THUMB_W / 2, THUMB_H / 2 + 4);
  }
}

// サムネイルカード
function ThumbCard({ rec, apparatus, eJudgeCount, vaultImg, isActive, onClick, onDelete, rank }: {
  rec: MemoRecord | undefined;
  apparatus: Apparatus;
  eJudgeCount: number;
  vaultImg: HTMLImageElement | null;
  isActive: boolean;
  onClick: () => void;
  onDelete: () => void;
  rank?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (canvasRef.current) {
      drawThumbnail(canvasRef.current, rec, apparatus, eJudgeCount, vaultImg);
    }
  }, [rec, apparatus, eJudgeCount, vaultImg]);

  const ds = rec?.digitalScores;
  const eFinalVal = ds ? getEFinal(ds) : undefined;
  const finalVal = ds ? calcFinal(ds, apparatus) : undefined;
  const bonus = getBonusValue(ds, apparatus);
  const decimals = ds ? eFinalDecimals(ds.e) : (eJudgeCount <= 3 ? 2 : 3);
  const labelStr = (rec?.digitalAthleteName || '').trim();

  return (
    <div
      className={`flex flex-col items-center gap-0.5 p-1 rounded-lg border-2 transition-all
                  ${
        isActive
          ? 'border-accent bg-accent/5 shadow-md'
          : 'border-gray-200 dark:border-gray-700 hover:border-accent/50 hover:shadow'
      }`}>
      <button onClick={onClick} className="w-full active:scale-95 relative">
        <canvas ref={canvasRef}
          style={{ width: '100%', aspectRatio: `${THUMB_W} / ${THUMB_H}` }}
          className="rounded" />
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
      </button>
      {/* 行1: 選手名 + 状態 + 削除 */}
      <div className="flex items-center gap-1 w-full px-1 mt-1">
        <button onClick={onClick}
          className={`text-sm font-bold truncate flex-1 text-left ${
            labelStr
              ? (isActive ? 'text-accent' : 'text-gray-700 dark:text-gray-200')
              : 'text-gray-400'
          }`}>
          {labelStr || '選手名未入力'}
        </button>
        {hasMemoContent(rec) && (
          <span className="text-success text-[11px] font-bold shrink-0">済</span>
        )}
        <button onClick={onDelete}
          className="text-danger text-[11px] font-bold px-2 py-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 shrink-0">
          削除
        </button>
      </div>
      {/* 行2: スコア（デジタルスコアがある時のみ）*/}
      {ds && (
        <div className="flex items-center gap-2 w-full px-1 text-xs font-mono text-gray-600 dark:text-gray-400">
          <span>D <span className="font-bold text-gray-800 dark:text-gray-200">{formatScore(ds.d, 1) || '-'}</span></span>
          <span>E <span className="font-bold text-gray-800 dark:text-gray-200">{formatScore(eFinalVal, decimals) || '-'}</span></span>
          <span>ND <span className="font-bold text-gray-800 dark:text-gray-200">{formatScore(ds.nd ?? 0, 1)}</span></span>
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
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [showPageList, setShowPageList] = useState(false);
  const [pageRecords, setPageRecords] = useState<MemoRecord[]>([]);
  const [rotations, setRotations] = useState<Rotation[]>([]);
  const [vaultImg, setVaultImg] = useState<HTMLImageElement | null>(null);
  const [deletedPage, setDeletedPage] = useState<PageRemoval | null>(null);
  const [showRanking, setShowRanking] = useState(false);
  const [showAddRotation, setShowAddRotation] = useState(false);
  const [editingRotation, setEditingRotation] = useState<Rotation | null>(null);
  const [pageListSort, setPageListSort] = useState<'order' | 'rank'>('order');
  const [rankKey, setRankKey] = useState<'final' | 'd' | 'eFinal' | 'nd'>('final');
  const [pageListQuery, setPageListQuery] = useState('');
  const [nameEdits, setNameEdits] = useState<Record<number, string>>({});
  const [sheetRevision, setSheetRevision] = useState(0);
  const { sheetRef, busy, run } = useSheetPageAction();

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
      const maxPage = recs.length > 0 ? Math.max(...recs.map(r => r.pageNumber)) : 0;
      const total = Math.max(1, maxPage);
      setTotalPages(total);
      setCurrentPage(total);
      // VT 種目なら跳馬画像をプリロード（サムネイル背景用）
      if (s?.apparatus === 'VT') {
        const img = await loadVaultImage();
        if (!cancelled) setVaultImg(img);
      }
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

  const openPageList = () => run(async () => {
    const records = await refreshRecords();
    setTotalPages(prev => Math.max(prev, records.at(-1)?.pageNumber ?? 1));
    setPageListQuery('');
    setShowPageList(true);
  });

  const openAddRotation = () => run(async () => {
    const records = await refreshRecords();
    setTotalPages(prev => Math.max(prev, records.at(-1)?.pageNumber ?? 1));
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
    setShowAddRotation(false);
    setEditingRotation(null);
  });

  const jumpToPage = (page: number) => {
    setCurrentPage(page);
    setShowPageList(false);
  };

  const deletePage = (page: number) => {
    if (!sessionId || totalPages <= 1 || !window.confirm('このページのメモも含めて削除しますか？')) return;
    return run(async () => {
      const result = await removeMemoPage({ sessionId }, page);
      applyPages(result);
      setDeletedPage(result.removal);
      setTotalPages(totalPages - 1);
      setCurrentPage(prev => prev > page ? prev - 1 : Math.min(prev, totalPages - 1));
      setSheetRevision(v => v + 1);
    });
  };

  const undoDeletePage = () => {
    if (!sessionId || !deletedPage) return;
    return run(async () => {
      applyPages(await restoreMemoPage({ sessionId }, deletedPage));
      setTotalPages(prev => prev + 1);
      setCurrentPage(deletedPage.page);
      setDeletedPage(null);
      setSheetRevision(v => v + 1);
    });
  };

  if (!session?.apparatus || !sessionId || session.id !== sessionId) return null;

  const recordId = `comp:${sessionId}:${currentPage}`;

  const goPrev = () => run(() => setCurrentPage(p => Math.max(1, p - 1)));
  const goNext = () => run(() => setCurrentPage(p => Math.min(totalPages, p + 1)));
  const addPage = () => run(() => {
    const newPage = totalPages + 1;
    setTotalPages(newPage);
    setCurrentPage(newPage);
    setDeletedPage(null);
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

  const pageNav = (
    <>
      <div className="w-px h-4 bg-gray-300" />
      <button onClick={() => run(() => setShowRanking(true))}
        title="ランキングを表示"
        className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold min-h-[44px]
                   bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600">
        <span>🏆</span>
        <span>順位</span>
      </button>
      <div className="w-px h-4 bg-gray-300" />
      <button onClick={goPrev} disabled={currentPage <= 1}
        className="px-3 py-1 rounded-lg text-base font-bold bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 disabled:opacity-30 min-h-[44px] min-w-[44px] hover:bg-gray-200 dark:hover:bg-gray-600 active:bg-gray-300">
        ◀
      </button>
      <button onClick={openPageList}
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
      <button onClick={addPage}
        className="px-3 py-1.5 rounded-lg text-sm bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold min-h-[40px]
                   border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-600 whitespace-nowrap">
        + 次の選手
      </button>
      <button onClick={openAddRotation}
        className="px-3 py-1.5 rounded-lg text-sm bg-accent text-white font-bold min-h-[40px] hover:bg-accent/90 whitespace-nowrap">
        + ローテ追加
      </button>
    </>
  );

  const sheetCovered = showPageList || showAddRotation || editingRotation !== null || showRanking;

  return (
    <div className="relative h-full" inert={busy}>
      <div className="h-full" inert={sheetCovered}>
        <JudgeSheet
          key={`${recordId}:${sheetRevision}`}
          ref={sheetRef}
          apparatus={session.apparatus}
          judgeMode={session.judgeMode}
          eJudgeCount={session.eJudgeCount}
          recordId={recordId}
          sessionId={sessionId}
          sessionName={session.name}
          mode="competition"
          athleteName=""
          pageNumber={currentPage}
          showApparatusTabs={false}
          toolbarExtra={pageNav}
          onBack={openPageList}
          onHome={() => navigate('/')}
          digitalAthleteName={digitalNameDraft}
          headerOverlay={headerOverlay}
          suppressSave={sheetCovered}
          rotationId={currentRotation?.id}
        />
      </div>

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

      {showAddRotation && (
        <AddRotationModal
          session={session}
          startAfterPage={totalPages === 1 && pageRecords.length === 0 ? 0 : totalPages}
          onClose={() => setShowAddRotation(false)}
          onCreated={showUpdatedRotation}
        />
      )}

      {editingRotation && (
        <EditRotationModal
          session={session}
          rotation={editingRotation}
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
                    className={`px-2.5 py-1 text-xs font-bold min-h-[32px] ${
                      pageListSort === 'order' ? 'bg-accent text-white' : 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                    }`}>
                    ローテ順
                  </button>
                  <button onClick={() => setPageListSort('rank')}
                    className={`px-2.5 py-1 text-xs font-bold min-h-[32px] ${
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
                        className={`px-2 py-1 rounded text-xs font-bold min-h-[32px] ${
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
                    className="w-44 pl-2.5 pr-7 py-1.5 min-h-[36px] rounded-lg text-sm
                               bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200
                               border border-gray-300 dark:border-gray-600
                               focus:outline-none focus:border-accent"
                  />
                  {pageListQuery && (
                    <button onClick={() => setPageListQuery('')}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded
                                 text-gray-400 hover:text-gray-600 text-sm leading-none"
                      aria-label="検索をクリア">
                      ×
                    </button>
                  )}
                </div>
                <button onClick={addPage}
                  className="px-3 py-1.5 min-h-[36px] rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold text-sm
                             border border-gray-300 dark:border-gray-600 whitespace-nowrap">
                  + 次の選手
                </button>
                <button onClick={openAddRotation}
                  className="px-3 py-1.5 min-h-[36px] rounded-lg bg-accent text-white font-bold text-sm whitespace-nowrap">
                  + ローテ追加
                </button>
                {deletedPage && (
                  <button onClick={undoDeletePage}
                    className="px-4 py-1.5 min-h-[36px] rounded-lg bg-amber-100 text-amber-700 font-bold text-sm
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
                        apparatus={session.apparatus!}
                        eJudgeCount={session.eJudgeCount}
                        vaultImg={vaultImg}
                        isActive={r.item.page === currentPage}
                        rank={r.rank}
                        onClick={() => jumpToPage(r.item.page)}
                        onDelete={() => deletePage(r.item.page)}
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
                      {g.rotation && (
                        <button
                          onClick={() => run(() => setEditingRotation(g.rotation!))}
                          className="ml-auto text-xs px-2 py-1 rounded-md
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
                            apparatus={session.apparatus!}
                            eJudgeCount={session.eJudgeCount}
                            vaultImg={vaultImg}
                            isActive={page === currentPage}
                            onClick={() => jumpToPage(page)}
                            onDelete={() => deletePage(page)}
                          />
                        );
                      })}
                    </div>
                  </div>
                ));
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
