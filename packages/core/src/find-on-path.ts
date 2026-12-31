import { access, constants } from 'node:fs/promises'
import { delimiter, join } from 'node:path'

// What a CLI on Windows is called, in the order a shell tries them.
const WINDOWS_EXTENSIONS = ['.exe', '.cmd', '.bat', '.ps1']

// The first of the directories holding an executable of that name; null when none does.
export async function findOnPath(name: string, pathEnv: string, platform: NodeJS.Platform): Promise<string | null> {
  const names = platform === 'win32' ? WINDOWS_EXTENSIONS.map((extension) => `${name}${extension}`) : [name]
  for (const dir of pathEnv.split(delimiter).filter(Boolean)) {
    for (const file of names) {
      const candidate = join(dir, file)
      // Windows has no execute bit; existing is as much as can be asked.
      const executable = await access(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK).then(() => true, () => false)
      if (executable) return candidate
    }
  }
  return null
}
