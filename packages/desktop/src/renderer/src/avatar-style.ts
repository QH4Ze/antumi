import { DERIVED_MASCOTS, MASCOTS, PALETTE, type AgentProfileAvatar } from '@antumi/protocol'

export const avatarStyles = {
  bot: MASCOTS.slice(0, DERIVED_MASCOTS),
  people: MASCOTS.slice(DERIVED_MASCOTS)
}
export type AvatarStyle = keyof typeof avatarStyles
export const avatarStyle = (face: AgentProfileAvatar): AvatarStyle =>
  avatarStyles.people.some((item) => item.id === face.mascot) ? 'people' : 'bot'

const styleKey = 'antumi.agent-avatar-style'

export function rememberAvatarStyle(face: AgentProfileAvatar | undefined) {
  if (!face) return
  try { localStorage.setItem(styleKey, avatarStyle(face)) } catch { /* Storage may be disabled. */ }
}

export function randomAvatar(current?: AgentProfileAvatar): AgentProfileAvatar {
  let style: AvatarStyle = 'bot'
  if (current) style = avatarStyle(current)
  else {
    try { if (localStorage.getItem(styleKey) === 'people') style = 'people' } catch { /* Keep the default. */ }
  }
  const choices = avatarStyles[style].filter((item) => item.id !== current?.mascot)
  return {
    mascot: choices[Math.floor(Math.random() * choices.length)]!.id,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)]!.id
  }
}
