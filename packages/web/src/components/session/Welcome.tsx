import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import { characterLabel } from '../../services/tavern/character.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { CharacterImport } from '../characters/CharacterImport.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './Welcome.module.css'

/** 新对话：问候语 + 输入框。桌面端居中；移动端输入框吸底 */
export const Welcome = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const characters = useChatStore((state) => state.characters)
  const activeCharacter = useChatStore((state) => state.activeCharacter)
  const label = characterLabel(characters, activeCharacter)
  return (
    <div className={styles.container}>
      {isMobile ? <MobileHeader /> : null}
      <div className={styles.welcome}>
        <div className={styles.greeting}>{t('welcomeMessageChat250808')}</div>
        {label ? (
          <div className={styles.character} data-testid="active-character">
            {t('tavernChattingWith', { name: label })}
          </div>
        ) : (
          <div className={styles.emptyCharacter}>
            <span>{t('tavernNoCharacter')}</span>
            <CharacterImport />
          </div>
        )}
        <ChatInput sessionId={null} />
        {isMobile ? <div className={styles.caveat}>{t('contentCaveat')}</div> : null}
      </div>
    </div>
  )
}