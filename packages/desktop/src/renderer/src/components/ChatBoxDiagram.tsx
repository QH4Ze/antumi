import { useMemo, type ReactNode } from 'react'
import { renderBoxDiagramSvg } from '../markdown-box-diagram'
import { DiagramBlock } from './ChatDiagram'

export function ChatBoxDiagram({
  language,
  source,
  code
}: {
  language: string | null
  source: string
  code: ReactNode
}) {
  const rendered = useMemo(() => renderBoxDiagramSvg(source), [source])
  return <DiagramBlock box language={language ?? ''} source={source} code={code} result={rendered} />
}
