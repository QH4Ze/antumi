import { useEffect, useState } from 'react'
import { yearCells } from '../annual-review'
import { getLanguage, t } from '../i18n'
import styles from './annual-card.css?raw'

const LINE_MS = 3500

// A year of records can take core ten seconds: the first card's year, lit by a wave until its days are
// known. In the places the review takes, so that nothing moves as it comes.
export function AnnualReviewLoading({ year }: { year: number }) {
  const lines = [t('AnnualReview.loading', { year: String(year) }), t('AnnualReview.loadingDays'), t('AnnualReview.loadingFirst')]
  const last = lines.length - 1
  const [line, setLine] = useState(0)
  useEffect(() => {
    if (line === last) return
    const timer = setTimeout(() => setLine(line + 1), LINE_MS)
    return () => clearTimeout(timer)
  }, [line, last])
  // By the column, so that the wave is some fifty animations rather than one for each day.
  const columns = Map.groupBy(yearCells(year), ({ x }) => x)
  return (
    <div className="annual-review annual-loading">
      <div className="annual-preview">
        <div className="annual annual-card" data-kind="overview" lang={getLanguage()}>
          <style>{styles}</style>
          <p className="annual-over">{t('AnnualReview.mine')}</p>
          <div className="annual-year" aria-hidden="true">
            {[...columns].map(([x, cells]) => <div key={x} style={{ animationDelay: `${x * 35}ms` }}>{cells.map(({ y }) => <i key={y} style={{ left: x * 10, top: y * 10 }} />)}</div>)}
          </div>
          <p key={line} className="annual-loading-line" role="status">{lines[line]}</p>
        </div>
      </div>
      <div className="annual-loading-options" aria-hidden="true"><i /><div>{Array.from({ length: 5 }, (_, index) => <i key={index} />)}</div><i /><i /></div>
    </div>
  )
}
