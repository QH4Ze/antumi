import { useLayoutEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { agentAvatar, PALETTE, type AgentProfileAvatar } from '@antumi/protocol'
import { avatarStyle, avatarStyles, randomAvatar, type AvatarStyle } from '../avatar-style'
import { useOccludesBrowser } from '../browser-occlusion'
import { t } from '../i18n'
import { MascotAvatar } from './AgentAvatar'
import { CheckIcon, PencilIcon, ShuffleIcon } from './icons'
import { Segmented } from './SettingsControls'
import './avatar-picker.css'

type Props = {
  id: string
  avatar: AgentProfileAvatar | undefined
  disabled: boolean
  onChange: (avatar: AgentProfileAvatar) => void
}

export function AvatarPicker({ id, avatar, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="profile-shuffle" aria-label={t('AvatarPicker.title')} title={t('AvatarPicker.title')}
      aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>
      <MascotAvatar id={id} avatar={avatar} /><span className="profile-shuffle-icon"><PencilIcon /></span>
    </button>
    {open && createPortal(<PickerDialog id={id} avatar={avatar} onChange={onChange} dismiss={() => setOpen(false)} />, document.body)}
  </>
}

function PickerDialog({ id, avatar, onChange, dismiss }: Omit<Props, 'disabled'> & { dismiss: () => void }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [face, setFace] = useState(() => agentAvatar(id, avatar))
  const style = avatarStyle(face)
  const previous = useRef<Partial<Record<AvatarStyle, string>>>({})
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  const switchStyle = (next: AvatarStyle) => {
    previous.current[style] = face.mascot
    setFace({ ...face, mascot: previous.current[next] ?? avatarStyles[next][0]!.id })
  }
  return <dialog ref={dialog} className="modal avatar-picker" aria-labelledby={title}
    onCancel={(event) => { event.stopPropagation(); event.preventDefault(); dismiss() }}
    onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) dismiss() }}>
    <div className="modal-body">
      <header className="modal-header">
        <h2 id={title}>{t('AvatarPicker.title')}</h2>
        <button type="button" className="button ghost" onClick={() => setFace(randomAvatar(face))}>
          <ShuffleIcon />{t('ProfileEditor.rerollAvatar')}
        </button>
      </header>
      <div className="avatar-picker-preview">
        <MascotAvatar id={id} avatar={face} />
        <strong>{t('AvatarPicker.shape', { id: face.mascot })}</strong>
      </div>
      <Segmented<AvatarStyle> labelId={title} value={style} onChange={switchStyle} options={[
        { value: 'bot', label: t('AvatarPicker.bot') }, { value: 'people', label: t('AvatarPicker.people') }
      ]} />
      <div className="avatar-picker-grid" role="radiogroup" aria-label={t(style === 'bot' ? 'AvatarPicker.bot' : 'AvatarPicker.people')}>
        {avatarStyles[style].map((item) => {
          const name = t('AvatarPicker.shape', { id: item.id })
          return <label key={item.id} title={name}>
            <input type="radio" name="mascot" aria-label={name} checked={face.mascot === item.id}
              onChange={() => setFace({ ...face, mascot: item.id })} />
            <MascotAvatar id={id} avatar={{ ...face, mascot: item.id }} />
          </label>
        })}
      </div>
      <div className="avatar-picker-colors" role="radiogroup" aria-label={t('AvatarPicker.palette')}>
        {PALETTE.map((color) => {
          const name = t('AvatarPicker.color', { id: color.id })
          return <label key={color.id} title={name} style={{ backgroundColor: color.base }}>
            <input type="radio" name="color" aria-label={name} checked={face.color === color.id}
              onChange={() => setFace({ ...face, color: color.id })} />
            {face.color === color.id && <CheckIcon />}
          </label>
        })}
      </div>
      <footer>
        <button type="button" className="button ghost" onClick={dismiss}>{t('ChatCommandSettings.cancel')}</button>
        <button type="button" className="button primary" onClick={() => { onChange(face); dismiss() }}>{t('AvatarPicker.apply')}</button>
      </footer>
    </div>
  </dialog>
}
