import './insecure-page'
import { WEB_BUILD_META } from './build-meta'
import { createWebBridge } from './bridge'
import { createGatewayApi } from './gateway-api'
import { browserName, takeSignInCode } from './sign-in-code'
import type { SignInProblem } from './ui'

// The entry of web.html, the interface in a browser (docs/WEB.md). window.antumi is in place before
// any of the app is loaded: modules read it as they start.
const api = createGatewayApi({ fetch: (path, init) => window.fetch(path, init), storage: localStorage, place: location, page: crypto.randomUUID() })
const build = document.querySelector<HTMLMetaElement>(`meta[name="${WEB_BUILD_META}"]`)?.content ?? null

let asking: Promise<void> | null = null
const askSignIn = (problem: SignInProblem | null, code: string | null = null): Promise<void> =>
  asking ??= ui.then(({ showSignIn }) => showSignIn(api, problem, code)).finally(() => { asking = null })

window.antumi = createWebBridge(api, {
  askSignIn: () => void askSignIn('ended'),
  sayUpdated: () => void ui.then(({ showUpdated }) => showUpdated()),
  dropProblem: async (problem) => (await ui).dropProblemText(problem)
}, build)

// Fetched now rather than when needed: after an update this build's files are gone from the gateway.
const ui = import('./ui')

// A part of the interface that was not loaded yet, from a build the gateway no longer has.
window.addEventListener('vite:preloadError', () => void ui.then(({ showUpdated }) => showUpdated()))

async function start(): Promise<void> {
  const code = takeSignInCode(location, history)
  const known = await api.session()
  if (known.kind === 'signed-out') {
    const answer = code ? await api.signIn(code, browserName(navigator.userAgent)) : null
    if (answer !== 'signed-in') await askSignIn(answer, code)
  }
  const { warnUnsaved } = await ui
  await import('../main')
  await warnUnsaved()
}

// A link opened in a tab that already shows this page changes only the fragment.
window.addEventListener('hashchange', () => {
  const code = takeSignInCode(location, history)
  if (code && asking) void ui.then(({ enterCode }) => enterCode(code))
})

void start()
