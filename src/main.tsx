import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import NoticeScreen from './components/NoticeScreen'
import { applyTopInsetExtra, loadJudgeSettings } from './utils/settings'
import { initializeAppearance } from './utils/appearance'
import { startAppUpdates } from './utils/appUpdate'
import { isPane } from './utils/splitView'

// 2画面表示の中では、画面の端の余白は親（SplitView）が取る
if (isPane) document.documentElement.dataset.pane = ''
applyTopInsetExtra(loadJudgeSettings().topInsetExtra)
const disposeAppearance = initializeAppearance()
if (import.meta.hot) import.meta.hot.dispose(disposeAppearance)

// 更新の切り替えは親だけが行う
if (!isPane) startAppUpdates()

// 想定外のエラーで React の画面が外れたとき、白い画面のままにしない
function showCrashScreen() {
  const container = document.createElement('div')
  container.className = 'fixed inset-0 z-[200]'
  document.body.append(container)
  createRoot(container).render(
    <NoticeScreen title="画面を表示できませんでした"
      message="保存済みの採点メモは残っています。ホームから開き直してください。"
      actionLabel="ホームに戻る"
      onAction={() => {
        window.location.hash = '#/'
        window.location.reload()
      }} />,
  )
}

createRoot(document.getElementById('root')!, {
  onUncaughtError(error) {
    console.error(error)
    showCrashScreen()
  },
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
