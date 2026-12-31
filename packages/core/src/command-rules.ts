import { READ_ONLY_COMMAND_SOURCE, type ReadOnlyShell } from '@antumi/protocol'

// What a shell command may be remembered by: the words a later command must start with to go
// through without asking. Short enough to be worth keeping (git add, not git add -A src/a.ts),
// never for what could do anything (rm, sudo, an interpreter given a script inline, a command
// substitution) or write a file (a redirection). Each part of a compound command counts; null
// when any part may not be remembered.

// Tools whose first argument says what they do, so the rule keeps it: git log, not git.
const SUBCOMMAND_TOOLS = new Set([
  'git', 'npm', 'pnpm', 'yarn', 'bun', 'cargo', 'go', 'docker', 'kubectl', 'gh',
  'brew', 'pip', 'pip3', 'uv', 'poetry', 'pipenv', 'pdm', 'hatch', 'conda', 'pipx', 'mise',
  'make', 'mvn', 'gradle', './gradlew', 'dotnet', 'swift', 'deno',
  'terraform', 'helm', 'composer', 'bundle', 'rails', 'rake', 'mix', 'flutter', 'dart'
])
// Subcommand tools that have a safe default target when invoked with no arguments.
const BARE_SUBCOMMAND_TOOLS = new Set(['make', 'rake', 'gradle', './gradlew', 'mvn'])
// Of those, ones that run a project's named script: npm run dev, not every npm run.
const SCRIPT_RUNNERS: Record<string, ReadonlySet<string>> = {
  npm: new Set(['run', 'run-script', 'rum', 'urn']),
  pnpm: new Set(['run', 'run-script']),
  yarn: new Set(['run']),
  bun: new Set(['run']),
  mise: new Set(['run', 'r'])
}
// Tools and subcommands that execute another command passed as trailing arguments: the inner command
// must itself be safe to remember and its prefix is kept whole (pnpm exec git status, never pnpm exec git).
const EXEC_TOOLS = new Set(['npx', 'pnpx', 'bunx', 'uvx', 'xcrun'])
const EXEC_SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  npm: new Set(['exec', 'x']),
  pnpm: new Set(['exec', 'dlx']),
  yarn: new Set(['exec', 'dlx']),
  bun: new Set(['x']),
  uv: new Set(['run']),
  poetry: new Set(['run']),
  bundle: new Set(['exec']),
  pipenv: new Set(['run']),
  pdm: new Set(['run']),
  hatch: new Set(['run']),
  conda: new Set(['run']),
  pipx: new Set(['run'])
}
// Package runners whose unknown subcommand or script name can fall back to a system binary.
const FALLBACK_SUBCOMMAND_RUNNERS = new Set(['pnpm', 'yarn', 'bun'])
// System commands never allowed as a package-runner fallback; kept narrower than NEVER so ordinary
// project scripts like `watch` or `open` remain rememberable.
const FALLBACK_DANGEROUS = new Set([
  'rm', 'rmdir', 'sudo', 'su', 'doas', 'pkexec', 'dd', 'mkfs', 'shred',
  'chmod', 'chown', 'chgrp', 'curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat',
  'kill', 'killall', 'pkill', 'eval', 'exec', 'env', 'cross-env', 'cross-env-shell', 'dotenv', 'dotenvx', 'xargs',
  'timeout', 'gtimeout', 'nice', 'gnice', 'nohup', 'gnohup', 'setsid', 'stdbuf', 'gstdbuf', 'busybox', 'flock',
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ash', 'ksh', 'csh', 'tcsh', 'pwsh', 'powershell', 'cmd', 'wsl'
])
// What may do anything, or anything to the machine: asked about every time.
const NEVER = new Set([
  'rm', 'rmdir', 'sudo', 'su', 'doas', 'pkexec', 'chmod', 'chown', 'chgrp', 'dd', 'mkfs', 'diskutil', 'shred',
  'curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'telnet',
  'kill', 'killall', 'pkill', 'launchctl', 'shutdown', 'reboot', 'halt',
  'eval', 'exec', 'source', '.', 'command', 'builtin', 'trap', 'coproc',
  'xargs', 'parallel', 'env', 'genv', 'cross-env', 'cross-env-shell', 'dotenv', 'dotenvx', 'nohup', 'gnohup', 'time', 'gtime', 'watch',
  'timeout', 'gtimeout', 'nice', 'gnice', 'stdbuf', 'gstdbuf', 'unbuffer', 'setsid',
  'ionice', 'chrt', 'taskset', 'numactl', 'setarch', 'caffeinate', 'flock', 'chroot', 'unshare',
  'systemd-run', 'busybox', 'script', 'strace', 'ltrace', 'truss', 'osascript', 'open',
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ash', 'ksh', 'csh', 'tcsh', 'pwsh', 'powershell', 'cmd', 'wsl',
  'crontab', 'security', 'defaults'
])
// Subcommands that rewrite history, publish, or tear down: asked about every time.
const NEVER_SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  git: new Set(['push', 'reset', 'clean', 'rebase', 'filter-branch', 'filter-repo', 'update-ref', 'reflog', 'gc', 'prune']),
  npm: new Set(['publish', 'unpublish', 'deprecate', 'adduser', 'login', 'token']),
  pnpm: new Set(['publish']),
  yarn: new Set(['publish', 'npm']),
  cargo: new Set(['publish', 'yank', 'login']),
  docker: new Set(['rm', 'rmi', 'system', 'volume', 'network', 'prune', 'push', 'login']),
  kubectl: new Set(['delete', 'apply', 'replace', 'patch', 'edit', 'drain', 'scale', 'exec']),
  terraform: new Set(['apply', 'destroy', 'import', 'state']),
  helm: new Set(['install', 'upgrade', 'uninstall', 'delete', 'rollback']),
  gh: new Set(['repo', 'release', 'secret', 'api', 'auth', 'workflow']),
  brew: new Set(['uninstall', 'remove', 'rm', 'cleanup']),
  mise: new Set(['exec', 'x'])
}
// Interpreters (including versioned binaries such as python3.12 or php8.3), and the flags that hand
// them a script inline: node -e '…' remembered would let any script through. Where the interpreter
// takes them, the script attached (-c'…') and flags without a value bundled in front (-uc '…')
// count too; a flag with a value does not, so ruby -Itest and perl -MTime::HiRes still read as
// running a file.
function inlineCodePattern(base: string): RegExp | undefined {
  if (/^(?:node|nodejs)(?:\d+)?$/.test(base) || base === 'tsx') return /^(?:-e|-p|-pe|--eval(?:=.*)?|--print(?:=.*)?)$/s
  if (/^(?:python|py|pypy)(?:\d+(?:\.\d+)*t?)?$/.test(base)) return /^-[bBdEiIOPqRsSuvx]*c/
  if (/^ruby(?:\d+(?:\.\d+)*)?$/.test(base)) return /^-[acdlnpsSUvwW0-9]*e/
  if (/^perl(?:\d+(?:\.\d+)*)?$/.test(base)) return /^-[acflnpsStTuUvwWX0-9]*[eE]/
  if (/^php(?:\d+(?:\.\d+)*)?$/.test(base)) return /^(?:-[aCeHnq]*[rRBE]|--(?:run|process-begin|process-code|process-end)(?:=.*)?$)/s
  if (base === 'deno') return /^eval$/
  if (base === 'bun') return /^(?:-e|--eval(?:=.*)?)$/s
  if (/^(?:lua|luajit)(?:\d+(?:\.\d+)*)?$/.test(base) || base === 'rscript') return /^(?:-e|--eval(?:=.*)?$)/s
  return undefined
}
const OPERATORS = new Set(['&&', '||', ';', '|', '&', '\n'])
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/
const EXPANSION_START = /[A-Za-z_{?*@#!\-$0-9]/
const MAX_RUNNER_DEPTH = 4

type Token = { word: string; operator: boolean; redirect?: boolean; dynamic?: boolean; ansiQuote?: boolean }

// Shell words and the operators between them; null for what cannot be read as plain words
// (a command or process substitution, an unclosed quote, a trailing backslash, carriage return or NUL).
function tokens(command: string): Token[] | null {
  if (/[\r\0]|[$<>]\\\n/.test(command)) return null
  const out: Token[] = []
  let word = ''
  let inWord = false
  let quoted = false
  let dynamic = false
  let ansiQuote = false
  const end = () => {
    if (inWord) out.push({ word, operator: false, ...(dynamic ? { dynamic: true } : {}), ...(ansiQuote ? { ansiQuote: true } : {}) })
    word = ''
    inWord = false
    quoted = false
    dynamic = false
    ansiQuote = false
  }
  const readDoubleQuoted = (start: number): number | null => {
    let at2 = start
    let content = ''
    for (; at2 < command.length && command[at2] !== '"'; at2++) {
      if (command[at2] === '\\') {
        const escaped = command[at2 + 1]
        if (escaped === undefined) return null
        if (escaped === '\n') {
          at2++
          continue
        }
        content += /["\\$`]/.test(escaped) ? escaped : `\\${escaped}`
        at2++
      } else if (command[at2] === '$' && command[at2 + 1] === '(') return null
      else if (command[at2] === '`') return null
      else {
        if (command[at2] === '$' && EXPANSION_START.test(command[at2 + 1] ?? '')) dynamic = true
        content += command[at2]
      }
    }
    if (at2 >= command.length) return null
    word += content
    inWord = true
    quoted = true
    return at2
  }
  for (let at = 0; at < command.length; at++) {
    const char = command.charAt(at)
    const next = command.charAt(at + 1)
    if (char === "'") {
      const close = command.indexOf("'", at + 1)
      if (close < 0) return null
      word += command.slice(at + 1, close)
      inWord = true
      quoted = true
      at = close
    } else if (char === '"') {
      const close = readDoubleQuoted(at + 1)
      if (close === null) return null
      at = close
    } else if (char === '$' && next === "'") {
      let at2 = at + 2
      for (; at2 < command.length && command[at2] !== "'"; at2++) {
        if (command[at2] === '\\') at2++
      }
      if (at2 >= command.length) return null
      word += command.slice(at + 2, at2)
      inWord = true
      quoted = true
      dynamic = true
      ansiQuote = true
      at = at2
    } else if (char === '$' && next === '"') {
      const close = readDoubleQuoted(at + 2)
      if (close === null) return null
      dynamic = true
      ansiQuote = true
      at = close
    } else if (char === '\\') {
      if (next === '\n') {
        at++
        continue
      }
      if (at + 1 >= command.length) return null
      word += next
      inWord = true
      quoted = true
      at++
    } else if (char === '`' || (char === '$' && next === '(') || ((char === '<' || char === '>') && next === '(')) {
      return null
    } else if (char === ' ' || char === '\t') {
      end()
    } else if (char === '>' || char === '<' || (char === '&' && next === '>')) {
      // Attached or not, a redirection ends the word before it, unless that is its stream (2>).
      const stream = char !== '&' && !quoted && /^\d+$/.test(word) ? word : ''
      if (stream) inWord = false
      end()
      const operator = /^(?:&>>?|>[>|&]?|<<[<-]?|<[>&]?)/.exec(command.slice(at, at + 3))?.[0] ?? char
      out.push({ word: stream + operator, operator: false, redirect: true })
      at += operator.length - 1
    } else if ((char === '&' || char === '|') && next === char) {
      end()
      out.push({ word: char + char, operator: true })
      at++
    } else if (OPERATORS.has(char)) {
      end()
      out.push({ word: char, operator: true })
    } else {
      if (char === '$' && EXPANSION_START.test(next)) dynamic = true
      if (char === '{') dynamic = true
      word += char
      inWord = true
    }
  }
  end()
  return out
}

// The command's words without its redirections, or null when one writes a file (to /dev/null or
// another stream is no write) or hands it a script inline (a heredoc). Input read from a file is
// kept: node < a.js is remembered as node a.js is.
function withoutRedirects(part: readonly Token[]): Token[] | null {
  const words: Token[] = []
  let open: string | null = null
  for (const token of part) {
    if (open === null) {
      if (token.redirect) open = token.word.replace(/^\d+/, '')
      else words.push(token)
      continue
    }
    if (token.redirect) return null
    const harmless = open === '<' || (open === '>&' ? /^\d+$/.test(token.word) : /^&?>>?$/.test(open) && !token.dynamic && token.word === '/dev/null')
    if (!harmless) return null
    open = null
  }
  return open === null ? words : null
}

function baseName(word: string, stripVersion = false): string {
  let name = word.replace(/^.*[\\/]/, '').replace(/\.(?:exe|cmd|bat|ps1)$/i, '').toLowerCase()
  if (stripVersion) {
    const at = name.indexOf('@')
    if (at > 0) name = name.slice(0, at)
  }
  return name
}

function isUnsafePrefixToken(token: Token): boolean {
  if (token.dynamic) return true
  if (token.word === '[' || token.word === '[[') return false
  return token.word === '' || /[*?[\s]/.test(token.word)
}

function isDangerousFallback(token: Token, restArgs: readonly Token[]): boolean {
  const cmdBase = baseName(token.word, true)
  if (FALLBACK_DANGEROUS.has(cmdBase)) return true
  const inline = inlineCodePattern(cmdBase)
  return Boolean(inline && restArgs.some((arg) => arg.ansiQuote || inline.test(arg.word)))
}

function isNestedCommand(token: Token): boolean {
  const cmdBase = baseName(token.word, true)
  return SUBCOMMAND_TOOLS.has(token.word) || SUBCOMMAND_TOOLS.has(cmdBase) || EXEC_TOOLS.has(cmdBase)
}

function prefixOfWords(words: readonly Token[], allowEnv: boolean, depth = 0): string[] | null {
  if (depth > MAX_RUNNER_DEPTH) return null
  // FOO=bar before a top-level command sets its environment; the command is what follows.
  const first = allowEnv ? words.findIndex((token) => !ENV_ASSIGNMENT.test(token.word)) : 0
  const [tool, ...args] = first < 0 ? [] : words.slice(first)
  if (!tool || isUnsafePrefixToken(tool)) return null
  if (!allowEnv && (tool.word.startsWith('-') || ENV_ASSIGNMENT.test(tool.word))) return null
  const base = baseName(tool.word, !allowEnv)
  if (base === 'command') {
    const flag = args[0]
    return flag && !flag.dynamic && (flag.word === '-v' || flag.word === '-V') ? [tool.word, flag.word] : null
  }
  if (NEVER.has(base)) return null
  if (EXEC_TOOLS.has(base)) {
    const inner = prefixOfWords(args, false, depth + 1)
    return inner ? [tool.word, ...inner] : null
  }
  const inline = inlineCodePattern(base)
  if (inline && args.some((arg) => arg.ansiQuote || inline.test(arg.word))) return null
  if (!SUBCOMMAND_TOOLS.has(tool.word) && !SUBCOMMAND_TOOLS.has(base)) return [tool.word]
  const sub = args[0]
  if (!sub) return BARE_SUBCOMMAND_TOOLS.has(tool.word) || BARE_SUBCOMMAND_TOOLS.has(base) ? [tool.word] : null
  if (isUnsafePrefixToken(sub)) return null
  if (NEVER_SUBCOMMANDS[base]?.has(sub.word)) return null
  // A flag first (git -c k=v push, npm --prefix dir publish): kept, it would let any subcommand
  // after it through, so it is asked about each time.
  if (sub.word.startsWith('-')) return null
  if (base === 'uv' && sub.word === 'tool') {
    const sub2 = args[1]
    if (!sub2 || sub2.word.startsWith('-') || isUnsafePrefixToken(sub2)) return null
    if (sub2.word === 'run') {
      const inner = prefixOfWords(args.slice(2), false, depth + 1)
      return inner ? [tool.word, sub.word, sub2.word, ...inner] : null
    }
    return [tool.word, sub.word, sub2.word]
  }
  if (EXEC_SUBCOMMANDS[base]?.has(sub.word)) {
    const inner = prefixOfWords(args.slice(1), false, depth + 1)
    return inner ? [tool.word, sub.word, ...inner] : null
  }
  if (SCRIPT_RUNNERS[base]?.has(sub.word)) {
    const script = args[1]
    if (!script || script.word.startsWith('-') || isUnsafePrefixToken(script)) return null
    if (FALLBACK_SUBCOMMAND_RUNNERS.has(base)) {
      if (isNestedCommand(script)) {
        const inner = prefixOfWords(args.slice(1), false, depth + 1)
        return inner ? [tool.word, sub.word, ...inner] : null
      }
      if (isDangerousFallback(script, args.slice(2))) return null
    }
    return [tool.word, sub.word, script.word]
  }
  if (FALLBACK_SUBCOMMAND_RUNNERS.has(base)) {
    if (isNestedCommand(sub)) {
      const inner = prefixOfWords(args, false, depth + 1)
      return inner ? [tool.word, ...inner] : null
    }
    if (isDangerousFallback(sub, args.slice(1))) return null
  }
  return [tool.word, sub.word]
}

// One simple command's prefix: its words up to what it does, or null when it may not be kept.
function prefixOf(part: readonly Token[]): string[] | null {
  const words = withoutRedirects(part)
  return words ? prefixOfWords(words, true) : null
}

// Every distinct prefix the command's parts start with, in order, or null when one may not be kept.
export function commandPrefixes(command: string): string[][] | null {
  const read = tokens(command.trim())
  if (!read || read.length === 0) return null
  const parts: Token[][] = []
  let part: Token[] = []
  for (const token of read) {
    if (!token.operator) {
      part.push(token)
      continue
    }
    parts.push(part)
    part = []
  }
  parts.push(part)
  const prefixes: string[][] = []
  for (const words of parts) {
    if (words.length === 0) continue
    const prefix = prefixOf(words)
    if (!prefix) return null
    if (!prefixes.some((known) => known.join(' ') === prefix.join(' '))) prefixes.push(prefix)
  }
  return prefixes.length ? prefixes : null
}

const POSIX_SHELL = /(?:^|[\\/])(?:bash|zsh|sh)(?:\.exe)?$/i
// Read with POSIX quoting, an unquoted C:\x\cmd.exe loses its backslashes; the name still ends it.
const POWERSHELL = /(?:^|[^a-z])(?:pwsh|powershell)(?:\.exe)?$/i
const CMD = /(?:^|[^a-z])cmd(?:\.exe)?$/i

// The script inside a shell wrapper (`/bin/zsh -lc <script>`, `powershell.exe -Command <script>`,
// `cmd.exe /c <script>`), or null when the argv is not one of those wrappers.
export function wrappedShellScript(words: readonly string[]): string | null {
  if (words.length < 3) return null
  const [shell = '', ...rest] = words
  const script = rest.at(-1)
  if (!script) return null
  const flags = rest.slice(0, -1).map((flag) => flag.toLowerCase())
  const last = flags.at(-1)
  const wrapped = POSIX_SHELL.test(shell)
    ? (flags.length === 1 && (last === '-lc' || last === '-c')) || (flags.length === 2 && flags[0] === '-l' && last === '-c')
    : POWERSHELL.test(shell) ? (last === '-command' || last === '-c') && flags.slice(0, -1).every((flag) => /^-(?:nologo|noprofile|noninteractive)$/.test(flag))
      : CMD.test(shell) ? last === '/c' && flags.every((flag) => /^\/[dsc]$/.test(flag))
        : false
  return wrapped ? script : null
}

// What only reads, run with nobody there to ask (an automatic investigation): judged by the same
// whitelist Pi and omp load (protocol's agents/read-only-command.ts), evaluated here from its source.
const readOnlyCheck = new Function(`${READ_ONLY_COMMAND_SOURCE}\nreturn readOnlyRefusal`)() as (command: string, shell?: ReadOnlyShell) => string | null

// The first part of the command that may do more than read, or cannot be read as plain words; null
// where every part only reads.
export function readOnlyRefusal(command: string, shell?: ReadOnlyShell): string | null {
  return readOnlyCheck(command, shell)
}

export function readOnlyCommand(command: string, shell?: ReadOnlyShell): boolean {
  return readOnlyRefusal(command, shell) === null
}
