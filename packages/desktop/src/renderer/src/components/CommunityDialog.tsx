import { useEffect, useId, useRef } from 'react'
import wechatGroup from '../assets/wechat-group.png'
import { useOccludesBrowser } from '../browser-occlusion'
import { getLocale, t } from '../i18n'
import { CloseIcon, ExternalIcon } from './icons'

export function DiscordLink() {
  return <a className="button primary" href="https://discord.gg/jch2nrv48n" target="_blank" rel="noreferrer">{t('SupportSettings.joinDiscord')}<ExternalIcon /></a>
}

// The Discord server is for English speakers: a Chinese interface shows only the WeChat group.
export function CommunityDialog({ onClose }: { onClose: () => void }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const discord = getLocale() !== 'zh-CN'
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className="modal feedback-community-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="modal-body">
      <header className="modal-header"><h2 id={titleId}>{t('StatusBar.joinCommunity')}</h2><button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button></header>
      {discord && <div className="feedback-community-discord">
        <p id={descriptionId} className="feedback-community-description">{t('SupportSettings.discordDescription')}</p>
        <DiscordLink />
      </div>}
      <p id={discord ? undefined : descriptionId} className="feedback-community-description">{t('StatusBar.scanCommunityQr')}</p>
      <img className="feedback-community-qr" data-second={discord || undefined} src={wechatGroup} alt={t('StatusBar.communityQr')} />
    </div>
  </dialog>
}
