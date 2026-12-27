import { useEffect } from 'react'
import { milestonesRpc } from '../due-letter'
import { useFeatureTour } from '../feature-tour-controller'
import { useHosts } from '../host-scope'
import { t } from '../i18n'
import { askMenuTip, finishMenuTip, useMenuTip } from '../menu-tip'
import { usePreferences } from '../preferences'
import { useReleaseNotes } from '../release-notes-state'
import { useWindow } from '../window-store'
import './menu-tip.css'

// Tells whoever has used the app a few days and never collapsed the menu, once, that it can be.
export function MenuTip({ onCollapse }: { onCollapse: () => void }) {
  const done = usePreferences((s) => s.menuTipDone)
  const collapsed = usePreferences((s) => s.sidebarMenuCollapsed)
  // Not over the first-launch guide, nor before it is known whether there will be one.
  const setup = usePreferences((s) => s.setup.status)
  const busy = useWindow((s) => s.marketOpen)
  const touring = useFeatureTour((s) => s.step !== null)
  const reading = useReleaseNotes((s) => s.open)

  // Found on their own, however they got there.
  useEffect(() => { if (collapsed) finishMenuTip() }, [collapsed])

  const may = !done && !collapsed && setup !== 'new' && setup !== 'active'
  const due = useMenuTip((s) => s.due)
  const hosts = useHosts(milestonesRpc)
  useEffect(() => {
    if (may && !due) void askMenuTip(hosts.flatMap(({ value }) => value ? [value] : []))
  }, [may, due, hosts])

  if (!may || !due || busy || touring || reading) return null

  return (
    <div className="menu-tip" role="dialog" aria-labelledby="menu-tip-title" data-pet-avoid>
      <strong id="menu-tip-title">{t('WindowBrand.menuTipTitle')}</strong>
      <p>{t('WindowBrand.menuTipBody')}</p>
      <div className="menu-tip-actions">
        <button type="button" className="button ghost" onClick={finishMenuTip}>{t('WindowBrand.menuTipDismiss')}</button>
        <button type="button" className="button primary" onClick={onCollapse}>{t('WindowBrand.menuTipCollapse')}</button>
      </div>
    </div>
  )
}
