import { useEffect, useState } from 'react'
import type { RpcConnection } from '@antumi/protocol'
import { useCore } from './core-store'

type Asked = { image: string | null; answer: Promise<string | null> }
// One question per author and connection, however many cards name them.
const askedOf = new WeakMap<RpcConnection, Map<string, Asked>>()

export function askAuthorAvatar(rpc: RpcConnection, author: string): Asked {
  let authors = askedOf.get(rpc)
  if (!authors) askedOf.set(rpc, authors = new Map())
  const known = authors.get(author)
  if (known) return known
  const asked: Asked = {
    image: null,
    answer: rpc.call('plugins.authorAvatar', { author }).then(({ image }) => image, () => null).then((image) => {
      asked.image = image
      // None now may be there the next time the author is shown; core spaces out the retries.
      if (image === null) authors.delete(author)
      return image
    })
  }
  authors.set(author, asked)
  return asked
}

// The author's picture as core has it; null until it answers, when there is none, or from an older core.
export function useAuthorAvatar(author: string): string | null {
  const rpc = useCore((state) => state.rpc)
  const [shown, setShown] = useState<{ author: string; image: string } | null>(null)
  const served = rpc?.features.includes('plugin-author-avatars') ?? false
  useEffect(() => {
    if (!rpc || !served) return
    let current = true
    void askAuthorAvatar(rpc, author).answer.then((image) => { if (current && image !== null) setShown({ author, image }) })
    return () => { current = false }
  }, [rpc, served, author])
  if (shown?.author === author) return shown.image
  // Already known, as in the details of a card: drawn at once rather than after a letter.
  return rpc ? askedOf.get(rpc)?.get(author)?.image ?? null : null
}
