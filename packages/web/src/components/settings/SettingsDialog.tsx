import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconDatabase16,
  IconInfo16,
  IconServer16,
  IconSliders16,
} from '../base/icons-extra.js'
import { SideNavDialog, type SideNavSection } from '../base/SideNavDialog.js'
import { PanelSlot, useMountedSlot } from '../panel/PanelSlot.js'
import { AboutSection } from './AboutSection.js'
import { DefaultsSection } from './DefaultsSection.js'
import { GeneralSection } from './GeneralSection.js'
import { ModelsSection } from './ModelsSection.js'
import { StorageSection } from './StorageSection.js'
import { closeSettings, useSettingsDialog, type SettingsSection } from './settingsDialogState.js'

const sections: readonly SideNavSection<SettingsSection>[] = [
  { value: 'general', label: 'settingsSectionGeneral', icon: <IconSliders16 /> },
  { value: 'models', label: 'settingsSectionModels', icon: <IconServer16 /> },
  { value: 'defaults', label: 'settingsSectionDefaults', icon: <IconSliders16 /> },
  { value: 'storage', label: 'settingsSectionStorage', icon: <IconDatabase16 /> },
  { value: 'panel', label: 'settingsSectionPanel', icon: <IconSliders16 /> },
  { value: 'about', label: 'settingsSectionAbout', icon: <IconInfo16 /> },
]

/** The body of one section; the sections keep no state of their own across switches. */
const SectionBody = ({ section }: { readonly section: SettingsSection }) => {
  switch (section) {
    case 'general':
      return <GeneralSection />
    case 'models':
      return <ModelsSection />
    case 'defaults':
      return <DefaultsSection />
    case 'storage':
      return <StorageSection />
    case 'panel':
      return <PanelSlot name="settings.section" testId="panel-settings-section" />
    case 'about':
      return <AboutSection />
  }
}

const SettingsContent = () => {
  const t = useTranslate()
  const panelMounted = useMountedSlot('settings.section')
  const visibleSections = useMemo(
    () => (panelMounted ? sections : sections.filter((entry) => entry.value !== 'panel')),
    [panelMounted]
  )
  // Opens on the section the caller asked for; switching inside stays local to the dialog.
  const [section, setSection] = useState<SettingsSection>(() => useSettingsDialog.getState().section)

  // A later `openSettings(section)` while the dialog is already open moves to that section.
  useEffect(() => {
    const unsubscribe = useSettingsDialog.subscribe((state, previous) => {
      if (state.open && previous.open && state.section !== previous.section) {
        setSection(state.section)
      }
    })
    return unsubscribe
  }, [])

  return (
    <SideNavDialog
      title={t('settingsTitle')}
      sections={visibleSections}
      section={section}
      onSectionChange={setSection}
      onClose={closeSettings}
      testIdPrefix="settings-tab"
      size="default"
    >
      <SectionBody section={section} />
    </SideNavDialog>
  )
}

/** The settings dialog; it renders only while open. */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  return open ? <SettingsContent /> : null
}
