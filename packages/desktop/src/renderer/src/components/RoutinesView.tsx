import { useId } from 'react'
import { localized, t } from '../i18n'
import { useSeveralHosts } from '../host-links'
import { useHosts } from '../host-scope'
import { type RoutinesTab, setRoutinesOpen, useWindow } from '../window-store'
import { PageTabs } from './AgentsPageHeader'
import { RoutinesSection } from './RoutinesSection'
import { Segmented } from './SettingsControls'
import { SchedulesPanel } from './SchedulesPanel'
import './agent-profiles.css'

const TABS: ReadonlyArray<{ value: RoutinesTab; label: string }> = localized(() => ([{ value: 'routines', label: t('RoutinesView.recurring') }, { value: 'schedules', label: t('OverviewView.schedules') }]))

// What runs later without anyone there: the routines that run again and again, and beside them the
// reservations (预约) that run once, each on a tab of its own. The tabs sit beside the title as the
// agents' do, so the sidebar's pages switch alike.
export function RoutinesView() {
  // A computer out of reach still has its reservations to read.
  const several = useSeveralHosts()
  const schedulesSupported = useHosts((s) => s.rpc ? s.rpc.features.includes('schedules') : several && s.schedules.length > 0).some(({ value }) => value)
  const chosen = useWindow((s) => s.routinesTab)
  const tab = schedulesSupported ? chosen : 'routines'
  const tabsId = useId()
  const page = { title: t('RoutinesEntry.scheduled'), tabs: schedulesSupported && <>
    <span id={tabsId} className="visually-hidden">{t('RoutinesEntry.scheduled')}</span>
    <Segmented labelId={tabsId} value={tab} options={TABS} onChange={(next) => setRoutinesOpen(true, next)} />
  </> }
  return (
    <section className="agents-hub">
      <PageTabs.Provider value={page}>
        <section className="worktrees-page routines-page" aria-label={TABS.find((each) => each.value === tab)?.label}>
          {tab === 'schedules' ? <SchedulesPanel /> : <RoutinesSection />}
        </section>
      </PageTabs.Provider>
    </section>
  )
}
