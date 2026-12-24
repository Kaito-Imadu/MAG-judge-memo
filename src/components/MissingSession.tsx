import { useNavigate } from 'react-router-dom';
import NoticeScreen from './NoticeScreen';

export default function MissingSession() {
  const navigate = useNavigate();
  return (
    <NoticeScreen title="セッションが見つかりません"
      message="削除されたか、別の端末で作られたセッションです。ホームの一覧から選び直してください。"
      actionLabel="ホームに戻る" onAction={() => navigate('/', { replace: true })} />
  );
}
