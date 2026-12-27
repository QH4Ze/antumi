// A hook Claude Code runs before its editing tools, in whatever mode: refuses a file outside the
// folder given. Its sandbox holds commands to the project, but not these.
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

const [folder] = process.argv.slice(2)
const { cwd, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'))
const file = input?.file_path ?? input?.notebook_path

// The nearest part of the path that is there, links resolved: a new file's folder may not be yet.
function real(target) {
  try { return realpathSync(target) } catch { return path.join(real(path.dirname(target)), path.basename(target)) }
}
const from = file && folder ? path.relative(realpathSync(folder), real(path.resolve(cwd, file))) : '..'
if (from.split(path.sep)[0] === '..' || path.isAbsolute(from)) {
  console.error('这个文件不在这次运行的目录里，不能修改。')
  process.exit(2)
}
