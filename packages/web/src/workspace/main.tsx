import { createRoot } from 'react-dom/client'
import { WorkspacePage } from './WorkspacePage.js'
import '../app/theme.css'
import './workspace.css'

const container = document.getElementById('root')
if (container === null) {
  throw new Error('缺少 #root 挂载节点')
}

createRoot(container).render(<WorkspacePage />)
