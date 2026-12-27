import { runLoginShell } from '@antumi/protocol/node'

// Where the user's SDKs are is often said in their shell's own files, which an app started from the
// Dock does not read; core is given no more of them than PATH (desktop's login-shell-path.ts).

const NAMES = ['ANDROID_HOME', 'ANDROID_SDK_ROOT', 'ANDROID_USER_HOME', 'ANDROID_EMULATOR_HOME', 'ANDROID_AVD_HOME', 'DEVELOPER_DIR'] as const
const MARK = '__ANTUMI_DEVICES__'

export function markedVariables(output: string): NodeJS.ProcessEnv {
  const values = output.split(MARK)[1]?.split('\n') ?? []
  return Object.fromEntries(NAMES.flatMap((name, index) => (values[index] ? [[name, values[index]]] : [])))
}

export async function deviceEnvironment(env: NodeJS.ProcessEnv = process.env, platform = process.platform, run = runLoginShell): Promise<NodeJS.ProcessEnv> {
  // The Electron binary doubles as the Node this runs on; an SDK's programs are to know nothing of it.
  const { ELECTRON_RUN_AS_NODE: _flag, ...own } = env
  if (platform === 'win32' || NAMES.some((name) => own[name])) return own
  const print = `printf '${MARK}%s${MARK}' "${NAMES.map((name) => `$${name}`).join('\n')}"`
  const shell = own.SHELL || (platform === 'linux' ? '/bin/sh' : '/bin/zsh')
  return { ...own, ...markedVariables(await run(shell, ['-i', '-l', '-c', print]).catch(() => '')) }
}
