import { READ_ONLY_COMMAND_SOURCE, type ReadOnlyShell } from '@antumi/protocol'

// What a shell command may be remembered by: the words a later command must start with to go
// through without asking. Short enough to be worth keeping (git add, not git add -A src/a.ts),
// never for what could do anything (rm, sudo, an interpreter given a script inline, a command
// substitution) or write a file (a redirection). Each part of a compound command counts; null
// when any part may not be remembered.

// Tools whose first argument says what they do, so the rule keeps it: git log, not git.
const SUBCOMMAND_TOOLS = new Set([
  'git', 'npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx', 'bunx', 'cargo', 'go', 'docker', 'kubectl', 'gh',
  'brew', 'pip', 'pip3', 'uv', 'poetry', 'make', 'mvn', 'gradle', './gradlew', 'dotnet', 'swift', 'deno',
  'terraform', 'helm', 'composer', 'bundle', 'rails', 'rake', 'mix', 'flutter', 'dart', 'xcrun'
])
// Of those, ones that run a project's scripts by name: npm run dev, not every npm run.
const SCRIPT_RUNNERS: Record<string, ReadonlySet<string>> = {
  npm: new Set(['run', 'run-script', 'exec']),
  pnpm: new Set(['run', 'exec', 'dlx']),
  yarn: new Set(['run', 'exec', 'dlx']),
  bun: new Set(['run', 'x'])
}
// What may do anything, or anything to the machine: asked about every time.
const NEVER = new Set([
  'rm', 'rmdir', 'sudo', 'su', 'doas', 'chmod', 'chown', 'chgrp', 'dd', 'mkfs', 'diskutil', 'shred',
  'curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'telnet',
  'kill', 'killall', 'pkill', 'launchctl', 'shutdown', 'reboot', 'halt',
  'eval', 'exec', 'source', '.', 'xargs', 'env', 'nohup', 'time', 'watch', 'osascript', 'open',
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'pwsh', 'powershell', 'cmd',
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
  brew: new Set(['uninstall', 'remove', 'rm', 'cleanup'])
}
// Interpreters, and the flags that hand them a script inline: node -e '…' remembered would let
// any script through. Attached and bundled short forms (-e'…', -pe'…', -uc '…') match as well.
const INLINE_CODE: Record<string, RegExp> = {
  node: /^(?:-[a-zA-Z]*[ep]|--(?:eval|print)(?:=|$))/,
  python: /^(?:-[a-zA-Z]*c|--command(?:=|$))/,
  python3: /^(?:-[a-zA-Z]*c|--command(?:=|$))/,
  ruby: /^-[a-zA-Z]*e/,
  perl: /^-[a-zA-Z]*[eE]/,
  php: /^-[a-zA-Z]*r/,
  deno: /^(?:eval|-e|--eval(?:=|$))/,
  bun: /^(?:-[a-zA-Z]*[ep]|--(?:eval|print)(?:=|$))/
}
const OPERATORS = new Set(['&&', '||', ';', '|', '&', '\n'])

type Token = { word: string; operator: boolean; redirect?: boolean }

// Shell words and the operators between them; null for what cannot be read as plain words
// (a command or process substitution, an unclosed quote, carriage return or NUL).
function tokens(command: string): Token[] | null {
  if (/[\r\0]/.test(command)) return null
  const out: Token[] = []
  let word = ''
  let inWord = false
  let quoted = false
  const end = () => {
    if (inWord) out.push({ word, operator: false })
    word = ''
    inWord = false
    quoted = false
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
      let at2 = at + 1
      for (; at2 < command.length && command[at2] !== '"'; at2++) {
        if (command[at2] === '\\') at2++
        else if (command[at2] === '$' && command[at2 + 1] === '(') return null
        else if (command[at2] === '`') return null
      }
      if (at2 >= command.length) return null
      word += command.slice(at + 1, at2).replace(/\\(.)/g, '$1')
      inWord = true
      quoted = true
      at = at2
    } else if (char === '\\') {
      word += next
      inWord = true
      quoted = true
      at++
    } else if (char === '`' || (char === '$' && next === '(') || ((char === '<' || char === '>') && next === '(')) {
      return null
    } else if (char === ' ' || char === '\t') {
      end()
    } else if (char === '&' && next === '>') {
      end()
      if (command.charAt(at + 2) === '>') {
        out.push({ word: '&>>', operator: false, redirect: true })
        at += 2
      } else {
        out.push({ word: '&>', operator: false, redirect: true })
        at++
      }
    } else if (char === '>' || char === '<') {
      const fd = inWord && !quoted && /^\d+$/.test(word) ? word : ''
      if (fd) {
        word = ''
        inWord = false
        quoted = false
      } else {
        end()
      }
      let op: string
      if (char === '>') {
        if (next === '>' || next === '|' || next === '&') { op = char + next; at++ }
        else op = '>'
      } else if (next === '>' || next === '&') {
        op = char + next
        at++
      } else if (next === '<') {
        const third = command.charAt(at + 2)
        if (third === '<' || third === '-') { op = char + next + third; at += 2 }
        else { op = '<<'; at++ }
      } else {
        op = '<'
      }
      out.push({ word: fd + op, operator: false, redirect: true })
    } else if ((char === '&' || char === '|') && next === char) {
      end()
      out.push({ word: char + char, operator: true })
      at++
    } else if (OPERATORS.has(char)) {
      end()
      out.push({ word: char, operator: true })
    } else {
      word += char
      inWord = true
    }
  }
  end()
  return out
}

// Strips safe stream redirections (2>&1, >/dev/null, 2>/dev/null) and returns plain command words,
// or null when any redirection writes to a file, duplicates to a non-fd, or redirects input.
function stripSafeRedirects(part: readonly Token[]): string[] | null {
  const words: string[] = []
  for (let i = 0; i < part.length; i++) {
    const token = part[i]!
    if (!token.redirect) {
      words.push(token.word)
      continue
    }
    const target = part[i + 1]
    if (!target || target.redirect) return null
    if (/^\d*>&$/.test(token.word)) {
      if (!/^\d+$/.test(target.word)) return null
    } else if (/^(?:\d*>>?|&>>?)$/.test(token.word)) {
      if (target.word !== '/dev/null') return null
    } else {
      return null
    }
    i++
  }
  return words
}

// One simple command's prefix: its words up to what it does, or null when it may not be kept.
function prefixOf(part: readonly Token[]): string[] | null {
  const words = stripSafeRedirects(part)
  if (!words) return null
  // FOO=bar before the command sets its environment; the command is what follows.
  const first = words.findIndex((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
  const [tool, ...args] = first < 0 ? [] : words.slice(first)
  if (!tool) return null
  const base = tool.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()
  if (NEVER.has(base)) return null
  const inline = INLINE_CODE[base]
  if (inline && args.some((arg) => inline.test(arg))) return null
  if (!SUBCOMMAND_TOOLS.has(tool) && !SUBCOMMAND_TOOLS.has(base)) return [tool]
  const sub = args[0]
  if (!sub) return [tool]
  if (NEVER_SUBCOMMANDS[base]?.has(sub)) return null
  // A flag first (git -c k=v push, npm --prefix dir publish): kept, it would let any subcommand
  // after it through, so it is asked about each time.
  if (sub.startsWith('-')) return null
  const script = SCRIPT_RUNNERS[base]?.has(sub) ? args[1] : undefined
  return script && !script.startsWith('-') ? [tool, sub, script] : [tool, sub]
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
