import { useEffect, useState } from 'react'
import { DocumentIcon } from './icons'

type FileIconsModule = typeof import('../file-icons')

let loadedIcons: FileIconsModule | null = null
let iconsPromise: Promise<FileIconsModule> | null = null
const loadIcons = () => (iconsPromise ??= import('../file-icons').then((module) => { loadedIcons = module; return module }))

export function FileTypeIcon({ path, directory = false, expanded = false, root = false, dark }: {
  path: string; directory?: boolean; expanded?: boolean; root?: boolean; dark: boolean
}) {
  const [icons, setIcons] = useState<FileIconsModule | null>(loadedIcons)
  useEffect(() => {
    if (icons) return
    let active = true
    void loadIcons().then((module) => { if (active) setIcons(module) })
    return () => { active = false }
  }, [icons])
  const url = icons ? icons.fileIconUrl(icons.fileIconId(path, { directory, expanded, root, dark })) : undefined
  return <span className="file-tree-icon" aria-hidden>
    {url ? <img src={url} alt="" width={16} height={16} loading="lazy" decoding="async" /> : <DocumentIcon />}
  </span>
}
