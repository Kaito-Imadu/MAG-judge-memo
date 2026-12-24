import type { VaultView } from '../db/database';

// 跳馬の背景画像の見せ方。最後に選んだものを次の用紙の初期値にする
const FLIP_KEY = 'vt-image-flip';
const SCALE_KEY = 'vt-image-scale';
const SCALES = [0.5, 0.75, 1.0, 1.25, 1.5];

export function loadVaultView(): VaultView {
  try {
    const scale = parseFloat(localStorage.getItem(SCALE_KEY) ?? '');
    return {
      flip: localStorage.getItem(FLIP_KEY) === 'true',
      scale: SCALES.includes(scale) ? scale : 1,
    };
  } catch {
    return { flip: false, scale: 1 };
  }
}

export function saveVaultView(view: VaultView) {
  try {
    localStorage.setItem(FLIP_KEY, String(view.flip));
    localStorage.setItem(SCALE_KEY, String(view.scale));
  } catch { /* 保存できなくても、この用紙の表示には影響しない */ }
}

export function nextVaultScale(scale: number): number {
  return SCALES[(SCALES.indexOf(scale) + 1) % SCALES.length];
}
