import { MAX_CHAT_IMAGES_BYTES } from '@antumi/protocol'
import { expect, it } from 'vitest'
import { roomForImages } from './attachment-images'

const image = (id: string) => ({ id, width: 4, height: 3 })
const ids = (images: readonly { id: string }[]) => images.map(({ id }) => id)

it('adds each image once, up to the count the agent takes', () => {
  const { images, full } = roomForImages([image('a')], [image('a'), image('b'), image('b'), image('c')], 2, () => 1)
  expect(ids(images)).toEqual(['a', 'b'])
  expect(full).toBe('count')
  expect(roomForImages([image('a')], [image('a')], 1, () => 1).full).toBeNull()
})

it('leaves out only the images that would take the message past its total size', () => {
  const sizes: Record<string, number> = { a: MAX_CHAT_IMAGES_BYTES - 10, big: 11, small: 10 }
  const { images, full } = roomForImages([image('a')], [image('big'), image('small')], 20, (id) => sizes[id] ?? 0)
  expect(ids(images)).toEqual(['a', 'small'])
  expect(full).toBe('size')
})
