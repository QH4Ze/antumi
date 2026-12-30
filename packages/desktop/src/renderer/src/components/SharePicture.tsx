import { useEffect, useState, type RefObject } from 'react'
import { canCopyImages } from '../attachment-images'
import { elementPng, type ElementImage } from '../element-image'
import { t } from '../i18n'
import { CheckIcon, CopyIcon, DownloadIcon } from './icons'

// Copies or saves the card on show as a picture.
export function SharePictureActions({ card, image, fileName }: { card: RefObject<HTMLElement | null>; image: ElementImage; fileName: string }) {
  const [done, setDone] = useState<'copied' | 'failed' | null>(null)
  useEffect(() => {
    if (done !== 'copied') return
    const timer = setTimeout(() => setDone(null), 2000)
    return () => clearTimeout(timer)
  }, [done])
  const picture = () => card.current ? elementPng(card.current, image) : Promise.reject(new Error('the card is gone'))
  // The write starts within the click, which the clipboard asks for, and waits for the picture.
  const copy = () => navigator.clipboard.write([new ClipboardItem({ 'image/png': picture() })]).then(() => setDone('copied'), () => setDone('failed'))
  const save = async () => {
    try {
      const url = URL.createObjectURL(await picture())
      const link = document.createElement('a')
      link.href = url
      link.download = fileName
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDone(null)
    } catch {
      setDone('failed')
    }
  }
  return (
    <div className="usage-share-actions">
      {done === 'failed' && <p role="alert">{t('UsageShare.failed')}</p>}
      {canCopyImages() && <button type="button" className="button primary" onClick={() => void copy()}>{done === 'copied' ? <CheckIcon /> : <CopyIcon />}{done === 'copied' ? t('BranchStatus.copied') : t('ChatImages.copyImage')}</button>}
      <button type="button" className="button" onClick={() => void save()}><DownloadIcon />{t('UsageShare.save')}</button>
    </div>
  )
}
