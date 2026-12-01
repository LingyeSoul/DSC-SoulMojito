import { useTranslate } from '../../i18n/index.js'
import { closeChat } from '../../services/chat/store.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { IconPanelLeftOutline16 } from '../base/icons.js'
import { IconPlus16 } from '../base/icons-extra.js'
import { Logo } from '../base/Logo.js'
import { requestManagementPanel } from '../panel/managementPanelEvent.js'
import styles from './Sider.module.css'

/** The narrow rail shown in place of the collapsed sider; it takes layout width, never overlays. */
export const CollapsedSider = () => {
  const t = useTranslate()
  return (
    <div className={styles.collapsedRail} data-testid="collapsed-sider">
      <IconButton
        size="m"
        tone="primary"
        icon={<IconPanelLeftOutline16 />}
        tooltip={t('expandSidebar')}
        onClick={() => setSiderCollapsed(false)}
      />
      <IconButton
        size="m"
        tone="primary"
        icon={<IconPlus16 />}
        tooltip={t('newChat')}
        onClick={closeChat}
      />
      <IconButton
        size="m"
        tone="primary"
        icon={<Logo size={16} />}
        tooltip={t('fullPanelTitle')}
        data-testid="open-management-panel"
        onClick={() => requestManagementPanel()}
      />
    </div>
  )
}
