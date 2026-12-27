import { t } from '../i18n'
import { finishMenuTip } from '../menu-tip'
import { setPreference, usePreferences } from '../preferences'
import { useShortcutLabel } from '../keyboard-shortcuts'
import { useWindow } from '../window-store'
import { MenuLayoutIcon } from './icons'
import { MenuTip } from './MenuTip'

// Over the market it is the market's own menu, which leaves the preference alone.
export function toggleSidebar(): void {
  if (useWindow.getState().marketOpen) return useWindow.setState((s) => ({ marketMenuWide: !s.marketMenuWide }))
  setPreference('sidebarMenuCollapsed', !usePreferences.getState().sidebarMenuCollapsed)
  finishMenuTip()
}

// The app's name and the sidebar's switch, in the title bar beside the traffic lights. It stays
// put whether the sidebar shows or not, so the switch is always where it was.
export function WindowBrand() {
  const collapsed = usePreferences((s) => s.sidebarMenuCollapsed)
  const hidden = useWindow((s) => s.marketOpen ? !s.marketMenuWide : collapsed)

  const shortcut = useShortcutLabel('toggle-sidebar')

  const label = hidden ? t('WindowBrand.expandSidebar') : t('WindowBrand.collapseSidebar')
  return (
    <div className="window-brand">
      <span className="window-brand-name">Antumi</span>
      <button
        type="button"
        className="icon-button window-brand-toggle"
        aria-label={label}
        aria-pressed={!hidden}
        aria-controls="sidebar"
        data-tooltip={[label, shortcut].filter(Boolean).join(' · ')}
        data-tooltip-align="start"
        onClick={toggleSidebar}
      >
        <MenuLayoutIcon collapsed={hidden} />
      </button>
      <MenuTip onCollapse={toggleSidebar} />
    </div>
  )
}
