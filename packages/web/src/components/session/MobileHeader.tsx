import { useTranslate } from '../../i18n/index.js'
import { IconButton } from '../base/IconButton.js'
import { IconMenu20 } from '../base/icons-extra.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import styles from './MobileHeader.module.css'

/** Mobile top bar of a screen without a chat header: the menu that opens the drawer. */
export const MobileHeader = () => {
  const t = useTranslate()
  return (
    <div className={styles.header}>
      <IconButton
        size="xl"
        tone="primary"
        icon={<IconMenu20 />}
        aria-label={t('expandSidebar')}
        data-testid="open-mobile-sider"
        onClick={openMobileSider}
      />
    </div>
  )
}
