import { useState } from 'react'
import { useAuthorAvatar } from '../plugin-author-avatar'
import './plugin-market.css'

// The picture before an author's name, which already says who it is; their initial stands in the
// same box until there is one, and for one that cannot be drawn.
export function PluginAuthorAvatar({ author }: { author: string }) {
  const image = useAuthorAvatar(author)
  const [broken, setBroken] = useState<string | null>(null)
  const shown = image !== null && image !== broken
  return <span className="market-author-avatar" aria-hidden="true" data-image={shown ? '' : undefined}>
    {shown ? <img src={image} alt="" draggable={false} onError={() => setBroken(image)} /> : author.charAt(0).toUpperCase()}
  </span>
}
