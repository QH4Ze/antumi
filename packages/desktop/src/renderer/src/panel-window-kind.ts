import { panelKindFromHash, type PanelKind } from '../../shared/panel-window'

export function thisPanelKind(): PanelKind | null {
  return panelKindFromHash(location.hash)
}
