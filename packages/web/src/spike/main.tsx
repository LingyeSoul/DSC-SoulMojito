import { createRoot } from 'react-dom/client'
import { SpikePage } from './SpikePage.js'
import '../app/theme.css'
import './spike.css'

const container = document.getElementById('root')
if (container === null) {
  throw new Error('缺少 #root 挂载节点')
}

createRoot(container).render(<SpikePage />)
