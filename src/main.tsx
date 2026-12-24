import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { applyTopInsetExtra, loadJudgeSettings } from './utils/settings'
import { initializeAppearance } from './utils/appearance'
import { startAppUpdates } from './utils/appUpdate'

applyTopInsetExtra(loadJudgeSettings().topInsetExtra)
const disposeAppearance = initializeAppearance()
if (import.meta.hot) import.meta.hot.dispose(disposeAppearance)

startAppUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
