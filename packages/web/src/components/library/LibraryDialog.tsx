import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconArchive16,
  IconBook16,
  IconBraces16,
  IconDatabase16,
  IconGrid16,
  IconMessage16,
  IconSliders16,
  IconUser16,
  IconUsers16,
} from '../base/icons-extra.js'
import { SideNavDialog, type SideNavSection } from '../base/SideNavDialog.js'
import { Spinner } from '../base/Spinner.js'
import { closeLibrary, useLibraryDialog, type LibrarySection } from './libraryState.js'

/**
 * Sections load when the reader opens them: the library is a heavy dialog and
 * its ten editors have no reason to sit in the first paint of the chat shell.
 */
const CharactersSection = lazy(async () => ({
  default: (await import('./CharactersSection.js')).CharactersSection,
}))
const GroupsSection = lazy(async () => ({
  default: (await import('./GroupsSection.js')).GroupsSection,
}))
const WorldsSection = lazy(async () => ({
  default: (await import('./WorldsSection.js')).WorldsSection,
}))
const PresetsSection = lazy(async () => ({
  default: (await import('./PresetsSection.js')).PresetsSection,
}))
const RegexSection = lazy(async () => ({
  default: (await import('./RegexSection.js')).RegexSection,
}))
const PersonasSection = lazy(async () => ({
  default: (await import('./PersonasSection.js')).PersonasSection,
}))
const QuickRepliesSection = lazy(async () => ({
  default: (await import('./QuickRepliesSection.js')).QuickRepliesSection,
}))
const DataBankSection = lazy(async () => ({
  default: (await import('./DataBankSection.js')).DataBankSection,
}))
const BackupSection = lazy(async () => ({
  default: (await import('./BackupSection.js')).BackupSection,
}))

const sections: readonly SideNavSection<LibrarySection>[] = [
  { value: 'characters', label: 'librarySectionCharacters', icon: <IconGrid16 /> },
  { value: 'groups', label: 'librarySectionGroups', icon: <IconUsers16 /> },
  { value: 'worlds', label: 'librarySectionWorlds', icon: <IconBook16 /> },
  { value: 'presets', label: 'librarySectionPresets', icon: <IconSliders16 /> },
  { value: 'regex', label: 'librarySectionRegex', icon: <IconBraces16 /> },
  { value: 'personas', label: 'librarySectionPersonas', icon: <IconUser16 /> },
  { value: 'quickReplies', label: 'librarySectionQuickReplies', icon: <IconMessage16 /> },
  { value: 'dataBank', label: 'librarySectionDataBank', icon: <IconDatabase16 /> },
  { value: 'backup', label: 'librarySectionBackup', icon: <IconArchive16 /> },
]

/** The body of one section; each section owns its selection and unsaved state. */
const SectionBody = ({ section }: { readonly section: LibrarySection }) => {
  switch (section) {
    case 'characters':
      return <CharactersSection />
    case 'groups':
      return <GroupsSection />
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
    case 'dataBank':
      return <DataBankSection />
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
      size="large"
    >
      <Suspense fallback={<Spinner size={20} label={t('loading')} />}>
        <SectionBody section={section} />
      </Suspense>
    </SideNavDialog>
  )
}

/** The library dialog; it renders only while open. */
export const LibraryDialog = () => {
  const open = useLibraryDialog((state) => state.open)
  return open ? <LibraryContent /> : null
}
