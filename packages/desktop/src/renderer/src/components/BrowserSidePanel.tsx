import { t } from '../i18n'
import { ALL_TABS, useBrowserPanelTabs, useDockScope, useWatchAllBrowser } from '../browser-state'
import { setBrowserMaximized, toggleBrowserPanel, useWindow } from '../window-store'
import { hideThisPanel } from '../panel-window-page'
import { BrowserPanel, BrowserTabStrip } from './BrowserPanel'
import { RowHostMark } from './HostMark'
import { CloseIcon, GearIcon, MaximizeIcon, RestoreIcon } from './icons'
import { openHostSettings } from '../front-host'
import { PanelWindowButton } from './PanelWindowButton'
import { usePanelShortcut } from '../panel-shortcuts'
import { useHostKey } from '../core-store'

// The dock follows the selected chat. The independent window can browse every hosted tab.
export function BrowserSidePanel({ windowed = false }: { windowed?: boolean }) {
  const host = useHostKey()
  const shortcut = usePanelShortcut('toggle-browser')
  const maximized = useWindow((s) => s.browserMaximized)
  const docked = useDockScope()
  const scope = windowed ? ALL_TABS : docked
  useWatchAllBrowser()
  const tabs = useBrowserPanelTabs(scope)
  return (
    <aside className="side-panel browser-side-panel" aria-label={t('BrowserSidePanel.browser')} data-maximized={maximized || undefined}>
      <header className="terminal-panel-header panel-tab-header">
        <RowHostMark />
        <BrowserTabStrip scope={scope} {...tabs} />
        <PanelWindowButton kind="browser" windowed={windowed} />
        {!windowed && (
          <button
            type="button"
            className="tool-button"
            aria-label={maximized ? t('BrowserSidePanel.restore') : t('BrowserSidePanel.maximize')}
            data-tooltip={maximized ? t('BrowserSidePanel.restore') : t('BrowserSidePanel.maximize')}
            onClick={() => setBrowserMaximized(!maximized)}
          >
            {maximized ? <RestoreIcon /> : <MaximizeIcon />}
          </button>
        )}
        {!windowed && (
          <button type="button" className="tool-button" aria-label={t('BrowserSidePanel.settings')} data-tooltip={t('BrowserSidePanel.settings')} onClick={() => openHostSettings(host, 'browser')}>
            <GearIcon />
          </button>
        )}
        <button type="button" className="tool-button" aria-label={t('BrowserSidePanel.hideBrowser')} data-tooltip={[t('BrowserSidePanel.hideBrowserKeepsRunning'), shortcut].filter(Boolean).join(' ')} onClick={windowed ? () => hideThisPanel(host) : toggleBrowserPanel}>
          <CloseIcon />
        </button>
      </header>
      <BrowserPanel scope={scope} {...tabs} />
    </aside>
  )
}
