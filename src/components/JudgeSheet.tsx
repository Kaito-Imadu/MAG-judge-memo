import { useRef, useState, useCallback, useEffect, useLayoutEffect, useMemo, useImperativeHandle } from 'react';
import type { ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import type { Apparatus, DigitalScores } from '../types';
import { APPARATUS_LIST } from '../constants/apparatus';
import { getNDChecklist } from '../constants/deductions';
import { db } from '../db/database';
import type { SheetClip, VaultView } from '../db/database';
import { drawSmoothStroke } from '../utils/renderSheet';
import { loadJudgeSettings, updateJudgeSettings } from '../utils/settings';
import ScoreInputBar from './ScoreInputBar';
import { calcFinal, emptyScores, hasAnyScore } from '../utils/scoreCalc';
import { useSessionScores, rankAmongFinals } from '../hooks/useSessionScores';
import { buildSheetFilename, exportCurrentSheetBlob } from '../utils/exportSheet';
import { shareFiles } from '../utils/share';
import { loadVaultView, nextVaultScale, saveVaultView } from '../utils/vaultView';
import { useThemeColor } from '../hooks/useThemeColor';
import { useWakeLock } from '../hooks/useWakeLock';
import { markPenUse, penUsedWithin } from '../utils/splitView';

interface Point { x: number; y: number }
interface Stroke { points: Point[]; color: string; width: number }

// 操作履歴: 描画追加 / 消去（なぞり1回ぶん） / 全消去 / 横線の追加・削除・移動 を可逆に扱う
type UndoOp =
  | { type: 'add'; stroke: Stroke }
  // items は消した順。index はその時点での位置
  | { type: 'erase'; items: ErasedStroke[] }
  | { type: 'clear'; strokes: Stroke[]; lines: HLine[] }
  | { type: 'lines'; before: HLine[]; after: HLine[] };

interface ErasedStroke { stroke: Stroke; index: number }

export interface JudgeSheetHandle { flush: () => Promise<void> }

interface Props {
  ref?: Ref<JudgeSheetHandle>;
  apparatus: Apparatus;
  eJudgeCount: number;
  recordId: string;
  sessionId: string;
  mode: 'trial' | 'competition' | 'individual';
  athleteName?: string;
  pageNumber?: number;
  showApparatusTabs?: boolean;
  toolbarExtra?: ReactNode;
  // 試技会モードで名簿（選手の画面）へ戻る
  onRoster?: () => void;
  // 直前に見ていた用紙へ戻る／進む。行き先が無いときは undefined
  onHistoryBack?: () => void;
  onHistoryForward?: () => void;
  // 「⋮」の「この採点画面を削除」
  onDelete?: () => void;
  // 「⋮」のコピー・切り取り・貼り付け。clip は控えにある用紙
  clipboard?: {
    clip?: SheetClip;
    onCopy: () => void;
    onCut: () => void;
    onPasteHere: () => void;
    // まとめて貼り付ける。貼り付け先はモードごとに違う
    onPasteAll?: () => void;
    pasteAllLabel?: string;
  };
  onApparatusChange?: (apparatus: Apparatus) => void;
  // 大会モード用デジタル選手名（親が管理。JudgeSheet は保存にのみ使う）
  digitalAthleteName?: string;
  // Canvas ヘッダー領域に重ねるオーバーレイ（選手名の直接入力欄など）
  headerOverlay?: ReactNode;
  // true の間は自動保存を抑止（ページ削除/リナンバリング中の保護用）
  suppressSave?: boolean;
  // 共有PNG用のセッション名（省略時は sessionId を使用）
  sessionName?: string;
  // 用紙の右上に小さく出す、どのセッションかの表示
  sessionCaption?: string;
  // 大会モードのローテーション紐付け（保存時に保持する）
  rotationId?: string;
  // ホームボタンのカスタムハンドラ。未指定なら navigate('/')。
  onHome?: () => void;
}

const COLORS = [
  { value: '#000000' },
  { value: '#E74C3C' },
  { value: '#2E86C1' },
];
// ツールバー右端の移動ボタン
const navButtonClass = 'shrink-0 px-2.5 py-1 rounded-lg text-sm font-bold min-h-[44px] border border-gray-300 dark:border-gray-600 ' +
  'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-30';
const menuItemClass = 'flex items-center px-3 pl-9 py-2 text-sm text-left min-h-[44px] text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700';
const ERASER_WIDTH = 14;              // 消しゴムツールのカーソル半径・ヒット判定
const SAVE_DEBOUNCE = 500;
// 書き続けている間も、最初の未保存の変更からこの時間が過ぎたら保存する
const SAVE_MAX_WAIT = 3000;
// 読み込みが速い通常のページ切替で白い画面が一瞬出ないよう、待ち表示はこの時間を過ぎてから出す
const LOADING_MESSAGE_DELAY = 300;
// 横線ハンドル定数
const HLINE_HANDLE_R = 5;        // ハンドル円の半径
const HLINE_HANDLE_HIT = 16;     // ハンドルタップ判定半径
const HLINE_LEFT_MARGIN = 10;    // 左ハンドルのX座標
const HLINE_OFFSET_Y = 40;       // 2本目以降のずらし幅

interface HLine { y: number; right: number }
interface Size { w: number; h: number }

const copyLines = (lines: HLine[]) => lines.map(l => ({ ...l }));

// 用紙の大きさがこの割合以内の違いなら、拡大縮小せずそのまま表示する
const PAPER_TOLERANCE = 0.05;

// 手書きと横線が収まる右下の座標
function inkExtent(strokes: Stroke[], lines: HLine[]): Size {
  let w = 0, h = 0;
  for (const s of strokes) {
    for (const p of s.points) {
      if (p.x > w) w = p.x;
      if (p.y > h) h = p.y;
    }
  }
  for (const l of lines) {
    w = Math.max(w, l.right);
    h = Math.max(h, l.y);
  }
  return { w, h };
}

// 書いたときの用紙を今の画面に収める倍率
function fitPaper(paper: Size, screen: Size, extent: Size): number {
  const scale = Math.min(screen.w / paper.w, screen.h / paper.h);
  const inkFits = extent.w <= screen.w && extent.h <= screen.h;
  return inkFits && Math.abs(scale - 1) <= PAPER_TOLERANCE ? 1 : scale;
}

function clearCanvas(c: CanvasRenderingContext2D) {
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  c.restore();
}

// レイアウト定数
const LABEL_H = 52;          // モード別ラベル領域の高さ
const CV_LABEL_H = 28;
const ND_WIDTH_RATIO = 0.2;

// 空間インデックス: グリッドセルサイズ
const GRID_CELL = 40;

// ---------- 空間インデックス ----------
interface SpatialGrid {
  cells: Map<string, Set<number>>;
  cellSize: number;
}

function createGrid(): SpatialGrid {
  return { cells: new Map(), cellSize: GRID_CELL };
}

function gridKey(gx: number, gy: number): string {
  return `${gx},${gy}`;
}

function insertStroke(grid: SpatialGrid, idx: number, stroke: Stroke) {
  const cs = grid.cellSize;
  const add = (x: number, y: number) => {
    const key = gridKey(Math.floor(x / cs), Math.floor(y / cs));
    let set = grid.cells.get(key);
    if (!set) { set = new Set(); grid.cells.set(key, set); }
    set.add(idx);
  };
  stroke.points.forEach((p, i) => {
    add(p.x, p.y);
    if (i === 0) return;
    // 素早く引いた線は点の間隔が広い。間のセルにも登録しないと途中を消せない
    const prev = stroke.points[i - 1];
    const steps = Math.ceil(Math.hypot(p.x - prev.x, p.y - prev.y) / cs);
    for (let k = 1; k < steps; k++) {
      add(prev.x + (p.x - prev.x) * k / steps, prev.y + (p.y - prev.y) * k / steps);
    }
  });
}

function rebuildGrid(strokes: Stroke[]): SpatialGrid {
  const grid = createGrid();
  for (let i = 0; i < strokes.length; i++) {
    insertStroke(grid, i, strokes[i]);
  }
  return grid;
}

function queryNear(grid: SpatialGrid, p: Point, radius: number): Set<number> {
  const cs = grid.cellSize;
  const r = Math.ceil(radius / cs);
  const gx = Math.floor(p.x / cs);
  const gy = Math.floor(p.y / cs);
  const result = new Set<number>();
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      const set = grid.cells.get(gridKey(gx + dx, gy + dy));
      if (set) for (const idx of set) result.add(idx);
    }
  }
  return result;
}

// インクリメンタル: 直近追加された点だけを描画（Active Canvas 用）
function drawIncrementalSmooth(
  c: CanvasRenderingContext2D,
  pts: Point[],
  color: string,
  width: number,
  fromIndex: number,
) {
  if (pts.length < 2 || fromIndex < 1) return;
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.globalCompositeOperation = 'source-over';

  // 新規追加された各点について、前の点からの曲線セグメントを描画
  const start = Math.max(1, fromIndex);
  for (let i = start; i < pts.length; i++) {
    const prev2 = i >= 2 ? pts[i - 2] : null;
    const prev = pts[i - 1];
    const curr = pts[i];

    c.beginPath();
    if (prev2) {
      // 中点間を曲線で結ぶ
      const mx0 = (prev2.x + prev.x) / 2;
      const my0 = (prev2.y + prev.y) / 2;
      const mx1 = (prev.x + curr.x) / 2;
      const my1 = (prev.y + curr.y) / 2;
      c.moveTo(mx0, my0);
      c.quadraticCurveTo(prev.x, prev.y, mx1, my1);
    } else {
      c.moveTo(prev.x, prev.y);
      c.lineTo(curr.x, curr.y);
    }
    c.stroke();
  }
}

// ---------- ツールバー用ポップオーバー ----------
// 親の overflow や重なり順に左右されないよう、createPortal で document.body に出し、
// fixed 配置でアンカーボタン直下に表示する。
interface ToolbarPopoverProps {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}
function ToolbarPopover({ anchor, open, onClose, children }: ToolbarPopoverProps) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const update = () => {
      const r = anchor.getBoundingClientRect();
      setPos({ top: r.bottom + 4, left: r.left });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, anchor]);
  if (!open || !anchor || !pos) return null;
  return createPortal(
    <>
      <div className="fixed inset-0 z-[60]" onClick={onClose} />
      <div
        className="fixed z-[61] bg-white dark:bg-gray-800 rounded-lg shadow-xl border border-gray-200 dark:border-gray-700"
        // 2画面表示などで低い画面でも、下の項目まで届くようにする
        style={{ top: pos.top, left: pos.left, maxHeight: `calc(100dvh - ${pos.top + 8}px)`, overflowY: 'auto' }}
        onClick={e => e.stopPropagation()}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

// ---------- 診断ログ（Apple Pencil 無反応事象の調査用） ----------
interface PtrLogEntry {
  t: number;             // performance.now() (ms)
  ev: string;            // 'down' | 'move' | 'up' | 'pointercancel' | 'leave' | 'finish' | 'reset:visibility' | 'reset:blur' | 'force-reset' | 'auto-recover' | 'auto-recover-bg' | 'lostcapture' | 'toolbar-tap-recover' | 'doc-tap-recover' | 'mismatch'
  pt?: string;           // pointerType
  pid?: number;
  x?: number;
  y?: number;
  pr?: number;           // pressure
  d?: boolean;           // drawing.current
  a?: number | null;     // activePointerId.current
  cap?: boolean;         // hasPointerCapture
  note?: string;
}
const PTR_LOG_MAX = 800;
const ptrLog: PtrLogEntry[] = [];
function logPtr(entry: Omit<PtrLogEntry, 't'>) {
  ptrLog.push({ t: Math.round(performance.now()), ...entry });
  if (ptrLog.length > PTR_LOG_MAX) ptrLog.shift();
}
// ポインター入力の最終時刻（自動復旧の判定用）
const STALE_POINTER_MS = 1500;
// ペンを離してからこの時間は、指のジェスチャ（undo・消しゴム）を受け付けない
const PEN_GESTURE_GUARD_MS = 800;

// ゆかの演技時間。60 秒と 70 秒に合図があり、70 秒を超えると ND になる（採点規則 第10.2条）
const FX_WARNING_MS = 60_000;
const FX_LIMIT_MS = 70_000;

function Stopwatch({ apparatus }: { apparatus: Apparatus }) {
  const [elapsed, setElapsed] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const stopwatchRunning = startedAt !== null;
  const stopwatchMs = elapsed + (startedAt === null ? 0 : now - startedAt);
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const toggleStopwatch = () => {
    const time = performance.now();
    if (startedAt === null) {
      setNow(time);
      setStartedAt(time);
    } else {
      setElapsed(elapsed + time - startedAt);
      setStartedAt(null);
    }
  };
  const resetStopwatch = () => { setElapsed(0); setStartedAt(null); };
  const minutes = Math.floor(stopwatchMs / 60000);
  const seconds = Math.floor(stopwatchMs / 1000) % 60;
  const tenths = Math.floor(stopwatchMs / 100) % 10;
  const isFloor = apparatus === 'FX';
  const color =
    isFloor && stopwatchMs > FX_LIMIT_MS ? 'bg-red-600 border-red-600 text-white'
    : isFloor && stopwatchMs >= FX_WARNING_MS ? 'bg-amber-300 border-amber-500 text-amber-950'
    : stopwatchRunning ? 'bg-success/10 border-success text-success'
    : stopwatchMs > 0 ? 'bg-white dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-primary dark:text-accent'
    : 'bg-white dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100';

  return (
    <>
      <button
        onClick={toggleStopwatch}
        title={stopwatchRunning ? '停止' : '開始'}
        aria-label={stopwatchRunning ? 'ストップウォッチを停止' : 'ストップウォッチを開始'}
        className={`shrink-0 px-3 py-2 rounded-lg font-mono font-bold text-lg tabular-nums min-h-[44px] min-w-[92px]
                    border transition-colors inline-flex items-center justify-center gap-2
                    ${color}`}
      >
        {stopwatchRunning && (
          <span className="inline-block w-2 h-2 rounded-full bg-current animate-pulse shrink-0" aria-hidden />
        )}
        <span>{minutes}:{String(seconds).padStart(2, '0')}.{tenths}</span>
      </button>
      <button
        onClick={resetStopwatch}
        disabled={stopwatchMs === 0 && !stopwatchRunning}
        title="リセット"
        aria-label="ストップウォッチをリセット"
        className="shrink-0 px-2 py-1.5 rounded-lg text-base font-bold min-h-[44px] min-w-[44px]
                   bg-white dark:bg-gray-700 text-gray-500 dark:text-gray-400
                   border border-gray-300 dark:border-gray-600
                   hover:bg-gray-100 dark:hover:bg-gray-600
                   disabled:opacity-40 disabled:cursor-not-allowed"
      >
        ⟲
      </button>
    </>
  );
}

export default function JudgeSheet({
  ref,
  apparatus,
  eJudgeCount,
  recordId,
  sessionId,
  mode,
  athleteName = '',
  pageNumber = 0,
  showApparatusTabs = true,
  toolbarExtra,
  onRoster,
  onHistoryBack,
  onHistoryForward,
  onDelete,
  clipboard,
  onHome,
  onApparatusChange,
  digitalAthleteName,
  headerOverlay,
  suppressSave = false,
  sessionName,
  sessionCaption,
  rotationId,
}: Props) {
  useWakeLock();
  // ステータスバー背景をツールバー色に合わせる（iOS ホーム画面 Web App）
  useThemeColor('toolbar');

  // 保存時に rotationId を保持（最新値を ref で参照）
  const rotationIdRef = useRef(rotationId);
  useEffect(() => { rotationIdRef.current = rotationId; }, [rotationId]);

  // === Refs ===
  const staticCanvasRef = useRef<HTMLCanvasElement>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const strokes = useRef<Stroke[]>([]);
  const spatialGrid = useRef<SpatialGrid>(createGrid());
  const undoStack = useRef<UndoOp[]>([]);
  const redoStack = useRef<UndoOp[]>([]);
  const horizontalLines = useRef<HLine[]>([]);
  // 消しゴムでなぞっている間に消した線。離したときに1回ぶんの履歴にまとめる
  const eraseBatch = useRef<ErasedStroke[]>([]);
  // 横線のドラッグを始めたときの状態
  const linesBeforeDrag = useRef<HLine[] | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  // デジタルスコアは React state で管理（手動入力ペース → 高頻度ではない）
  const [digitalScores, setDigitalScores] = useState<DigitalScores>(() => emptyScores(eJudgeCount));
  const digitalScoresRef = useRef<DigitalScores>(digitalScores);
  useEffect(() => { digitalScoresRef.current = digitalScores; }, [digitalScores]);
  const draggingLineIdx = useRef<number | null>(null);
  const draggingHandle = useRef<'left' | 'right' | null>(null); // どちらのハンドルをドラッグ中か
  const cur = useRef<Stroke | null>(null);
  const colorRef = useRef('#000000');
  const settingsRef = useRef(loadJudgeSettings());
  const lineWidthRef = useRef(settingsRef.current.penWidth);
  const eraserMode = useRef(false);
  const drawing = useRef(false);
  const activePointerId = useRef<number | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsavedSince = useRef<number | null>(null);
  // 用紙座標での表示範囲。画面のpx を viewScale で割ったもの
  const sizeRef = useRef<Size>({ w: 0, h: 0 });
  // 手書きがある記録の用紙の大きさ。向きや端末が違っても、この大きさを画面に収めて表示する
  const paperRef = useRef<Size | null>(null);
  const viewScale = useRef(1);
  const layoutRef = useRef<() => void>(() => {});
  const prevRecordId = useRef<string>('');
  const loadedRecordId = useRef<string | null>(null);
  // 読み込み時にレコードが存在しなかったか（開いただけのページを保存しないための判定）
  const loadedMissing = useRef(false);
  // 自動で入れた既定の横線（JSON）。これと同じなら利用者の編集とはみなさない
  const defaultLinesJson = useRef('[]');
  const lastWrite = useRef<Promise<void> | null>(null);
  const failedWriteId = useRef<string | null>(null);
  const [saveErrorId, setSaveErrorId] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<{ id: string; failed: boolean } | null>(null);
  // 読み込みが LOADING_MESSAGE_DELAY を超えた recordId（待ち表示を出す対象）
  const [slowLoadId, setSlowLoadId] = useState<string | null>(null);
  const prevApparatus = useRef<Apparatus>(apparatus);
  const prevAthleteName = useRef(athleteName);
  const prevPageNumber = useRef(pageNumber);
  // digitalAthleteName は同一recordId内（同じページ）でユーザが任意に書き換える可能性があるので、
  // 「最新値」を常にrefで持っておき、flushSave時にそれを使う。
  // 削除/リナンバリング中の保存抑止フラグ
  const suppressSaveRef = useRef(suppressSave);
  useEffect(() => { suppressSaveRef.current = suppressSave; }, [suppressSave]);

  const digitalAthleteNameRef = useRef(digitalAthleteName);
  // 初回（マウント時）はスキップして、以降の prop 変更でのみ自動保存をトリガー。
  const digitalAthleteNameInitialized = useRef(false);
  useEffect(() => {
    digitalAthleteNameRef.current = digitalAthleteName;
    if (!digitalAthleteNameInitialized.current) {
      digitalAthleteNameInitialized.current = true;
      return;
    }
    saveRef.current();
  }, [digitalAthleteName]);
  const pendingDefaultHorizontalLine = useRef(false);
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);
  // ツールバーのポップオーバー類
  const [showPenPopover, setShowPenPopover] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const penButtonRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  // 復旧ボタンから呼ぶための ref（useEffect 内で実体をセット）
  const resetStuckStateRef = useRef<() => void>(() => {});

  const ndItems = useMemo(() => getNDChecklist(apparatus), [apparatus]);
  const hasND = ndItems.length > 0;
  const hasCV = apparatus === 'FX' || apparatus === 'HB';
  const apparatusInfo = APPARATUS_LIST.find(a => a.code === apparatus);

  // 跳馬画像の状態
  const vaultImg = useRef<HTMLImageElement | null>(null);
  const [vaultView, setVaultView] = useState(loadVaultView);
  const vaultViewRef = useRef(vaultView);
  const showVaultView = useCallback((view: VaultView) => {
    vaultViewRef.current = view;
    setVaultView(view);
  }, []);

  // 跳馬画像の読み込み
  useEffect(() => {
    if (apparatus !== 'VT') return;
    if (vaultImg.current) return;
    const img = new Image();
    img.src = import.meta.env.BASE_URL + 'vault_image.jpeg';
    img.onload = () => {
      vaultImg.current = img;
      redrawStatic();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apparatus]);

  // === Context getters (desynchronized for active layer) ===
  const getStaticCtx = useCallback(() =>
    staticCanvasRef.current?.getContext('2d') ?? null, []);

  const getActiveCtx = useCallback((): CanvasRenderingContext2D | null => {
    const cv = activeCanvasRef.current;
    if (!cv) return null;
    return cv.getContext('2d', { desynchronized: true } as CanvasRenderingContext2DSettings) as CanvasRenderingContext2D | null;
  }, []);

  // 保存・共有に使う用紙の大きさ。元の用紙の外に書き足した分だけ広げる
  const measurePaper = useCallback((data: Stroke[], lines: HLine[]): Size => {
    if (data.length === 0 && lines.length === 0) {
      paperRef.current = null;
      return { ...sizeRef.current };
    }
    const base = paperRef.current ?? sizeRef.current;
    const extent = inkExtent(data, lines);
    paperRef.current = { w: Math.max(base.w, extent.w), h: Math.max(base.h, extent.h) };
    return { ...paperRef.current };
  }, []);

  // --- 即時保存 ---
  // 注意: recordId 変更時に前の種目を保存する際、apparatus props は既に新しい値に
  // なっている可能性がある。そのため保存に必要な情報は全て引数で受け取る。
  const flushSave = useCallback((
    id: string,
    data: Stroke[],
    saveApparatus: Apparatus,
    saveAthleteName: string,
    savePageNumber: number,
    saveLines?: HLine[],
    saveScores?: DigitalScores,
    saveDigitalAthleteName?: string,
  ) => {
    // 書き込めないとき（未読込・保存抑止中）は保留中のタイマーを残し、未保存の変更があることを示し続ける
    if (id !== loadedRecordId.current || suppressSaveRef.current) return Promise.resolve();
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    unsavedSince.current = null;
    const linesToSave = saveLines ?? horizontalLines.current;
    const scoresToSave = saveScores ?? digitalScoresRef.current;
    // 開いただけで何も書いていない新規ページは保存しない（空レコードを増やさない）
    const untouchedLines = linesToSave.length === 0 || JSON.stringify(linesToSave) === defaultLinesJson.current;
    if (loadedMissing.current && data.length === 0 && !hasAnyScore(scoresToSave) &&
        !saveDigitalAthleteName?.trim() && untouchedLines) {
      return lastWrite.current ?? Promise.resolve();
    }
    loadedMissing.current = false;
    const { w, h } = measurePaper(data, linesToSave);
    const write = db.memoRecords.put({
      id,
      sessionId,
      athleteName: saveAthleteName,
      apparatus: saveApparatus,
      pageNumber: savePageNumber,
      strokes: data.map(s => ({ points: s.points, color: s.color, width: s.width })),
      lines: linesToSave.length > 0 ? linesToSave : undefined,
      canvasW: w || undefined,
      canvasH: h || undefined,
      digitalScores: hasAnyScore(scoresToSave) ? scoresToSave : undefined,
      digitalAthleteName: saveDigitalAthleteName,
      rotationId: rotationIdRef.current,
      vaultView: saveApparatus === 'VT' ? vaultViewRef.current : undefined,
      updatedAt: new Date(),
    }).then(() => {});
    lastWrite.current = write;
    void write.then(
      () => {
        if (lastWrite.current !== write) return;
        failedWriteId.current = null;
        setSaveErrorId(null);
      },
      () => {
        if (lastWrite.current !== write) return;
        failedWriteId.current = id;
        setSaveErrorId(id);
      },
    );
    return write;
  }, [sessionId, measurePaper]);

  // --- デバウンス保存 ---
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    saveRef.current = () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (suppressSaveRef.current || loadedRecordId.current !== recordId) return;
      // 現在の値をキャプチャ
      const id = recordId;
      const a = apparatus;
      const an = athleteName;
      const pn = pageNumber;
      const now = performance.now();
      unsavedSince.current ??= now;
      const delay = Math.max(0, Math.min(SAVE_DEBOUNCE, unsavedSince.current + SAVE_MAX_WAIT - now));
      saveTimer.current = setTimeout(() => {
        if (suppressSaveRef.current) return;
        flushSave(
          id, strokes.current, a, an, pn,
          undefined,
          digitalScoresRef.current,
          digitalAthleteNameRef.current,
        );
      }, delay);
    };
  }, [recordId, apparatus, athleteName, pageNumber, flushSave]);

  // === テンプレート描画 (Static Canvas のみ) ===
  const drawTemplate = useCallback(() => {
    const c = getStaticCtx();
    if (!c) return;
    const { w, h } = sizeRef.current;
    if (w === 0) return;

    const ndW = hasND ? Math.floor(w * ND_WIDTH_RATIO) : 0;
    const mainW = w - ndW;

    c.save();

    // --- モード別ヘッダー領域 ---
    if (mode === 'trial' || mode === 'individual') {
      // 試技会モード: 選手名 + 種目名をラベル表示
      c.fillStyle = '#1B4F72';
      c.font = 'bold 16px "Noto Sans JP", sans-serif';
      const label = `${athleteName} ${apparatus} ${apparatusInfo?.name ?? ''}`;
      c.fillText(label, 10, LABEL_H / 2 + 6);
      // ラベル下に薄い区切り線
      c.strokeStyle = '#ddd';
      c.lineWidth = 0.5;
      c.beginPath();
      c.moveTo(0, LABEL_H);
      c.lineTo(w, LABEL_H);
      c.stroke();
    } else {
      // 大会モード: 種目名のみCanvasに描画。番号・選手名は HTML オーバーレイ (headerOverlay) で入力
      c.fillStyle = '#1B4F72';
      c.font = 'bold 16px "Noto Sans JP", sans-serif';
      const apparatusLabel = `${apparatus} ${apparatusInfo?.name ?? ''}`;
      c.fillText(apparatusLabel, 10, LABEL_H / 2 + 6);
      // ラベル下に薄い区切り線
      c.strokeStyle = '#ddd';
      c.lineWidth = 0.5;
      c.beginPath();
      c.moveTo(0, LABEL_H);
      c.lineTo(w, LABEL_H);
      c.stroke();
    }

    // --- 跳馬画像（VT のみ） ---
    if (apparatus === 'VT' && vaultImg.current) {
      const img = vaultImg.current;
      const drawAreaTop = LABEL_H;
      const drawAreaBottom = h;
      const drawAreaH = drawAreaBottom - drawAreaTop;
      const drawAreaW = mainW;
      // 描画エリアに余裕を持って収まるようフィット（80%マージン）
      const fitScale = Math.min(
        (drawAreaW * 0.8) / img.width,
        (drawAreaH * 0.8) / img.height,
      );
      const scale = fitScale * vaultView.scale;
      const imgW = Math.ceil(img.width * scale);
      const imgH = Math.ceil(img.height * scale);
      const cx = drawAreaW / 2;
      const cy = drawAreaTop + drawAreaH / 2;

      c.save();
      c.globalAlpha = 0.25;
      c.translate(cx, cy);
      if (vaultView.flip) c.scale(-1, 1);
      c.drawImage(img, -imgW / 2, -imgH / 2, imgW, imgH);
      c.restore();
    }

    // --- ND 項目（右下） ---
    if (hasND) {
      c.fillStyle = '#555';
      c.font = '12px "Noto Sans JP", sans-serif';
      const ndTotalH = ndItems.length * 28;
      const ndStartY = h - ndTotalH - 8;
      ndItems.forEach((item, i) => {
        const y = ndStartY + i * 28;
        c.fillText(`□ ${item.label}`, mainW + 10, y);
      });
      c.fillStyle = '#666';
      c.font = 'bold 13px "Noto Sans JP", sans-serif';
      c.fillText('ND', mainW + 8, ndStartY - 14);
    }

    // --- CV ラベル ---
    if (hasCV) {
      const cvTop = h - CV_LABEL_H;
      c.strokeStyle = '#999';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, cvTop);
      c.lineTo(w * 0.3, cvTop);
      c.stroke();
      c.fillStyle = '#888';
      c.font = '12px "Noto Sans JP", sans-serif';
      c.fillText('CV：', 6, cvTop + 18);
    }

    // --- 横線（VT以外） ---
    if (apparatus !== 'VT') {
      for (const hl of horizontalLines.current) {
        // 線本体
        c.strokeStyle = '#000000';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(HLINE_LEFT_MARGIN, hl.y);
        c.lineTo(hl.right, hl.y);
        c.stroke();
        // 左ハンドル（塗りつぶし丸）— 移動用
        c.fillStyle = '#666';
        c.beginPath();
        c.arc(HLINE_LEFT_MARGIN, hl.y, HLINE_HANDLE_R, 0, Math.PI * 2);
        c.fill();
        // 右ハンドル（白抜き丸）— 長さ変更用
        c.strokeStyle = '#666';
        c.lineWidth = 2;
        c.fillStyle = '#fff';
        c.beginPath();
        c.arc(hl.right, hl.y, HLINE_HANDLE_R, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
    }

    c.restore();
  }, [getStaticCtx, hasND, hasCV, ndItems, mode, athleteName, apparatus, apparatusInfo, vaultView]);

  // === Static Canvas 全再描画 ===
  const redrawStatic = useCallback(() => {
    const c = getStaticCtx();
    if (!c) return;
    clearCanvas(c);
    drawTemplate();
    for (const s of strokes.current) drawSmoothStroke(c, s);
  }, [getStaticCtx, drawTemplate]);

  // 描画関数を ref 化し、レイアウトと Pointer Events の useEffect 依存を安定化
  const redrawStaticRef = useRef(redrawStatic);
  useEffect(() => { redrawStaticRef.current = redrawStatic; }, [redrawStatic]);

  // === Active Canvas クリア ===
  const clearActive = useCallback(() => {
    const c = getActiveCtx();
    if (c) clearCanvas(c);
  }, [getActiveCtx]);

  // --- recordId変更時: 前を保存 → 新を復元 ---
  useEffect(() => {
    if (prevRecordId.current && prevRecordId.current !== recordId) {
      if (suppressSaveRef.current) {
        // 削除/リナンバリング中: 保留中の保存タイマーだけキャンセルし、書き戻しはしない
        if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
        unsavedSince.current = null;
      } else {
        flushSave(
          prevRecordId.current, strokes.current,
          prevApparatus.current, prevAthleteName.current, prevPageNumber.current,
          undefined,
          digitalScoresRef.current,
          digitalAthleteNameRef.current,
        );
      }
    }
    let cancelled = false;
    loadedRecordId.current = null;
    prevRecordId.current = recordId;
    prevApparatus.current = apparatus;
    prevAthleteName.current = athleteName;
    prevPageNumber.current = pageNumber;

    db.memoRecords.get(recordId).then((saved) => {
      if (cancelled) return;
      loadedRecordId.current = recordId;
      loadedMissing.current = !saved;
      defaultLinesJson.current = '[]';
      strokes.current = saved
        ? saved.strokes.map(s => ({ points: s.points, color: s.color, width: s.width ?? settingsRef.current.penWidth }))
        : [];
      if (apparatus === 'VT') showVaultView(saved?.vaultView ?? loadVaultView());
      paperRef.current = saved?.canvasW && saved.canvasH ? { w: saved.canvasW, h: saved.canvasH } : null;
      // デジタルスコアの読み込み（人数差を吸収）
      const loadedScores = saved?.digitalScores;
      const scores = loadedScores ? { ...loadedScores, e: loadedScores.e.slice(0, eJudgeCount) } : emptyScores(eJudgeCount);
      while (scores.e.length < eJudgeCount) scores.e.push(undefined);
      digitalScoresRef.current = scores;
      setDigitalScores(scores);
      // 旧フォーマット(number[])からの移行対応
      const rawLines = saved?.lines ?? [];
      horizontalLines.current = rawLines.map((l: HLine | number) =>
        typeof l === 'number' ? { y: l, right: sizeRef.current.w * 0.8 } : l
      );
      // 「フレッシュなページ」= レコードが無い、または事前作成された空レコード
      // （strokes/lines/digitalScores すべて未入力、digitalAthleteName だけ持つ）。
      // ローテーション登録で memoRecord が先に作られるケースでも自動横線マクロを発動させる。
      const isFreshPage = !saved
        || (
          saved.strokes.length === 0
          && (!saved.lines || saved.lines.length === 0)
          && !saved.digitalScores
        );
      pendingDefaultHorizontalLine.current = isFreshPage
        && apparatus !== 'VT'
        && settingsRef.current.autoHorizontalLine;
      spatialGrid.current = rebuildGrid(strokes.current);
      undoStack.current = [];
      redoStack.current = [];
      eraseBatch.current = [];
      setCanUndo(false);
      setCanRedo(false);
      layoutRef.current();
      setLoadState({ id: recordId, failed: false });
      // 同じ recordId に戻ってきたとき、前回の「遅かった」記録で待ち表示が一瞬出ないようにする
      setSlowLoadId(null);
    }).catch(() => {
      if (cancelled) return;
      loadedRecordId.current = null;
      setLoadState({ id: recordId, failed: true });
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordId]);

  // 読み込みが長引いたときだけ「読み込み中」を出す（それまでは操作だけ止めて画面はそのまま）
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (loadedRecordId.current !== recordId) setSlowLoadId(recordId);
    }, LOADING_MESSAGE_DELAY);
    return () => window.clearTimeout(timer);
  }, [recordId]);

  // === 両Canvas の大きさと倍率を画面に合わせる（リサイズ時と読み込み時） ===
  useEffect(() => {
    const wrap = wrapRef.current;
    const staticCv = staticCanvasRef.current;
    const activeCv = activeCanvasRef.current;
    if (!staticCv || !activeCv || !wrap) return;

    const layout = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dpr = window.devicePixelRatio || 1;
      const screen = { w: rect.width, h: rect.height };
      const hasInk = strokes.current.length > 0 || horizontalLines.current.length > 0;
      if (hasInk) paperRef.current ??= { ...sizeRef.current };
      const scale = hasInk && paperRef.current
        ? fitPaper(paperRef.current, screen, inkExtent(strokes.current, horizontalLines.current))
        : 1;
      viewScale.current = scale;
      sizeRef.current = { w: screen.w / scale, h: screen.h / scale };

      for (const cv of [staticCv, activeCv]) {
        cv.width = rect.width * dpr;
        cv.height = rect.height * dpr;
      }
      // scale は getContext ごとにセットが必要
      const sc = staticCv.getContext('2d');
      if (sc) sc.scale(dpr * scale, dpr * scale);
      const ac = activeCv.getContext('2d', { desynchronized: true } as CanvasRenderingContext2DSettings) as CanvasRenderingContext2D | null;
      if (ac) ac.scale(dpr * scale, dpr * scale);

      if (pendingDefaultHorizontalLine.current) {
        horizontalLines.current = createDefaultHorizontalLines();
        defaultLinesJson.current = JSON.stringify(horizontalLines.current);
        pendingDefaultHorizontalLine.current = false;
        saveRef.current();
        setTick(t => t + 1);
      }
      redrawStaticRef.current();
    };
    layoutRef.current = layout;
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(wrap);
    return () => ro.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apparatus, eJudgeCount]);

  useEffect(() => { redrawStatic(); }, [redrawStatic]);

  // clearActive などを ref 化し、Pointer Events の useEffect 依存を安定化
  const clearActiveRef = useRef(clearActive);
  useEffect(() => { clearActiveRef.current = clearActive; }, [clearActive]);
  const getStaticCtxRef = useRef(getStaticCtx);
  useEffect(() => { getStaticCtxRef.current = getStaticCtx; }, [getStaticCtx]);
  const getActiveCtxRef = useRef(getActiveCtx);
  useEffect(() => { getActiveCtxRef.current = getActiveCtx; }, [getActiveCtx]);

  // --- 操作履歴 ---
  const syncHistory = useCallback(() => {
    setCanUndo(undoStack.current.length > 0);
    setCanRedo(redoStack.current.length > 0);
  }, []);
  const pushHistory = useCallback((op: UndoOp) => {
    undoStack.current.push(op);
    redoStack.current = [];
    syncHistory();
  }, [syncHistory]);
  const commitErase = useCallback(() => {
    if (eraseBatch.current.length === 0) return;
    const items = eraseBatch.current;
    eraseBatch.current = [];
    pushHistory({ type: 'erase', items });
  }, [pushHistory]);
  const commitLines = useCallback((before: HLine[]) => {
    const after = copyLines(horizontalLines.current);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    pushHistory({ type: 'lines', before, after });
    saveRef.current();
  }, [pushHistory]);

  // 最後の線を消した直後やアプリを隠した時も、保留中の変更を現在のレコードに書き込む。
  const flushPendingSave = useCallback(() => {
    if (!saveTimer.current && failedWriteId.current !== prevRecordId.current) {
      return lastWrite.current ?? Promise.resolve();
    }
    return flushSave(
      prevRecordId.current, strokes.current, prevApparatus.current, prevAthleteName.current,
      prevPageNumber.current, undefined, digitalScoresRef.current, digitalAthleteNameRef.current,
    );
  }, [flushSave]);
  useImperativeHandle(ref, () => ({ flush: flushPendingSave }), [flushPendingSave]);
  useEffect(() => {
    return () => { void flushPendingSave(); };
  }, [flushPendingSave]);

  // ========== ネイティブ Pointer Events（2層Canvas版・安定化） ==========
  // 描画中にリスナーが再登録されないよう、依存は安定したコールバックだけにする（sessionId が変わらない限り不変）。
  // それ以外の最新の関数は ref 経由で参照する。
  useEffect(() => {
    const activeCv = activeCanvasRef.current;
    if (!activeCv) return;

    let lastPtrEventTime = 0;   // 最終 pointer event 時刻 (自動復旧の判定用)
    let moveLogCounter = 0;     // move ログ間引き用
    let penDown = false;        // ペンが画面に触れているか
    let lastPenTime = -Infinity; // 最後にペンが触れていた時刻

    const safeHasCapture = (id: number): boolean => {
      try { return activeCv.hasPointerCapture(id); } catch { return false; }
    };

    const getPos = (e: PointerEvent, r = activeCv.getBoundingClientRect()): Point => {
      return { x: (e.clientX - r.left) / viewScale.current, y: (e.clientY - r.top) / viewScale.current };
    };

    // FIX: iPad PWA でポインターが「迷子」になるのを防ぐため、保持中の pointer capture を確実に解放する
    const releaseCapture = (id: number | null) => {
      if (id == null) return;
      try {
        if (activeCv.hasPointerCapture(id)) activeCv.releasePointerCapture(id);
      } catch { /* ignore */ }
    };

    const finishLineDrag = () => {
      releaseCapture(activePointerId.current);
      draggingLineIdx.current = null;
      draggingHandle.current = null;
      drawing.current = false;
      activePointerId.current = null;
      if (linesBeforeDrag.current) commitLines(linesBeforeDrag.current);
      linesBeforeDrag.current = null;
    };

    const finishStroke = () => {
      commitErase();
      if (!drawing.current) return;
      logPtr({ ev: 'finish', d: drawing.current, a: activePointerId.current, note: `pts=${cur.current?.points.length ?? 0}` });
      releaseCapture(activePointerId.current);
      drawing.current = false;
      activePointerId.current = null;
      const finished = cur.current;
      cur.current = null;

      // Active Canvas クリア
      clearActiveRef.current();

      if (!finished) return;

      // 確定ストロークを Static Canvas に描画
      const sc = getStaticCtxRef.current();
      if (sc) drawSmoothStroke(sc, finished);

      // データに追加
      const idx = strokes.current.length;
      strokes.current.push(finished);
      insertStroke(spatialGrid.current, idx, finished);
      pushHistory({ type: 'add', stroke: finished });
      saveRef.current();
    };

    // 消しゴムモード: ポインター位置のストロークを削除
    const eraseAt = (p: Point) => {
      const idx = findStrokeAtIndexed(strokes.current, spatialGrid.current, p, ERASER_WIDTH);
      if (idx >= 0) {
        const removed = strokes.current[idx];
        strokes.current.splice(idx, 1);
        spatialGrid.current = rebuildGrid(strokes.current);
        eraseBatch.current.push({ stroke: removed, index: idx });
        redrawStaticRef.current();
        saveRef.current();
      }
    };

    // 前回の位置から p までを、消しゴムの幅より細かく刻んで消す（速く動かしても消し残さない）
    let lastErasePoint: Point | null = null;
    const eraseTo = (p: Point) => {
      const from = lastErasePoint ?? p;
      const steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / (ERASER_WIDTH / 2)));
      for (let k = 1; k <= steps; k++) {
        eraseAt({ x: from.x + (p.x - from.x) * k / steps, y: from.y + (p.y - from.y) * k / steps });
      }
      lastErasePoint = p;
    };

    // 消しゴムカーソル: Active Canvas に円を描画して消去範囲を可視化
    const drawEraserCursor = (p: Point) => {
      const ac = getActiveCtxRef.current();
      if (!ac) return;
      clearCanvas(ac);
      ac.beginPath();
      ac.arc(p.x, p.y, ERASER_WIDTH, 0, Math.PI * 2);
      ac.strokeStyle = '#000000';
      ac.lineWidth = 2;
      ac.stroke();
    };

    const onDown = (e: PointerEvent) => {
      // FIX: 自動復旧 — drawing.current が残ったまま STALE_POINTER_MS 以上 pointer event が来ていなければ、
      // ステートが詰まっていると判断して強制リセットしてから新しい down を処理する
      const now = performance.now();
      if (drawing.current && lastPtrEventTime > 0 && now - lastPtrEventTime > STALE_POINTER_MS) {
        logPtr({ ev: 'auto-recover', d: drawing.current, a: activePointerId.current, note: `gap=${Math.round(now - lastPtrEventTime)}ms` });
        resetStuckState();
      }
      lastPtrEventTime = now;

      const isTouch = e.pointerType === 'touch';
      if (isTouch && drawing.current) return; // 手のひらが横線のハンドルに触れても筆記を継続する
      if (!isTouch && drawing.current) resetStuckState();
      if (e.pointerType === 'pen') { penDown = true; lastPenTime = now; markPenUse(); }
      const p = getPos(e);
      logPtr({ ev: 'down', pt: e.pointerType, pid: e.pointerId, x: p.x, y: p.y, pr: e.pressure, d: drawing.current, a: activePointerId.current, cap: safeHasCapture(e.pointerId) });

      // 横線ハンドル判定（タッチでも操作可能、消しゴムモード時はタップで削除）
      if (horizontalLines.current.length > 0) {
        const hitRadius = HLINE_HANDLE_HIT / Math.min(1, viewScale.current);
        for (let i = 0; i < horizontalLines.current.length; i++) {
          const hl = horizontalLines.current[i];
          const onLeft = Math.hypot(p.x - HLINE_LEFT_MARGIN, p.y - hl.y) < hitRadius;
          const onRight = Math.hypot(p.x - hl.right, p.y - hl.y) < hitRadius;
          if (!onLeft && !onRight) continue;

          e.preventDefault();

          // 消しゴムモード: ハンドルタップでこの線を削除
          if (eraserMode.current) {
            const before = copyLines(horizontalLines.current);
            horizontalLines.current.splice(i, 1);
            commitLines(before);
            redrawStaticRef.current();
            // 手書きを消したときと同じく、使い終わったらペンに戻す
            eraserMode.current = false;
            setTick(t => t + 1);
            return;
          }

          // 通常モード: ハンドルドラッグ開始
          activePointerId.current = e.pointerId;
          try { activeCv.setPointerCapture(e.pointerId); } catch { /* ignore */ }
          linesBeforeDrag.current = copyLines(horizontalLines.current);
          draggingLineIdx.current = i;
          draggingHandle.current = onLeft ? 'left' : 'right';
          drawing.current = true;
          return;
        }
      }

      // タッチは描画に使わない（パームリジェクション）
      if (isTouch) return;

      e.preventDefault();
      activePointerId.current = e.pointerId;
      // FIX: iPad PWA で Apple Pencil のポインターを途中で見失わないよう capture
      try { activeCv.setPointerCapture(e.pointerId); } catch { /* ignore */ }

      // 消しゴムモード
      if (eraserMode.current) {
        drawing.current = true;
        cur.current = null;
        lastErasePoint = null;
        eraseTo(p);
        drawEraserCursor(p);
        return;
      }

      drawing.current = true;
      cur.current = { points: [p], color: colorRef.current, width: lineWidthRef.current };
      const ac = getActiveCtxRef.current();
      if (ac) drawSmoothStroke(ac, cur.current);
    };

    const onMove = (e: PointerEvent) => {
      lastPtrEventTime = performance.now();
      if (e.pointerType === 'pen') {
        penDown = e.buttons !== 0 || e.pressure > 0;
        if (penDown) { lastPenTime = lastPtrEventTime; markPenUse(); }
      }
      // 異常検知: drawing 中なのに pointerId が違う move が来たら記録（高シグナル）
      if (drawing.current && activePointerId.current !== null && e.pointerId !== activePointerId.current) {
        logPtr({ ev: 'mismatch', pt: e.pointerType, pid: e.pointerId, d: drawing.current, a: activePointerId.current });
      }
      if (!drawing.current || e.pointerId !== activePointerId.current) return;
      // 間引きしてmove logを残す（直近の流れを把握）
      moveLogCounter++;
      if (moveLogCounter % 30 === 0) {
        logPtr({ ev: 'move', pt: e.pointerType, pid: e.pointerId, d: drawing.current, a: activePointerId.current, cap: safeHasCapture(e.pointerId) });
      }
      e.preventDefault();

      // Apple Pencil が離れたのに pointerup が届かず、hover の move だけ来るケースを完了扱いにする。
      const hovering = e.pointerType === 'pen' && e.buttons === 0 && e.pressure === 0;
      if (hovering && !cur.current) {
        // 消しゴムでなぞり終えた場合は pointerup と同様にペンへ戻す
        const wasErasing = eraserMode.current && draggingLineIdx.current === null;
        logPtr({ ev: 'pen-hover-finish', pt: e.pointerType, pid: e.pointerId });
        resetStuckState();
        if (wasErasing) {
          eraserMode.current = false;
          setTick(t => t + 1);
        }
        return;
      }

      // 横線ハンドルドラッグ中
      if (draggingLineIdx.current !== null && draggingHandle.current) {
        const p = getPos(e);
        const hl = horizontalLines.current[draggingLineIdx.current];
        const { w, h } = sizeRef.current;
        if (draggingHandle.current === 'left') {
          // 左ハンドル: Y方向移動
          hl.y = Math.max(LABEL_H + 10, Math.min(h - 10, p.y));
        } else {
          // 右ハンドル: X方向の長さ変更
          hl.right = Math.max(HLINE_LEFT_MARGIN + 40, Math.min(w - 10, p.x));
        }
        redrawStaticRef.current();
        return;
      }

      // 消しゴムモード: 移動中もリアルタイム消去
      if (eraserMode.current) {
        const eraserRect = activeCv.getBoundingClientRect();
        for (const sample of e.getCoalescedEvents?.() ?? []) eraseTo(getPos(sample, eraserRect));
        const p = getPos(e, eraserRect);
        eraseTo(p);
        drawEraserCursor(p);
        return;
      }

      if (!cur.current) return;

      const rect = activeCv.getBoundingClientRect();
      const stroke = cur.current;
      const fromIndex = stroke.points.length;
      const append = (sample: PointerEvent) => {
        const point = getPos(sample, rect);
        const last = stroke.points[stroke.points.length - 1];
        if (last.x !== point.x || last.y !== point.y) stroke.points.push(point);
      };
      for (const sample of e.getCoalescedEvents?.() ?? []) {
        if (!hovering || sample.buttons !== 0 || sample.pressure > 0) append(sample);
      }
      if (hovering) {
        logPtr({ ev: 'pen-hover-finish', pt: e.pointerType, pid: e.pointerId });
        finishStroke();
        return;
      }
      append(e);
      const ac = getActiveCtxRef.current();
      if (ac) drawIncrementalSmooth(ac, stroke.points, stroke.color, stroke.width, fromIndex);
    };

    const onUp = (e: PointerEvent) => {
      lastPtrEventTime = performance.now();
      if (e.pointerType === 'pen') penDown = false;
      logPtr({ ev: e.type, pt: e.pointerType, pid: e.pointerId, d: drawing.current, a: activePointerId.current, cap: safeHasCapture(e.pointerId) });
      if (e.pointerId !== activePointerId.current) return;

      // 横線ハンドルドラッグ完了
      if (draggingLineIdx.current !== null) {
        finishLineDrag();
        return;
      }

      const wasEraser = eraserMode.current;
      // 素早い払いでは move が届かず、離した位置が唯一の終点になる。
      if (e.type === 'pointerup' && cur.current) {
        const point = getPos(e);
        const last = cur.current.points[cur.current.points.length - 1];
        if (point.x !== last.x || point.y !== last.y) cur.current.points.push(point);
      }
      finishStroke();
      // 消しゴム使用後は自動でペンに戻る
      if (wasEraser) {
        eraserMode.current = false;
        setTick(t => t + 1);
      }
    };

    // FIX: pointerleave は iPad Safari で誤発火することがあるため、
    // 実際に Canvas 外に出た場合のみ finishStroke する。
    // また、setPointerCapture 中は leave しても引き続き events が届くのでスキップする。
    const onLeave = (e: PointerEvent) => {
      lastPtrEventTime = performance.now();
      if (e.pointerId !== activePointerId.current) return;
      logPtr({ ev: 'leave', pt: e.pointerType, pid: e.pointerId, d: drawing.current, a: activePointerId.current, cap: safeHasCapture(e.pointerId) });
      if (safeHasCapture(e.pointerId)) return;
      const rect = activeCv.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right ||
          e.clientY < rect.top || e.clientY > rect.bottom) {
        if (draggingLineIdx.current !== null) finishLineDrag();
        else finishStroke();
      }
    };

    // 2本指ダブルタップで undo / 3本指タップで一時消しゴム
    let lastTwoFingerTap = 0;
    const onTouchStart = (e: TouchEvent) => {
      e.preventDefault();
      // 書いている手のひらや指の付け根を操作と取り違えないよう、ペンの使用中と直後は受け付けない
      if (penDown || performance.now() - lastPenTime < PEN_GESTURE_GUARD_MS || penUsedWithin(PEN_GESTURE_GUARD_MS)) {
        lastTwoFingerTap = 0;
        return;
      }
      // iPadOS では Apple Pencil 自身も touches に数えられる
      const fingers = Array.from(e.touches).filter(t => (t as Touch & { touchType?: string }).touchType !== 'stylus').length;
      if (fingers === 3) {
        // 指を置く途中の2本目までが undo のタップとして数えられないようにする
        lastTwoFingerTap = 0;
        if (drawing.current) resetStuckState();
        eraserMode.current = true;
        setTick(t => t + 1);
        return;
      }
      if (fingers === 2) {
        const now = performance.now();
        if (now - lastTwoFingerTap < 500) {
          // ダブルタップ検出 → undo
          undoRef.current();
          lastTwoFingerTap = 0;
        } else {
          lastTwoFingerTap = now;
        }
      }
    };
    const onTouchMove = (e: TouchEvent) => { e.preventDefault(); };

    // FIX: iPad PWA がバックグラウンド復帰したとき、描画中ステートが残ったまま戻ると
    // 以降の Apple Pencil 入力が無反応になる。復旧前に未確定ストロークを可能な限り保存する。
    const resetStuckState = () => {
      penDown = false;
      if (draggingLineIdx.current !== null) {
        finishLineDrag();
      } else if (drawing.current) {
        finishStroke();
      } else {
        releaseCapture(activePointerId.current);
        drawing.current = false;
        activePointerId.current = null;
        cur.current = null;
        clearActiveRef.current();
      }
    };
    // 復旧ボタンから呼べるように ref に公開
    resetStuckStateRef.current = resetStuckState;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        logPtr({ ev: 'visibility:hidden', d: drawing.current, a: activePointerId.current });
        resetStuckState();
        flushPendingSave();
      } else {
        logPtr({ ev: 'visibility:visible' });
      }
    };
    const onBlurEvent = () => {
      logPtr({ ev: 'blur', d: drawing.current, a: activePointerId.current });
      resetStuckState();
    };
    const onPageHide = () => {
      logPtr({ ev: 'pagehide', d: drawing.current, a: activePointerId.current });
      resetStuckState();
      flushPendingSave();
    };

    // FIX: pointer capture を OS 側から強制解放されたら（iPad のジェスチャ等）即リセット
    const onLostCapture = (e: PointerEvent) => {
      logPtr({ ev: 'lostcapture', pid: e.pointerId, d: drawing.current, a: activePointerId.current });
      if (e.pointerId === activePointerId.current && !safeHasCapture(e.pointerId)) {
        resetStuckState();
      }
    };

    // FIX: 定期ヘルスチェック — drawing.current が立ったまま STALE_POINTER_MS 経過したらバックグラウンドで自動復旧
    // (これまでは次の pointerdown 時にしか復旧できず、最初の1タップが空振りしていた)
    const healthCheckId = window.setInterval(() => {
      if (drawing.current && lastPtrEventTime > 0 && performance.now() - lastPtrEventTime > STALE_POINTER_MS) {
        logPtr({ ev: 'auto-recover-bg', d: drawing.current, a: activePointerId.current, note: `gap=${Math.round(performance.now() - lastPtrEventTime)}ms` });
        resetStuckState();
      }
    }, 1000);

    // FIX: Pencil 切断で Canvas が pointer capture を握ったまま無応答になり、
    // 復旧ボタンや指タップすら届かなくなるケースに対応。
    // document の capture phase で touchstart/pointerdown を傍受し、
    // ステートが詰まっていれば真っ先にリセットしてから本来のハンドラに渡す。
    const onAnyInputStart = () => {
      if (drawing.current || activePointerId.current !== null) {
        const gap = lastPtrEventTime > 0 ? performance.now() - lastPtrEventTime : Infinity;
        if (gap > STALE_POINTER_MS) {
          logPtr({ ev: 'doc-tap-recover', d: drawing.current, a: activePointerId.current, note: `gap=${Math.round(gap)}ms` });
          resetStuckState();
        }
      }
    };

    activeCv.addEventListener('touchstart', onTouchStart, { passive: false });
    activeCv.addEventListener('touchmove', onTouchMove, { passive: false });
    activeCv.addEventListener('pointerdown', onDown, { passive: false });
    activeCv.addEventListener('pointermove', onMove, { passive: false });
    activeCv.addEventListener('pointerup', onUp);
    activeCv.addEventListener('pointerleave', onLeave);
    activeCv.addEventListener('pointerout', onLeave);
    activeCv.addEventListener('pointercancel', onUp);
    activeCv.addEventListener('lostpointercapture', onLostCapture);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onBlurEvent);
    window.addEventListener('pagehide', onPageHide);
    // document レベルでも傍受（Canvas の pointer capture スコープ外で発火）
    document.addEventListener('touchstart', onAnyInputStart, { capture: true, passive: true });
    document.addEventListener('pointerdown', onAnyInputStart, { capture: true, passive: true });

    return () => {
      activeCv.removeEventListener('touchstart', onTouchStart);
      activeCv.removeEventListener('touchmove', onTouchMove);
      activeCv.removeEventListener('pointerdown', onDown);
      activeCv.removeEventListener('pointermove', onMove);
      activeCv.removeEventListener('pointerup', onUp);
      activeCv.removeEventListener('pointerleave', onLeave);
      activeCv.removeEventListener('pointerout', onLeave);
      activeCv.removeEventListener('pointercancel', onUp);
      activeCv.removeEventListener('lostpointercapture', onLostCapture);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onBlurEvent);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('touchstart', onAnyInputStart, { capture: true } as EventListenerOptions);
      document.removeEventListener('pointerdown', onAnyInputStart, { capture: true } as EventListenerOptions);
      window.clearInterval(healthCheckId);
    };
  }, [flushPendingSave, pushHistory, commitErase, commitLines]);

  // === UI Actions ===
  // 描画中の状態をリセットしてからUI操作を実行（iPad でボタンタップ時の競合防止）
  const cancelDrawing = () => {
    const cv = activeCanvasRef.current;
    const id = activePointerId.current;
    if (cv && id != null) {
      try { if (cv.hasPointerCapture(id)) cv.releasePointerCapture(id); } catch { /* ignore */ }
    }
    drawing.current = false;
    activePointerId.current = null;
    cur.current = null;
    commitErase();
    clearActiveRef.current();
  };

  const undo = () => {
    cancelDrawing();
    const op = undoStack.current.pop();
    if (!op) return;
    if (op.type === 'add') {
      // 末尾に追加されたストロークを取り除く
      strokes.current.pop();
    } else if (op.type === 'erase') {
      // 消した逆順に戻すと、消したときの index がそのまま使える
      for (const item of [...op.items].reverse()) strokes.current.splice(item.index, 0, item.stroke);
    } else if (op.type === 'lines') {
      horizontalLines.current = copyLines(op.before);
    } else {
      // clear: 全ストローク・横線を復元
      strokes.current = [...op.strokes];
      horizontalLines.current = [...op.lines];
    }
    spatialGrid.current = rebuildGrid(strokes.current);
    redoStack.current.push(op);
    syncHistory();
    redrawStaticRef.current();
    saveRef.current();
    setTick(t => t + 1);
  };
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const redo = () => {
    cancelDrawing();
    const op = redoStack.current.pop();
    if (!op) return;
    if (op.type === 'add') {
      strokes.current.push(op.stroke);
    } else if (op.type === 'erase') {
      for (const item of op.items) strokes.current.splice(item.index, 1);
    } else if (op.type === 'lines') {
      horizontalLines.current = copyLines(op.after);
    } else {
      // clear を再適用
      strokes.current = [];
      horizontalLines.current = [];
    }
    spatialGrid.current = rebuildGrid(strokes.current);
    undoStack.current.push(op);
    syncHistory();
    redrawStaticRef.current();
    saveRef.current();
    setTick(t => t + 1);
  };
  const redoRef = useRef(redo);
  redoRef.current = redo;
  const clear = () => {
    cancelDrawing();
    if (strokes.current.length === 0 && horizontalLines.current.length === 0) return;
    pushHistory({
      type: 'clear',
      strokes: [...strokes.current],
      lines: copyLines(horizontalLines.current),
    });
    strokes.current = [];
    horizontalLines.current = [];
    spatialGrid.current = createGrid();
    redrawStaticRef.current();
    clearActiveRef.current();
    saveRef.current();
    setTick(t => t + 1);
  };
  const pickColor = (c: string) => { colorRef.current = c; eraserMode.current = false; setTick(t => t + 1); };
  const toggleEraser = () => { eraserMode.current = !eraserMode.current; setTick(t => t + 1); };
  const setLineWidth = (w: number) => {
    const next = updateJudgeSettings({ penWidth: w });
    settingsRef.current = next;
    lineWidthRef.current = next.penWidth;
    setTick(t => t + 1);
  };

  const [sharing, setSharing] = useState(false);
  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    setShowMoreMenu(false);
    try {
      const { w, h } = measurePaper(strokes.current, horizontalLines.current);
      const displayName = digitalAthleteNameRef.current?.trim() || athleteName;
      const sessionDate = (await db.sessions.get(sessionId))?.date ?? new Date();
      const title = sessionName || sessionId;
      const blob = await exportCurrentSheetBlob({
        apparatus,
        eJudgeCount,
        mode,
        athleteName: displayName,
        sessionName: title,
        sessionDate,
        strokes: strokes.current.map(s => ({ points: s.points, color: s.color, width: s.width })),
        lines: horizontalLines.current.length > 0 ? [...horizontalLines.current] : undefined,
        canvasW: w,
        canvasH: h,
        digitalScores: hasAnyScore(digitalScoresRef.current) ? digitalScoresRef.current : undefined,
        digitalAthleteName: digitalAthleteNameRef.current,
        vaultView: vaultViewRef.current,
      });
      const filename = buildSheetFilename(displayName || `P${pageNumber}`, [apparatus], title, sessionDate);
      await shareFiles([new File([blob], filename, { type: 'image/png' })], filename);
    } catch {
      window.alert('画像を作成できませんでした。もう一度お試しください。');
    } finally {
      setSharing(false);
    }
  };

  const createDefaultHorizontalLine = (): HLine => {
    const { w, h } = sizeRef.current;
    const drawTop = LABEL_H;
    const drawBottom = h;
    // 基準Y: 描画エリアの中央
    let newY = drawTop + (drawBottom - drawTop) / 2;
    // 既存線と重ならないようオフセット
    const existing = horizontalLines.current;
    for (let attempts = 0; attempts < 20; attempts++) {
      const overlap = existing.some(l => Math.abs(l.y - newY) < HLINE_OFFSET_Y);
      if (!overlap) break;
      newY += HLINE_OFFSET_Y;
      if (newY > drawBottom - 20) newY = drawTop + 20;
    }
    const defaultRight = Math.max(
      HLINE_LEFT_MARGIN + 40,
      Math.floor(w * settingsRef.current.horizontalLineLengthRatio) - 10,
    );
    return { y: newY, right: defaultRight };
  };

  // 種目に応じた既定本数で初期横線を生成。FXは設定に従い1or2本、それ以外は1本。
  const createDefaultHorizontalLines = (): HLine[] => {
    const count = apparatus === 'FX' ? settingsRef.current.fxDefaultHorizontalLines : 1;
    const lines: HLine[] = [];
    const saved = horizontalLines.current;
    horizontalLines.current = lines;
    for (let i = 0; i < count; i++) lines.push(createDefaultHorizontalLine());
    horizontalLines.current = saved;
    return lines;
  };

  // 横線追加
  const addHorizontalLine = () => {
    const before = copyLines(horizontalLines.current);
    horizontalLines.current.push(createDefaultHorizontalLine());
    commitLines(before);
    redrawStaticRef.current();
    setTick(t => t + 1);
  };

  // 横線削除（最後に追加されたものを削除）
  const removeLastHorizontalLine = () => {
    if (horizontalLines.current.length === 0) return;
    const before = copyLines(horizontalLines.current);
    horizontalLines.current.pop();
    commitLines(before);
    redrawStaticRef.current();
    setTick(t => t + 1);
  };

  // 跳馬画像の向き・大きさ。手書きと重なりが変わるので、この用紙と一緒に保存する
  const changeVaultView = (patch: Partial<VaultView>) => {
    const next = { ...vaultViewRef.current, ...patch };
    showVaultView(next);
    saveVaultView(next);
    saveRef.current();
  };

  // 採点画面を離れる前に IndexedDB の完了を待つ。失敗時はメモを画面に残す。
  const saveBeforeNavigation = async () => {
    try {
      await flushSave(
        recordId, strokes.current, apparatus, athleteName, pageNumber,
        undefined, digitalScoresRef.current, digitalAthleteNameRef.current,
      );
      return true;
    } catch {
      return false;
    }
  };

  const handleApparatusChange = async (a: Apparatus) => {
    if (!await saveBeforeNavigation()) return;
    onApparatusChange?.(a);
  };

  const handleRoster = async () => {
    if (await saveBeforeNavigation()) onRoster?.();
  };

  const handleHome = async () => {
    if (!await saveBeforeNavigation()) return;
    if (onHome) onHome();
    else navigate('/');
  };

  void tick;

  // ===== 決定点の暫定順位 =====
  // 同一セッション・同一種目の他レコードと比べた現時点の順位。
  // 自分の決定点はローカル state から計算するので、保存のデバウンスを待たずに更新される。
  const sessionScores = useSessionScores(sessionId);
  const liveFinal = calcFinal(digitalScores, apparatus);
  const liveRank = useMemo(() => {
    if (typeof liveFinal !== 'number' || !sessionScores) return null;
    const others = sessionScores.scored
      .filter(s => s.record.id !== recordId
        && s.record.apparatus === apparatus
        && typeof s.final === 'number')
      .map(s => s.final!);
    // 比較相手がいないうちは出さない
    if (others.length === 0) return null;
    return rankAmongFinals(others, liveFinal);
  }, [sessionScores, liveFinal, recordId, apparatus]);

  const handleScoreChange = (next: DigitalScores) => {
    setDigitalScores(next);
    digitalScoresRef.current = next;
    saveRef.current();
  };

  const sheetReady = loadState?.id === recordId && !loadState.failed;
  const loadFailed = loadState?.id === recordId && loadState.failed;
  const showLoadingMessage = !sheetReady && slowLoadId === recordId;

  return (
    <>
      {(loadFailed || showLoadingMessage) && (
        <div role="status" className="fixed inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-white text-gray-600 dark:bg-gray-950 dark:text-gray-300">
          {loadFailed ? (
            <>
              <span>採点メモを読み込めませんでした。</span>
              <button onClick={handleHome} className="rounded-lg bg-primary px-4 py-2 text-white">ホームに戻る</button>
            </>
          ) : '採点メモを読み込み中…'}
        </div>
      )}
      <div inert={!sheetReady} className="h-full flex flex-col overflow-hidden select-none bg-white dark:bg-gray-950">
      {saveErrorId === recordId && (
        <div role="alert" className="flex items-center justify-between gap-3 bg-red-50 px-3 py-1 text-sm text-red-800 dark:bg-red-950 dark:text-red-100">
          <span>メモを保存できません。画面を開いたまま再試行してください。</span>
          <button onClick={() => { void flushPendingSave(); }} className="min-h-11 shrink-0 font-bold underline">再試行</button>
        </div>
      )}
      {/* ツールバー（タッチ44px以上・タップ高速化） */}
      {/* touchAction: manipulation で 300ms 遅延を抑止し、isolation で Canvas 側ポインターキャプチャから分離 */}
      {/* onPointerDown 保険: Canvas に詰まったポインターキャプチャをツールバータップ時に強制解放
          (Apple Pencil 切断で drawing 状態が残ったまま toolbar が無反応化する事象への対策) */}
      <div role="group" aria-label="採点ツール" data-mode={mode} className="sheet-toolbar flex flex-wrap items-center gap-1 px-2 py-2 bg-gray-100 dark:bg-gray-800 shrink-0 whitespace-nowrap relative z-10"
           style={{ touchAction: 'manipulation', isolation: 'isolate', paddingTop: 'max(var(--app-top-inset), 0.5rem)' }}
           onPointerDownCapture={() => {
             if (drawing.current || activePointerId.current !== null) {
               logPtr({ ev: 'toolbar-tap-recover', d: drawing.current, a: activePointerId.current });
               resetStuckStateRef.current();
             }
           }}>
        {/* ストップウォッチ（左端・大きめ） */}
        <Stopwatch key={recordId} apparatus={apparatus} />
        <div className="w-px h-6 bg-gray-300 shrink-0" />

        {/* ペン（色＋太さをポップオーバーに集約） */}
        <div className="shrink-0">
          <button
            ref={penButtonRef}
            onClick={() => { setShowPenPopover(v => !v); setShowMoreMenu(false); }}
            title="ペン色・太さ"
            className={`flex items-center gap-1.5 px-2 h-11 rounded-md transition-all ${
              !eraserMode.current
                ? 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 ring-2 ring-accent/30'
                : 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200'
            }`}
          >
            <span className="inline-block w-5 h-5 rounded-full border border-gray-300 dark:border-gray-500"
              style={{ backgroundColor: colorRef.current }} />
            <svg width="14" height="14" viewBox="0 0 20 20" className="text-gray-400">
              <circle cx="10" cy="10" r={Math.max(2, lineWidthRef.current * 2)} fill="currentColor" />
            </svg>
          </button>
        </div>

        {/* 消しゴム */}
        <button onClick={toggleEraser}
          title="消しゴム"
          className={`flex items-center justify-center w-11 h-11 rounded-md transition-all shrink-0 ${
            eraserMode.current
              ? 'bg-danger text-white shadow-md ring-2 ring-danger/30'
              : 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200'
          }`}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 20H7L3 16c-.8-.8-.8-2 0-2.8L14.6 1.6c.8-.8 2-.8 2.8 0L21.4 5.6c.8.8.8 2 0 2.8L12 18" />
            <path d="M6 12l5.4-5.4" />
          </svg>
        </button>

        <div className="w-px h-6 bg-gray-300" />

        {/* Undo / Redo */}
        <button onClick={undo} disabled={!canUndo}
          title="元に戻す" aria-label="元に戻す"
          className="px-2 py-1.5 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300
                     hover:bg-gray-200 dark:hover:bg-gray-600 active:bg-gray-300 disabled:opacity-30 min-h-[44px] min-w-[44px]">
          ↩
        </button>
        <button onClick={redo} disabled={!canRedo}
          title="やり直し" aria-label="やり直し"
          className="px-2 py-1.5 rounded-lg text-xs bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300
                     hover:bg-gray-200 dark:hover:bg-gray-600 active:bg-gray-300 disabled:opacity-30 min-h-[44px] min-w-[44px]">
          ↪
        </button>

        {/* 横線追加（VT以外） */}
        {apparatus !== 'VT' && (
          <>
            <div className="w-px h-6 bg-gray-300" />
            <button onClick={addHorizontalLine}
              title="横線を追加" aria-label="横線を追加"
              className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold min-h-[44px]
                         bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M3 12h18" />
                <path d="M12 5v4M12 15v4" />
              </svg>
              <span className="toolbar-label">横線</span>
            </button>
          </>
        )}

        <div className="w-px h-6 bg-gray-300" />

        {/* ︙ オーバーフローメニュー */}
        <div className="shrink-0">
          <button ref={moreButtonRef}
            onClick={() => { setShowMoreMenu(v => !v); setShowPenPopover(false); }}
            title="その他"
            className="flex items-center justify-center w-11 h-11 rounded-md bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="5" r="1.5" />
              <circle cx="12" cy="12" r="1.5" />
              <circle cx="12" cy="19" r="1.5" />
            </svg>
          </button>
        </div>

        {toolbarExtra}

        {showApparatusTabs && (
          <div className="flex items-center gap-0.5">
            {APPARATUS_LIST.map((a) => (
              <button key={a.code} onClick={() => handleApparatusChange(a.code)}
                className={`px-2 py-1 rounded text-xs font-bold min-h-[44px] min-w-[44px] ${
                  apparatus === a.code ? 'bg-primary text-white' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                }`}>
                {a.code}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex shrink-0 gap-1">
          <button onClick={onHistoryBack} disabled={!onHistoryBack}
            title="直前に見ていた用紙へ戻る" aria-label="直前に見ていた用紙へ戻る" className={navButtonClass}>
            ←<span className="toolbar-history-label"> 戻る</span>
          </button>
          <button onClick={onHistoryForward} disabled={!onHistoryForward}
            title="戻る前の用紙へ進む" aria-label="戻る前の用紙へ進む" className={navButtonClass}>
            <span className="toolbar-history-label">進む </span>→
          </button>
          {onRoster && (
            <button onClick={handleRoster} title="名簿へ戻る" aria-label="名簿へ戻る" className={navButtonClass}>名簿</button>
          )}
          <button onClick={handleHome} title="ホーム" aria-label="ホーム" className={navButtonClass}>
            ⌂ <span className="toolbar-label">ホーム</span>
          </button>
        </div>
      </div>

      {/* ポップオーバー: ツールバーの overflow に依存しないよう Portal で body に出す */}
      <ToolbarPopover anchor={penButtonRef.current} open={showPenPopover} onClose={() => setShowPenPopover(false)}>
        <div className="p-3 flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            {COLORS.map((c) => (
              <button key={c.value}
                onPointerDown={(e) => {
                  e.preventDefault();
                  pickColor(c.value);
                  setShowPenPopover(false);
                }}
                onClick={() => {
                  pickColor(c.value);
                  setShowPenPopover(false);
                }}
                className={`w-8 h-8 rounded-full border-2 transition-transform shrink-0 ${
                  !eraserMode.current && colorRef.current === c.value
                    ? 'border-accent scale-110 ring-2 ring-accent/30'
                    : 'border-gray-300 dark:border-gray-600'
                }`}
                style={{ backgroundColor: c.value }} />
            ))}
          </div>
          <div className="w-px h-8 bg-gray-300" />
          <div className="flex items-center gap-2 min-h-[32px]">
            <svg width="14" height="14" viewBox="0 0 20 20" className="text-gray-400 shrink-0">
              <circle cx="10" cy="10" r={Math.max(2, lineWidthRef.current * 2.5)} fill="currentColor" />
            </svg>
            <input type="range" min="0.5" max="6" step="0.5"
              value={lineWidthRef.current}
              onChange={(e) => setLineWidth(parseFloat(e.target.value))}
              className="w-24 h-2 accent-accent cursor-pointer" />
            <span className="text-xs text-gray-500 dark:text-gray-400 font-mono w-6 text-center">{lineWidthRef.current}</span>
          </div>
        </div>
      </ToolbarPopover>

      <ToolbarPopover anchor={moreButtonRef.current} open={showMoreMenu} onClose={() => setShowMoreMenu(false)}>
        <div className="py-1 min-w-[180px] flex flex-col">
          <button onClick={handleShare} disabled={sharing}
            className={`flex items-center gap-2 px-3 py-2 text-sm text-left min-h-[40px] hover:bg-gray-100 dark:hover:bg-gray-700 ${
              sharing ? 'text-gray-400' : 'text-gray-700 dark:text-gray-200'
            }`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
              <polyline points="16 6 12 2 8 6" />
              <line x1="12" y1="2" x2="12" y2="15" />
            </svg>
            {sharing ? '生成中…' : 'この画面を共有'}
          </button>
          {clipboard && (
            <>
              <div className="border-t border-gray-200 dark:border-gray-700 my-1" />
              <button onClick={() => { setShowMoreMenu(false); clipboard.onCopy(); }} className={menuItemClass}>用紙をコピー</button>
              <button onClick={() => { setShowMoreMenu(false); clipboard.onCut(); }} className={menuItemClass}>用紙を切り取り</button>
              {clipboard.clip && (
                <>
                  <p className="max-w-[260px] truncate border-t border-gray-200 px-3 pt-2 text-xs font-bold text-gray-500 dark:border-gray-700 dark:text-gray-400">
                    {clipboard.clip.cut ? '切り取り中' : 'コピー中'}: {clipboard.clip.label}
                  </p>
                  {clipboard.clip.items.length === 1 && (
                    <button onClick={() => { setShowMoreMenu(false); clipboard.onPasteHere(); }} className={menuItemClass}>この画面に貼り付け</button>
                  )}
                  {clipboard.onPasteAll && (
                    <button onClick={() => { setShowMoreMenu(false); clipboard.onPasteAll?.(); }} className={menuItemClass}>
                      {clipboard.pasteAllLabel}{clipboard.clip.items.length > 1 && `（${clipboard.clip.items.length}枚）`}
                    </button>
                  )}
                </>
              )}
            </>
          )}
          <div className="border-t border-gray-200 dark:border-gray-700 my-1" />
          {apparatus !== 'VT' && horizontalLines.current.length > 0 && (
            <button onClick={() => { removeLastHorizontalLine(); setShowMoreMenu(false); }}
              className="flex items-center gap-2 px-3 py-2 text-sm text-left text-gray-700 dark:text-gray-200 min-h-[40px] hover:bg-gray-100 dark:hover:bg-gray-700">
              <span className="inline-block w-4 text-center">−</span>
              最後の横線を削除
            </button>
          )}
          {apparatus === 'VT' && (
            <>
              <button onClick={() => { changeVaultView({ flip: !vaultView.flip }); setShowMoreMenu(false); }}
                className={`flex items-center gap-2 px-3 py-2 text-sm text-left min-h-[40px] hover:bg-gray-100 dark:hover:bg-gray-700 ${
                  vaultView.flip ? 'text-accent font-bold' : 'text-gray-700 dark:text-gray-200'
                }`}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3" />
                  <path d="M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3" />
                  <path d="M12 20v2M12 14v2M12 8v2M12 2v2" />
                </svg>
                跳馬画像を反転
              </button>
              <button onClick={() => { changeVaultView({ scale: nextVaultScale(vaultView.scale) }); setShowMoreMenu(false); }}
                className="flex items-center gap-2 px-3 py-2 text-sm text-left text-gray-700 dark:text-gray-200 min-h-[40px] hover:bg-gray-100 dark:hover:bg-gray-700">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <path d="M21 21l-4.35-4.35" />
                  <path d="M11 8v6M8 11h6" />
                </svg>
                跳馬画像のサイズ ({Math.round(vaultView.scale * 100)}%)
              </button>
            </>
          )}
          <div className="border-t border-gray-200 dark:border-gray-700 my-1" />
          <button onClick={() => { clear(); setShowMoreMenu(false); }}
            className="flex items-center gap-2 px-3 py-2 text-sm text-left text-danger font-bold min-h-[40px] hover:bg-red-50 dark:hover:bg-red-900/20">
            <span className="inline-block w-4 text-center">✕</span>
            手書きを全消去
          </button>
          {onDelete && (
            <button onClick={() => { setShowMoreMenu(false); onDelete(); }}
              className="flex items-center gap-2 px-3 py-2 text-sm text-left text-danger font-bold min-h-[44px] hover:bg-red-50 dark:hover:bg-red-900/20">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6M10 11v6M14 11v6" />
              </svg>
              この採点画面を削除
            </button>
          )}
        </div>
      </ToolbarPopover>

      {/* 2層Canvas: Static(下) + Active(上) を絶対配置で重ねる */}
      <div ref={wrapRef} className="sheet-paper flex-1 min-h-0 relative" style={{ touchAction: 'none' }}>
        <canvas ref={staticCanvasRef}
          className="absolute inset-0 w-full h-full bg-white"
          style={{ touchAction: 'none', userSelect: 'none', pointerEvents: 'none' }} />
        <canvas ref={activeCanvasRef}
          className="absolute inset-0 w-full h-full"
          style={{
            touchAction: 'none',
            userSelect: 'none',
            cursor: eraserMode.current
              ? `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${ERASER_WIDTH * 2}' height='${ERASER_WIDTH * 2}'%3E%3Ccircle cx='${ERASER_WIDTH}' cy='${ERASER_WIDTH}' r='${ERASER_WIDTH - 1}' fill='none' stroke='%23E74C3C' stroke-width='2'/%3E%3C/svg%3E") ${ERASER_WIDTH} ${ERASER_WIDTH}, crosshair`
              : 'crosshair',
          }} />
        {/* ヘッダー領域オーバーレイ（選手名の直接入力と、どのセッションか） */}
        <div
          className="absolute left-0 right-0 top-0 flex items-center justify-end pointer-events-none"
          style={{ height: LABEL_H }}
        >
          {headerOverlay && <div className="min-w-0 flex-1 pointer-events-auto">{headerOverlay}</div>}
          {sessionCaption && (
            <span className="sheet-session max-w-[35%] shrink-0 truncate px-3 text-xs text-gray-500">{sessionCaption}</span>
          )}
        </div>
      </div>

      {/* デジタルスコア入力バー（Canvas下部、薄め2段） */}
      <ScoreInputBar
        value={digitalScores}
        eJudgeCount={eJudgeCount}
        apparatus={apparatus}
        rank={liveRank}
        onChange={handleScoreChange}
      />
      </div>
    </>
  );
}

// 空間インデックス付きストローク検索
function findStrokeAtIndexed(
  strokes: Stroke[], grid: SpatialGrid, p: Point, threshold: number,
): number {
  const candidates = queryNear(grid, p, threshold);
  let best = -1;
  for (const si of candidates) {
    if (si >= strokes.length) continue;
    const pts = strokes[si].points;
    if (pts.length === 1 && Math.hypot(p.x - pts[0].x, p.y - pts[0].y) < threshold) {
      best = Math.max(best, si);
      continue;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y, lenSq = dx * dx + dy * dy;
      let t = lenSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) < threshold) {
        // 最も上のストロークを優先
        if (si > best) best = si;
      }
    }
  }
  return best;
}
