import { useEffect, useId, useRef, useState } from 'react'
import { useOccludesBrowser } from '../browser-occlusion'
import { t } from '../i18n'
import sponsorWechat from '../assets/sponsor-wechat.jpg'
import sponsorAlipay from '../assets/sponsor-alipay.jpg'
import { Segmented } from './SettingsControls'
import { BridgeCelebration } from './BridgeCelebration'
import { ArrowRightIcon, CloseIcon, HeartIcon } from './icons'

export function SponsorDialog({ onClose, bridgeConnected = false, chooseMethod = false }: { onClose: () => void; bridgeConnected?: boolean; chooseMethod?: boolean }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const close = <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button>
  const [method, setMethod] = useState<'wechat' | 'alipay'>('wechat')
  const codes = (
    <div className="sponsor-codes">
      <figure>
        <img src={sponsorWechat} alt={t('SupportSettings.sponsorWechatQr')} />
        <figcaption>{t('SupportSettings.sponsorWechat')}</figcaption>
      </figure>
      <figure>
        <img src={sponsorAlipay} alt={t('SupportSettings.sponsorAlipayQr')} />
        <figcaption>{t('SupportSettings.sponsorAlipay')}</figcaption>
      </figure>
    </div>
  )
  return <dialog ref={dialog} className={bridgeConnected ? 'modal bridge-welcome' : 'modal sponsor-dialog'}
    aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    {bridgeConnected ? (
      <div className="modal-body">
        {close}
        <BridgeCelebration />
        <h2 id={titleId}>{t('MobileSettings.bridgeSuccess')}</h2>
        <div className="bridge-letter">
          <div>
            <p id={descriptionId} className="sponsor-description">{t('MobileSettings.bridgeSuccessSponsor')}</p>
            <h3><HeartIcon />{t('MobileSettings.bridgeSponsorTitle')}</h3>
            {codes}
            <button type="button" className="button primary" onClick={onClose}>{t('MobileSettings.bridgeContinue')}<ArrowRightIcon /></button>
            <small>{t('MobileSettings.bridgeThanks')}</small>
          </div>
        </div>
      </div>
    ) : (
      <div className="modal-body">
        <header className="modal-header"><h2 id={titleId}>{t('SupportSettings.sponsor')}</h2>{close}</header>
        <p id={descriptionId} className="sponsor-description">{t('SupportSettings.sponsorNote')}</p>
        {chooseMethod ? <div className="support-payment">
          <Segmented labelId={titleId} value={method} onChange={setMethod} options={[
            { value: 'wechat', label: t('SupportSettings.sponsorWechat') },
            { value: 'alipay', label: t('SupportSettings.sponsorAlipay') }
          ]} />
          <img src={method === 'wechat' ? sponsorWechat : sponsorAlipay} alt={t(method === 'wechat' ? 'SupportSettings.sponsorWechatQr' : 'SupportSettings.sponsorAlipayQr')} />
        </div> : codes}
      </div>
    )}
  </dialog>
}
