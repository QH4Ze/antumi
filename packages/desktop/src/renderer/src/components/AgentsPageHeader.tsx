import { createContext, type ReactNode, useContext } from 'react'
import { openOverview } from '../window-store'
import { t } from '../i18n'
import { HostedTitle, NamedTitle } from './HostPicker'
import { ArrowLeftIcon, CloseIcon } from './icons'

// The page a list belongs to and the tabs that switch its lists. A list's header shows them where
// its own title would be, so the page is named once; an editor, with a way back, keeps its own.
export const PageTabs = createContext<{ title: string; tabs: ReactNode } | null>(null)

export function AgentsPageHeader({ mark, title, description, back, actions, closeDisabled, hosted = null }: {
  // Whose page it is, drawn before the title: a saved agent's face.
  mark?: ReactNode
  title: ReactNode
  description?: ReactNode
  // labelled: the back button says where it goes, for a step back that is not plainly "back".
  back?: { label: string; disabled?: boolean; labelled?: boolean; onClick(): void }
  actions?: ReactNode
  closeDisabled?: boolean
  // Of one host's page: whether another can be chosen, or the title only says whose it is, as an
  // editor's does.
  hosted?: 'choose' | 'named' | null
}) {
  const page = useContext(PageTabs)
  const tabbed = page && !back && !mark ? page : null
  const name = tabbed ? tabbed.title : title
  const heading = hosted === 'choose' ? <HostedTitle>{name}</HostedTitle> : hosted === 'named' ? <NamedTitle>{name}</NamedTitle> : <h2>{name}</h2>
  return <header className="worktrees-header agents-page-header">
    {back && (back.labelled
      ? <button type="button" className="button ghost agents-page-back" disabled={back.disabled} onClick={back.onClick}><ArrowLeftIcon />{back.label}</button>
      : <button type="button" className="tool-button" aria-label={back.label} data-tooltip={back.label} disabled={back.disabled} onClick={back.onClick}><ArrowLeftIcon /></button>)}
    {mark && <span className="agents-page-mark">{mark}</span>}
    <div className="worktrees-heading">{tabbed ? <div className="page-title-row">{heading}{tabbed.tabs}</div> : heading}{description && <p className="muted">{description}</p>}</div>
    {actions}
    <button type="button" className="tool-button" aria-label={t('BackdropPicker.close')} data-tooltip={t('BackdropPicker.close')} disabled={closeDisabled} onClick={openOverview}><CloseIcon /></button>
  </header>
}
