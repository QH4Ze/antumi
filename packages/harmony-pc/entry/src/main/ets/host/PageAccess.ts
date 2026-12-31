// What the shell's own page may load, and which address may call the native bridge. Plain TypeScript
// so the same rules run in the HAP and in vitest (ArkTS also refuses the untyped literals below).
import { isPreviewUrl } from './FilePreview';

// The page stays on the host's origin and its frames show previews only: a preview runs scripts an
// agent wrote, and a frame that could go elsewhere would carry out what they read.
export function pageMayLoad(url: string, isMainFrame: boolean, origin: string): boolean {
  if (url === 'about:blank') return true;
  if (origin !== '' && (url === origin || url.startsWith(`${origin}/`))) return true;
  return !isMainFrame && isPreviewUrl(url);
}

// The proxy reaches every frame of the Web unless told which addresses may call it.
export function bridgePermission(webPort: number): string {
  return JSON.stringify({
    javascriptProxyPermission: {
      urlPermissionList: [{ scheme: 'http', host: '127.0.0.1', port: String(webPort), path: '' }]
    }
  });
}
