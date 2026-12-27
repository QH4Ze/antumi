import { type ReactNode, type Ref } from 'react'
import { MASCOTS, mascotSvg, PALETTE, type AnnualReview, type AnnualWords } from '@antumi/protocol'
import { annualTitle, busiestOf, dayLevels, longestStreak, modelChanges, weekendShare, workShares, yearCells, yearDays, type AnnualCardKind, type AnnualTitle } from '../annual-review'
import appIcon from '../assets/antumi-icon-96.png?inline'
import { getLanguage, t } from '../i18n'
import { agentLabel } from '../labels'
import { headlineDollars } from '../model-cost-format'
import { compact, percent } from '../stat-format'
import styles from './annual-card.css?raw'

export const ANNUAL_CARD = { width: 540, height: 720 } as const
export const ANNUAL_VARIABLES = ['--font'] as const

export type AnnualShown = { money: boolean; projectName: ((project: string) => string) | null; hiddenWords: ReadonlySet<string> }

const PROJECTS = 5
const WORDS = 24
const KINDS = 4
export const HOUR_MS = 3_600_000

export const dateText = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00`).toLocaleDateString(getLanguage(), options)
export const dayText = (day: string) => dateText(day, { month: 'long', day: 'numeric' })
export const monthText = (month: string) => dateText(`${month}-01`, { month: 'short' })
export const number = (value: number) => value.toLocaleString(getLanguage())
// A small share is still some: never 0%.
const share = (part: number, whole: number) => part / whole < 0.01 ? '<1%' : percent(part, whole)

const TITLE_FACES: Record<AnnualTitle, { mascot: string; colour: string }> = {
  nonstop: { mascot: 'robot', colour: 'sky' }, conductor: { mascot: 'flame', colour: 'coral' }, polyglot: { mascot: 'octopus', colour: 'lilac' },
  weekender: { mascot: 'pudding', colour: 'rose' }, explorer: { mascot: 'star', colour: 'mint' }, loyal: { mascot: 'bear', colour: 'coral' },
  sprinter: { mascot: 'capsule', colour: 'aqua' }, steady: { mascot: 'cloud', colour: 'sky' }, newcomer: { mascot: 'sprout', colour: 'mint' }
}
export const titleText = (title: AnnualTitle) => t(`AnnualReview.title.${title}`)
export const titleReason = (title: AnnualTitle) => t(`AnnualReview.reason.${title}`)

export function Face({ title }: { title: AnnualTitle }) {
  const { mascot, colour } = TITLE_FACES[title]
  const drawn = MASCOTS.find(({ id }) => id === mascot), tint = PALETTE.find(({ id }) => id === colour)
  return drawn && tint ? <div className="annual-bot" dangerouslySetInnerHTML={{ __html: mascotSvg(drawn, tint) }} /> : null
}

function Figures({ figures }: { figures: ReadonlyArray<{ label: string; value: string }> }) {
  return <dl className="annual-figures">{figures.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

export function YearInDays({ review }: { review: AnnualReview }) {
  const levels = dayLevels(review.days), days = yearDays(review.year)
  return <div className="annual-year">{yearCells(review.year).map(({ x, y }, index) => <i key={index} data-level={levels.get(days[index] ?? '')} style={{ left: x * 10, top: y * 10 }} />)}</div>
}

function Overview({ review, money }: { review: AnnualReview; money: boolean }) {
  return <>
    <p className="annual-over">{t('AnnualReview.mine')}</p>
    <YearInDays review={review} />
    <p className="annual-hero"><b>{compact(review.tokens)}</b><span>{t('UsageShare.tokens')}</span></p>
    <Figures figures={[
      { label: t('AnnualReview.active'), value: t('DashboardPanel.days', { range: review.days.length }) },
      { label: t('UsageShare.longestStreak'), value: t('DashboardPanel.days', { range: longestStreak(review.days)?.days ?? 0 }) },
      { label: t('AnnualReview.sessions'), value: number(review.sessions) },
      ...(money && review.costUsd !== null ? [{ label: t('UsageShare.estimatedCost'), value: `${headlineDollars(review.costUsd)}${review.partCost ? '+' : ''}` }] : [])
    ]} />
    <p className="annual-sub">{t('AnnualReview.cellIsDay')}</p>
  </>
}

function Days({ review }: { review: AnnualReview }) {
  const levels = dayLevels(review.days), days = yearDays(review.year)
  const streak = longestStreak(review.days), busiest = busiestOf(review.days)
  const months = [...new Set(days.map((day) => day.slice(0, 7)))]
  return <>
    <h3>{streak && streak.days >= 7 ? t('AnnualReview.streakTitle', { day: dayText(streak.from), days: streak.days }) : t('AnnualReview.activeTitle', { days: review.days.length })}</h3>
    {streak && streak.days >= 7 && <p className="annual-sub">{t('AnnualReview.streakUntil', { day: dayText(streak.to) })}</p>}
    <div className="annual-days">
      {months.map((month) => [
        <small key={month}>{monthText(month)}</small>,
        ...Array.from({ length: 31 }, (_, index) => {
          const day = `${month}-${String(index + 1).padStart(2, '0')}`
          return days.includes(day) ? <i key={day} data-level={levels.get(day)} data-most={day === busiest?.day || undefined} /> : <span key={day} />
        })
      ])}
    </div>
    {busiest && <Figures figures={[
      { label: t('AnnualReview.busiest'), value: dateText(busiest.day, { month: 'short', day: 'numeric' }) },
      { label: t('AnnualReview.thatDay'), value: compact(busiest.tokens) },
      { label: t('AnnualReview.weekend'), value: percent(weekendShare(review), 1) }
    ]} />}
  </>
}

function Models({ review }: { review: AnnualReview }) {
  const changes = modelChanges(review.months).length
  const last = review.months.findLast(({ model }) => model !== null)?.model ?? ''
  return <>
    <h3>{changes > 0 ? t('AnnualReview.modelsTitle', { count: changes, model: last }) : t('AnnualReview.oneModelTitle', { model: last })}</h3>
    <p className="annual-sub">{t('AnnualReview.modelsNote')}</p>
    <div className="annual-models">
      {review.months.map(({ month, tokens, model, modelTokens }) => [
        <small key={month}>{monthText(month)}</small>,
        <div key={`${month}-bar`}><i style={{ width: `${(modelTokens / tokens) * 100}%` }} /><span>{model ?? t('UsageAnalytics.unknownModel')}</span></div>,
        <b key={`${month}-share`}>{model === null ? '' : share(modelTokens, tokens)}</b>
      ])}
    </div>
  </>
}

function Bars({ rows }: { rows: ReadonlyArray<{ key: string; label: string; part: number; of: number }> }) {
  const most = Math.max(...rows.map((row) => row.part))
  return <ul className="annual-bars">{rows.map(({ key, label, part, of }) => <li key={key}><span>{label}</span><span>{share(part, of)}</span><i><i style={{ width: `${(part / most) * 100}%` }} /></i></li>)}</ul>
}

function Agents({ review, projectName }: { review: AnnualReview; projectName: AnnualShown['projectName'] }) {
  // Less than half a hundredth is a sliver of the bar, not a part one can see.
  const agents = review.agents.filter(({ tokens }, index) => index === 0 || tokens >= review.tokens / 200)
  const top = review.agents[0], projects = review.projects.slice(0, PROJECTS)
  return <>
    {top && <h3>{t('AnnualReview.agentsTitle', { share: share(top.tokens, review.tokens), agent: agentLabel(top.agent) })}</h3>}
    <div className="annual-agents">{agents.map(({ agent, tokens }) => <i key={agent} style={{ flexGrow: tokens / review.tokens }} />)}</div>
    <p className="annual-key">{agents.slice(0, 4).map(({ agent, tokens }) => <span key={agent}>{agentLabel(agent)}<b>{share(tokens, review.tokens)}</b></span>)}</p>
    {projects.length > 0 && <h4>{t('AnnualReview.projectsTitle', { count: projects.length })}</h4>}
    {projects.length > 0 && <Bars rows={projects.map(({ project, tokens }, index) => ({ key: project, label: projectName?.(project) ?? t('UsageShare.projectNumber', { number: index + 1 }), part: tokens, of: review.tokens }))} />}
  </>
}

// The three largest there are, so that nobody is shown a nought.
export function doneInAntumi({ antumi }: AnnualReview): Array<{ label: string; value: string }> {
  const hours = Math.round(antumi.workedMs / HOUR_MS)
  return [
    ...(hours > 0 ? [{ label: t('AnnualReview.worked'), value: t('AnnualReview.hours', { count: hours }) }] : []),
    ...(antumi.tasksDone > 0 ? [{ label: t('AnnualReview.tasksDone'), value: number(antumi.tasksDone) }] : []),
    ...(antumi.delegations > 0 ? [{ label: t('AnnualReview.delegations'), value: number(antumi.delegations) }] : []),
    ...(antumi.teamRuns >= 3 ? [{ label: t('AnnualReview.teamRuns'), value: number(antumi.teamRuns) }] : []),
    { label: t('AnnualReview.turns'), value: number(antumi.turns) }
  ].slice(0, 3)
}

function InAntumi({ review }: { review: AnnualReview }) {
  const part = share(review.insideTokens, review.tokens)
  return <>
    <h3>{t('AnnualReview.antumiTitle')}</h3>
    <p className="annual-sub">{review.antumi.since?.startsWith(`${review.year}-`) ? t('AnnualReview.antumiSince', { day: dayText(review.antumi.since), share: part }) : t('AnnualReview.antumiShare', { share: part })}</p>
    <dl className="annual-done">{doneInAntumi(review).map(({ label, value }) => <div key={label}><dd>{value}</dd><dt>{label}</dt></div>)}</dl>
  </>
}

function Words({ words, hidden }: { words: AnnualWords; hidden: ReadonlySet<string> }) {
  const shown = words.top.filter(({ word }) => !hidden.has(word)).slice(0, WORDS)
  const most = shown[0]?.count ?? 1
  const kinds = workShares(words.kinds, KINDS)
  return <>
    <h3>{t('AnnualReview.wordsTitle')}</h3>
    <p className="annual-words">{shown.map(({ word, count }) => <span key={word} style={{ fontSize: Math.round(17 + 37 * (count / most)), opacity: 0.66 + 0.34 * (count / most) }}>{word}</span>)}</p>
    {kinds.length > 0 && <h4 style={{ marginTop: 16 }}>{t('AnnualReview.kindsTitle')}</h4>}
    {kinds.length > 0 && <div style={{ display: 'contents' }}><Bars rows={kinds.map(({ kind, share: part }) => ({ key: kind, label: t(`AnnualReview.work.${kind}`), part, of: 1 }))} /></div>}
  </>
}

function reasons(review: AnnualReview): Array<{ label: string; value: string }> {
  const top = review.months.reduce<AnnualReview['months'][number] | null>((most, month) => most && most.tokens >= month.tokens ? most : month, null)
  return [
    { label: t('UsageShare.longestStreak'), value: t('DashboardPanel.days', { range: longestStreak(review.days)?.days ?? 0 }) },
    ...(top ? [{ label: t('AnnualReview.busiestMonth'), value: `${monthText(top.month)} · ${compact(top.tokens)}` }] : []),
    { label: t('AnnualReview.cacheRead'), value: percent(review.cacheRead, review.tokens) }
  ]
}

function Title({ review }: { review: AnnualReview }) {
  const title = annualTitle(review)
  return <>
    <p className="annual-over">{t('AnnualReview.myTitle')}</p>
    <div className="annual-title"><Face title={title} /><h3>{titleText(title)}</h3><p className="annual-sub">{titleReason(title)}</p></div>
    <dl className="annual-why">{reasons(review).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </>
}

export function Foot({ review }: { review: AnnualReview }) {
  return (
    <footer className="annual-foot">
      <img src={appIcon} alt="" />
      <div><b>{t('AnnualReview.footer', { year: String(review.year) })}</b>{review.first && review.last && t('AnnualReview.covers', { from: dayText(review.first), to: dayText(review.last) })}</div>
    </footer>
  )
}

export function AnnualCard({ review, words, kind, shown, ref }: { review: AnnualReview; words: AnnualWords | null; kind: AnnualCardKind; shown: AnnualShown; ref?: Ref<HTMLDivElement> }) {
  const bodies: Record<AnnualCardKind, () => ReactNode> = {
    overview: () => <Overview review={review} money={shown.money} />, days: () => <Days review={review} />, models: () => <Models review={review} />,
    agents: () => <Agents review={review} projectName={shown.projectName} />, antumi: () => <InAntumi review={review} />,
    words: () => words && <Words words={words} hidden={shown.hiddenWords} />, title: () => <Title review={review} />
  }
  return <div ref={ref} className="annual annual-card" data-kind={kind} lang={getLanguage()}><style>{styles}</style>{bodies[kind]()}<Foot review={review} /></div>
}
