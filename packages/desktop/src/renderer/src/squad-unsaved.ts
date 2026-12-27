import type { SquadBadge, SquadMember } from '@antumi/protocol'
import { create } from 'zustand'
import { askConfirm } from './confirm-dialog'
import { rememberConfigurationHost } from './front-host'
import { hostName } from './host-links'
import { useHostKey } from './host-scope'
import { hostKeys } from './hosts'
import { t } from './i18n'
import type { HostKey } from '../../shared/backend-location'
import { selectSquad } from './window-store'

// What was typed about a team and could not be saved, its computer being out of reach as the editor was
// left: by whichever way, so it is asked about once the editor is gone, and opens again with it.
// squadId: null for a new team. saved: the fields as last saved, as JSON.
export type UnsavedSquad = { host: HostKey; squadId: string | null; fields: { badge?: SquadBadge; name: string; description: string; instructions: string; members: SquadMember[]; leaderId: string }; saved: string }

const useUnsaved = create<{ squad: UnsavedSquad | null }>()(() => ({ squad: null }))

// What an editor opened again starts from, for as long as it is open.
export function useUnsavedSquad(): UnsavedSquad | null {
  const host = useHostKey()
  return useUnsaved(({ squad }) => squad?.host === host ? squad : null)
}

export const forgetUnsavedSquad = (): void => { useUnsaved.setState({ squad: null }) }

export async function askToDiscardSquad(squad: UnsavedSquad): Promise<void> {
  // Switched off, it takes its editor along: there is nowhere to go back to.
  if (!hostKeys().includes(squad.host)) return
  if (await askConfirm({
    message: t('Squads.discardUnsaved', { name: squad.fields.name || t('Squads.untitled'), host: hostName(squad.host) }),
    confirm: t('ProfileEditor.discard'), cancel: t('ConfirmDialog.back'), danger: true
  })) return
  if (!hostKeys().includes(squad.host)) return
  useUnsaved.setState({ squad })
  rememberConfigurationHost(squad.host)
  selectSquad(squad.squadId, squad.squadId === null)
}
