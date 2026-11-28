import { create } from 'zustand'
import { getAgentProvider } from '../../services/tavern/provider.js'

/** 设置弹窗的分组：通用设置 / 模型服务 */
export type SettingsSection = 'general' | 'data'

/** 设置弹窗：侧边栏底部与缺少模型服务配置时的提示都可以打开 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
}))

export const openSettings = (section: SettingsSection) =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

/** 模型服务配置不完整时打开设置并选中「模型服务」，返回是否已配置 */
export const ensureProvider = () => {
  if (getAgentProvider() !== null) {
    return true
  }
  openSettings('data')
  return false
}