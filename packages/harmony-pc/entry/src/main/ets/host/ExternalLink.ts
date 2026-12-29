// What window.open from a reply may hand to another app: a web page, or the user's own Obsidian
// vault. This is exactly the desktop app's window-open policy; nothing else may start an app.
export function externalUrlAllowed(url: string): boolean {
  return /^https?:\/\//i.test(url) || /^obsidian:/i.test(url);
}

// Frame loads the main shell WebView allows: only its own loopback origin, about:blank, and
// antumi-preview:// inside subframes. Any other navigation is blocked.
export function shellWebLoadAllowed(url: string, webOrigin: string, isMainFrame: boolean): boolean {
  if (url === 'about:blank') return true;
  if (webOrigin !== '' && (url === webOrigin || url.startsWith(`${webOrigin}/`) || url.startsWith(`${webOrigin}?`) || url.startsWith(`${webOrigin}#`))) {
    return true;
  }
  return !isMainFrame && url.startsWith('antumi-preview://');
}

// ArkWeb javaScriptProxy permission policy: bind the native bridge strictly to the loopback page port.
export function nativeProxyPermission(port: number): string {
  return `{"javascriptProxyPermission":{"urlPermissionList":[{"scheme":"http","host":"127.0.0.1","port":"${Math.trunc(port)}","path":""}]}}`;
}
