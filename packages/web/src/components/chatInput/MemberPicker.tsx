import { useTranslate } from '../../i18n/index.js'
import { Select, type SelectOption } from '../base/Select.js'
import styles from './MemberPicker.module.css'

interface MemberPickerProps {
  /** Enabled members of the group chat; the empty value lets the runtime strategy choose. */
  readonly members: readonly string[]
  readonly value: string
  readonly onChange: (member: string) => void
}

/** The speaker of the next group reply: Auto, or one named enabled member. */
export const MemberPicker = ({ members, value, onChange }: MemberPickerProps) => {
  const t = useTranslate()
  const options: SelectOption<string>[] = [
    { value: '', label: t('autoSpeakerAuto'), testId: 'member-picker-auto' },
    ...members.map((member, index) => ({
      value: member,
      label: member,
      testId: `member-picker-option-${String(index)}`,
    })),
  ]
  return (
    <span className={styles.wrap} title={t('autoSpeakerHint')}>
      <span className={styles.label}>{t('autoSpeaker')}</span>
      <Select<string>
        value={value}
        options={options}
        onChange={onChange}
        placeholder={t('autoSpeakerAuto')}
        ariaLabel={t('autoSpeaker')}
        testId="member-picker"
      />
    </span>
  )
}