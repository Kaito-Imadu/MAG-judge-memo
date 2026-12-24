import { useEffect, useRef, useState } from 'react';
import type { MemoRecord } from '../db/database';
import type { Apparatus } from '../types';
import { loadVaultImage, renderSheetCanvas, SHEET_SCORE_FOOTER_H } from '../utils/renderSheet';
import { hasMemoContent } from '../utils/memoContent';
import { releaseCanvas } from '../utils/share';

interface Props {
  rec: MemoRecord | undefined;
  apparatus: Apparatus;
  eJudgeCount: number;
  mode: 'trial' | 'competition' | 'individual';
  athleteName?: string;
  // 内部解像度（CSS px）。表示は列幅に合わせて伸縮する
  width: number;
  height: number;
}

// 採点シートの縮小表示。一覧に何十枚も並ぶため、最初から縮小した大きさで描いてメモリを抑える
export default function SheetThumbnail({ rec, apparatus, eJudgeCount, mode, athleteName = '', width, height }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [vaultImg, setVaultImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (apparatus !== 'VT') return;
    let cancelled = false;
    void loadVaultImage().then(img => { if (!cancelled) setVaultImg(img); });
    return () => { cancelled = true; };
  }, [apparatus]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const c = canvas?.getContext('2d');
    if (!canvas || !c) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    c.scale(dpr, dpr);
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, width, height);

    const paperW = rec?.canvasW ?? 1024;
    const paperH = rec?.canvasH ?? 700;
    const fit = Math.min(width / paperW, height / (paperH + SHEET_SCORE_FOOTER_H));
    const sheet = renderSheetCanvas({
      w: paperW,
      h: paperH,
      apparatus,
      eJudgeCount,
      mode,
      athleteName,
      strokes: rec?.strokes ?? [],
      lines: rec?.lines,
      vaultImg: apparatus === 'VT' ? vaultImg : null,
      digitalScores: rec?.digitalScores,
      digitalAthleteName: rec?.digitalAthleteName,
      vaultView: rec?.vaultView,
      renderScale: fit * dpr,
    });
    const drawW = paperW * fit;
    const drawH = (paperH + SHEET_SCORE_FOOTER_H) * fit;
    c.drawImage(sheet, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
    releaseCanvas(sheet);

    c.strokeStyle = '#e0e0e0';
    c.lineWidth = 1;
    c.strokeRect(0, 0, width, height);

    if (!hasMemoContent(rec)) {
      c.fillStyle = '#ffffffcc';
      c.fillRect(0, 0, width, height);
      c.fillStyle = '#6b7280';
      c.font = '12px "Noto Sans JP", sans-serif';
      c.textAlign = 'center';
      c.fillText('未記入', width / 2, height / 2 + 4);
    }
  }, [rec, apparatus, eJudgeCount, mode, athleteName, width, height, vaultImg]);

  return (
    <canvas ref={canvasRef} className="rounded"
      style={{ width: '100%', aspectRatio: `${width} / ${height}` }} />
  );
}
