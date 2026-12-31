import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { communityThemePackages } from './community-theme-packages.vite'
import { AGENT_PREVIEW_SCHEME } from './src/shared/agent-preview'
import { WALLPAPER_SCHEME } from './src/shared/wallpaper'
import { WEB_PAGE, webBuild } from './web-build.vite'

// Everything lives in devDependencies so electron-vite bundles it (including the
// TS-source @antumi/protocol) instead of externalizing it into a runtime require. playwright-core
// is the one exception: it reaches for optional native modules (kerberos) the bundler cannot
// resolve, so it stays a dependency, required at run time from the app's own node_modules. ws
// asks for two such modules too, inside a try: left unresolved, it does without them.

export const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Task images arrive from core as blob: URLs, reply images through main's preview protocol, and
  // the custom wallpaper through main's read-only wallpaper protocol; nothing loads from the web.
  `img-src 'self' data: blob: antumi-preview: ${AGENT_PREVIEW_SCHEME}: ${WALLPAPER_SCHEME}:`,
  "font-src 'self' data:",
  // Replies read aloud, a piece at a time.
  "media-src 'self' blob:",
  // Copying an attachment fetches its in-memory object URL before writing a PNG to the clipboard.
  'connect-src ws://127.0.0.1:* blob:',
  // The preview frames in the chat: files the agent asked to show, served by main (antumi-preview:),
  // and the pages plugins ship (antumi-plugin:).
  `frame-src antumi-preview: ${AGENT_PREVIEW_SCHEME}: antumi-visualization: antumi-plugin:`,
  // default-src does not cover base-uri and form-action. The web gateway's policy has these too.
  "object-src 'none'", "base-uri 'none'", "form-action 'none'"
].join('; ')

const page = (name: string) => fileURLToPath(new URL(`./src/renderer/${name}`, import.meta.url))

// Build-only: the dev server injects an inline React Refresh preamble a strict CSP would block. The
// page browsers get has none of its own: its gateway sends one as a header (docs/WEB.md).
export function productionCsp(): Plugin {
  return {
    name: 'antumi-production-csp',
    apply: 'build',
    transformIndexHtml: (_html, context) => context.path === `/${WEB_PAGE}` ? [] : [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: PRODUCTION_CSP },
        injectTo: 'head-prepend'
      }
    ]
  }
}

export default defineConfig({
  main: { build: { minify: 'esbuild', rollupOptions: { external: ['playwright-core', 'bufferutil', 'utf-8-validate'] } } },
  preload: { build: { minify: 'esbuild' } },
  renderer: {
    plugins: [react(), productionCsp(), webBuild(), communityThemePackages()],
    // One stylesheet for every window: components use classes defined beside other pages, and rules of
    // equal weight count on their order, so a sheet per lazy page would leave them unstyled or reordered.
    build: { minify: 'esbuild', cssMinify: true, cssCodeSplit: false, rollupOptions: { input: { index: page('index.html'), web: page(WEB_PAGE) } } }
  }
})
