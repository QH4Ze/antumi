import { useEffect, useId, useRef, useState } from 'react'
import { PROJECT_GITHUB_REPOSITORY, PROJECT_GITHUB_URL } from '@antumi/protocol'
import appIcon from '../assets/antumi-icon-96.png'
import wechatContact from '../assets/wechat-contact.jpg'
import { useOccludesBrowser } from '../browser-occlusion'
import { contactAuthor } from '../contact-author'
import { getLocale, t } from '../i18n'
import { PROJECT_EMAIL, projectWebsiteUrl } from '../project-contact'
import { DiscordLink } from './CommunityDialog'
import { CopyButton } from './CopyButton'
import { useSupportIssueUrl } from './ContactAuthor'
import { CheckIcon, ChevronRightIcon, CloseIcon, CopyIcon, ExternalIcon, GroupChatIcon, HeartIcon, IssueIcon, MaximizeIcon } from './icons'
import { ProjectStarSettings } from './ProjectStarSettings'
import { SponsorDialog } from './SponsorDialog'
import './support-settings.css'

function PlaneIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 3 3 10l8 3 3 8 7-18ZM11 13 21 3" />
  </svg>
}

export function SupportHeader() {
  return <>
    <div className="support-header-links">
      <a className="support-repo" href={PROJECT_GITHUB_URL} target="_blank" rel="noreferrer">{PROJECT_GITHUB_REPOSITORY}<ExternalIcon /></a>
      <a className="support-repo" href={projectWebsiteUrl()} target="_blank" rel="noreferrer">{t('SupportSettings.website')}<ExternalIcon /></a>
      {/* Copied, not a mailto: link: many computers have no mail app set up. */}
      <CopyButton text={PROJECT_EMAIL} label={t('SupportSettings.copyEmail', { email: PROJECT_EMAIL })}>{PROJECT_EMAIL}</CopyButton>
    </div>
    <div className="support-art" aria-hidden="true">
      <svg viewBox="0 0 340 150" fill="none" stroke="currentColor" strokeLinecap="round">
        <path d="M10 113C-6 55 32 15 77 28S132 66 155 58Q178 51 190 43" strokeDasharray="4 6" opacity=".48" strokeWidth="1.5" />
        <path d="M253 29l4-10m5 16 10-4M51 78l-7-4m13-3-2-7" strokeWidth="2.5" opacity=".6" />
      </svg>
      <PlaneIcon />
    </div>
  </>
}

function ShareDialog({ onClose }: { onClose: () => void }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [result, setResult] = useState<'idle' | 'copying' | 'success' | 'error'>('idle')
  const text = t('SupportSettings.shareText', { url: PROJECT_GITHUB_URL })
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const share = async () => {
    setResult('copying')
    try {
      await navigator.clipboard.writeText(text)
      setResult('success')
    } catch {
      setResult('error')
    }
  }
  return <dialog className="modal support-share" ref={dialog} aria-labelledby={title}
    onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="modal-body">
      <header className="modal-header">
        <h2 id={title}>{t('SupportSettings.share')}</h2>
        <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button>
      </header>
      <p>{text}</p>
      <button type="button" className="button primary" disabled={result === 'copying'} onClick={() => void share()}>
        {result === 'success' ? <CheckIcon /> : <CopyIcon />}
        {t(result === 'success' ? 'BranchStatus.copied' : 'SupportSettings.copyShare')}
      </button>
      <span role="status" data-error={result === 'error' || undefined}>
        {result === 'success' ? t('SupportSettings.shareThanks') : result === 'error' ? t('SupportSettings.shareFailed') : null}
      </span>
    </div>
  </dialog>
}

export function SupportSettings() {
  const issueUrl = useSupportIssueUrl()
  const [dialog, setDialog] = useState<'share' | 'sponsor' | null>(null)
  return <div className="support-page">
    <h3>{t('SupportSettings.getHelp')}</h3>
    <div className="support-panels">
      <section>
        <h4><span className="support-badge"><IssueIcon /></span>{t('SupportSettings.openFeedback')}</h4>
        <p>{t('SupportSettings.feedbackDescription')}</p>
        <div className="support-links">
          <a className="button primary" href={issueUrl} target="_blank" rel="noreferrer">{t('SupportSettings.newIssue')}<ExternalIcon /></a>
          <a className="link-button" href={PROJECT_GITHUB_URL + '/issues'} target="_blank" rel="noreferrer">{t('SupportSettings.browseIssues')}<ChevronRightIcon /></a>
        </div>
      </section>
      {getLocale() !== 'zh-CN' ? <section>
        <h4><span className="support-badge"><GroupChatIcon /></span>{t('SupportSettings.discord')}</h4>
        <p>{t('SupportSettings.discordDescription')}</p>
        <div className="support-links">
          <DiscordLink />
          <button type="button" className="link-button" onClick={() => contactAuthor()}>{t('SupportSettings.wechat')}<ChevronRightIcon /></button>
        </div>
      </section> : <section className="support-contact">
        <h4><span className="support-badge"><GroupChatIcon /></span>{t('SupportSettings.wechat')}</h4>
        <p>{t('SupportSettings.communityDescription')}</p>
        <button type="button" className="link-button" onClick={() => contactAuthor()}><MaximizeIcon />{t('SupportSettings.enlarge')}</button>
        <button type="button" className="support-qr" onClick={() => contactAuthor()}>
          <img src={wechatContact} alt={t('SupportSettings.wechatQr')} width={108} height={108} />
        </button>
      </section>}
    </div>
    <h3>{t('SupportSettings.support')}</h3>
    <div className="support-options">
      <ProjectStarSettings />
      <button type="button" className="support-option support-send" onClick={() => setDialog('share')}>
        <span className="support-badge"><PlaneIcon /></span>
        <span>{t('SupportSettings.shareFriends')}<small>{t('SupportSettings.shareDescription')}</small></span>
        <ChevronRightIcon />
      </button>
      <button type="button" className="support-option support-give" onClick={() => setDialog('sponsor')}>
        <span className="support-badge"><HeartIcon /></span>
        <span>{t('SupportSettings.sponsor')}<small>{t('SupportSettings.sponsorDescription')}</small></span>
        <ChevronRightIcon />
      </button>
    </div>
    <footer><img src={appIcon} alt="" width={26} height={26} /><span><strong>{t('SupportSettings.name')}</strong>{t('SupportSettings.nameDescription')}</span></footer>
    {dialog === 'share' && <ShareDialog onClose={() => setDialog(null)} />}
    {dialog === 'sponsor' && <SponsorDialog chooseMethod onClose={() => setDialog(null)} />}
  </div>
}
