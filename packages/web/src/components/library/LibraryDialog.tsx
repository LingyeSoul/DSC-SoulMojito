import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconArchive16,
  IconBook16,
  IconBraces16,
  IconGrid16,
  IconMessage16,
  IconSliders16,
  IconUser16,
} from '../base/icons-extra.js'
import { SideNavDialog, type SideNavSection } from '../base/SideNavDialog.js'
import { BackupSection } from './BackupSection.js'
import { CharactersSection } from './CharactersSection.js'
import { PersonasSection } from './PersonasSection.js'
import { PresetsSection } from './PresetsSection.js'
import { QuickRepliesSection } from './QuickRepliesSection.js'
import { RegexSection } from './RegexSection.js'
import { WorldsSection } from './WorldsSection.js'
import { closeLibrary, useLibraryDialog, type LibrarySection } from './libraryState.js'

const sections: readonly SideNavSection<LibrarySection>[] = [
  { value: 'characters', label: 'librarySectionCharacters', icon: <IconGrid16 /> },
  { value: 'worlds', label: 'librarySectionWorlds', icon: <IconBook16 /> },
  { value: 'presets', label: 'librarySectionPresets', icon: <IconSliders16 /> },
  { value: 'regex', label: 'librarySectionRegex', icon: <IconBraces16 /> },
  { value: 'personas', label: 'librarySectionPersonas', icon: <IconUser16 /> },
  { value: 'quickReplies', label: 'librarySectionQuickReplies', icon: <IconMessage16 /> },
  { value: 'backup', label: 'librarySectionBackup', icon: <IconArchive16 /> },
]

/** The body of one section; each section owns its selection and unsaved state. */
const SectionBody = ({ section }: { readonly section: LibrarySection }) => {
  switch (section) {
    case 'characters':
      return <CharactersSection />
    case 'worlds':
      return <WorldsSection />
    case 'presets':
      return <PresetsSection />
    case 'regex':
      return <RegexSection />
    case 'personas':
      return <PersonasSection />
    case 'quickReplies':
      return <QuickRepliesSection />
    case 'backup':
      return <BackupSection />
  }
}

const LibraryContent = () => {
  const t = useTranslate()
  const [section, setSection] = useState<LibrarySection>(() => useLibraryDialog.getState().section)

  useEffect(() => {
    const unsubscribe = useLibraryDialog.subscribe((state, previous) => {
      if (state.open && previous.open && state.section !== previous.section) {
        setSection(state.section)
      }
    })
    return unsubscribe
  }, [])

  return (
    <SideNavDialog
      title={t('libraryTitle')}
      sections={sections}
      section={section}
      onSectionChange={setSection}
      onClose={closeLibrary}
      testIdPrefix="library-tab"
    >
      <SectionBody section={section} />
    </SideNavDialog>
  )
}

/** The library dialog; it renders only while open. */
export const LibraryDialog = () => {
  const open = useLibraryDialog((state) => state.open)
  return open ? <LibraryContent /> : null
}
