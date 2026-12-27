import type { Session } from '../db/database';

/** 採点画面や一覧に小さく出す、どのセッションかの表示。同じ名前でも見分けられるよう日付を添える */
export const sessionCaption = ({ name, date }: Pick<Session, 'name' | 'date'>) =>
  `${name} ${new Date(date).toLocaleDateString('ja-JP')}`;
