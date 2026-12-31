import { recordOrNull, recordsOf, textOrNull } from '../link/json'
import type { JsonValue } from '../link/json'

// The agents the user connected on the computer (docs/ADAPTERS.md): one kind for all of them, and
// which one a conversation runs is its backend. Named by the Android app's rule (labels.ts).

export const CONNECTOR = 'connector'

interface Connector {
  id: string
  label: string
  // A data URL.
  icon: string
}

// Those of the connected computer: a phone has one link at a time.
let connectors: Connector[] = []
let revision = 0

// From the computer's environment report; null forgets them. Whether anything changed.
export function setConnectors(environment: JsonValue | undefined): boolean {
  const record = recordOrNull(environment)
  const next: Connector[] = []
  for (const each of recordsOf(record === null ? null : record['connectors'])) {
    const id = textOrNull(each['id'])
    if (id !== null) next.push({ id: id, label: textOrNull(each['label']) ?? id, icon: textOrNull(each['icon']) ?? '' })
  }
  if (JSON.stringify(next) === JSON.stringify(connectors)) return false
  connectors = next
  revision += 1
  return true
}

// Counts the changes, so what draws them knows to draw again.
export function connectorsRevision(): number {
  return revision
}

// The one the conversation recorded, or none once that was removed. With no backend to go by, the
// only one there is.
function connectorFor(agent: string, backend: string | null): Connector | null {
  if (agent !== CONNECTOR) return null
  if (backend !== null && backend.length > 0) return connectors.find((each: Connector) => each.id === backend) ?? null
  return connectors.length === 1 ? connectors[0] : null
}

export function connectorName(agent: string, backend: string | null): string | null {
  const connector = connectorFor(agent, backend)
  return connector === null ? null : connector.label
}

// Its own icon as a data URL, '' for none: an SVG one keeps the kind's mark, as on Android.
export function connectorIcon(agent: string, backend: string | null): string {
  const connector = connectorFor(agent, backend)
  return connector === null || connector.icon.startsWith('data:image/svg+xml') ? '' : connector.icon
}
