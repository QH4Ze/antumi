import { messageSearchText } from './i18n'

// What settings search reads of a page or a tab. own: the keywords that name this computer's rows, on
// one that has the chosen computer's too.
export type SearchablePanel = { id: string; title: string; description?: string; keywords?: readonly string[]; own?: readonly string[] }

// tabs show as a switch above the page; rows are parts of one page, each with an id of its own
// (a task source's row): search and links reach them, and the page opens that row.
export type SectionParts<P extends SearchablePanel> = { tabs?: readonly P[]; action?: P; rows?: readonly P[] }

export function matchesTerms(terms: readonly string[], needle: string): boolean {
  return terms.some((term) => messageSearchText(term).toLowerCase().includes(needle))
}

export function matches(panel: SearchablePanel, needle: string): boolean {
  return matchesTerms([panel.title, panel.description ?? '', ...(panel.keywords ?? []), ...(panel.own ?? [])], needle)
}

// Whether a search finds nothing in a section but rows of this computer's.
export function matchesOwnOnly<P extends SearchablePanel>(section: P & SectionParts<P>, needle: string): boolean {
  const panels = [section, ...sectionPanels(section)]
  return matchesTerms(panels.flatMap((panel) => panel.own ?? []), needle)
    && !matchesTerms(panels.flatMap((panel) => [panel.title, ...(panel.keywords ?? [])]), needle)
}

export function sectionPanels<P extends SearchablePanel>(section: P & SectionParts<P>): readonly P[] {
  const tabs: readonly P[] = section.tabs ?? [section]
  return [...tabs, ...(section.action ? [section.action] : []), ...(section.rows ?? [])]
}

export function matchesTitle(title: string, needle: string): boolean {
  const currentTitle = title.toLowerCase()
  if (currentTitle === needle) return true
  const translated = messageSearchText(title).toLowerCase()
  return translated === `${currentTitle} ${needle}` || translated === `${needle} ${currentTitle}`
}

export function searchPanel<P extends SearchablePanel>(section: P & SectionParts<P>, needle: string): P | undefined {
  if (!needle) return undefined
  const panels = sectionPanels(section)
  return panels.find((panel) => matchesTitle(panel.title, needle)) ?? panels.find((panel) => matches(panel, needle))
}

// Sections a search lists, and those it may open by itself. One found only by its contents (the actions on
// the shortcuts page name most of the app) opens when nothing else was found.
export function foundSections<S>(sections: readonly S[], named: (section: S) => boolean, byContents: (section: S) => boolean): { visible: S[]; openable: S[] } {
  const visible = sections.filter((section) => named(section) || byContents(section))
  const own = visible.filter(named)
  return { visible, openable: own.length > 0 ? own : visible }
}
