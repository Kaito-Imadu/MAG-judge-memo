import type { Apparatus } from '../types';

export interface ApparatusInfo {
  code: Apparatus;
  name: string;
}

export const APPARATUS_LIST: ApparatusInfo[] = [
  { code: 'FX', name: 'ゆか' },
  { code: 'PH', name: 'あん馬' },
  { code: 'SR', name: 'つり輪' },
  { code: 'VT', name: '跳馬' },
  { code: 'PB', name: '平行棒' },
  { code: 'HB', name: '鉄棒' },
];

export const APPARATUS_MAP = Object.fromEntries(
  APPARATUS_LIST.map((a) => [a.code, a])
) as Record<Apparatus, ApparatusInfo>;
