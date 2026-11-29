import { useTranslate } from '../../i18n/index.js'
import { closeChat } from '../../services/chat/store.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { IconPanelLeftOutline16 } from '../base/icons.js'
import { IconBook16, IconPlus16 } from '../base/icons-extra.js'
import { openLibrary } from '../library/libraryState.js'
import styles from './Sider.module.css'

/** The floating control group shown in place of the collapsed rail. */
export const CollapsedSider = () => {
  const t = useTranslate()
  return (
    <div className={styles.collapsed}>
      <div className={styles.collapsedGroup}>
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
          icon={<IconBook16 />}
          tooltip={t('library')}
          data-testid="open-library"
          onClick={() => openLibrary('characters')}
        />
      </div>
    </div>
  )
}
