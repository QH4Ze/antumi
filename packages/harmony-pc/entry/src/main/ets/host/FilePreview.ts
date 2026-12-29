// The renderer names a file as antumi-preview://<host>/<escaped path>, the scheme desktop main
// serves (packages/desktop/src/shared/file-preview.ts). There is one backend here, so its files are
// read whichever of the two forms names it: `local`, or a server's destination in hex. These rules are plain TypeScript so the same code runs in the HAP and in vitest.

export const PREVIEW_SCHEME = 'antumi-preview';

const ORIGIN = /^antumi-preview:\/\/(?:local|ssh(?:\.x[0-9a-f]+)+)(?=\/|$)/;

export interface PreviewHeader {
  headerKey: string;
  headerValue: string;
}

export function isPreviewUrl(url: string): boolean {
  return ORIGIN.test(url);
}

// The query and fragment are cut before decoding: a ? inside a file name arrives escaped, so only
// real markers are removed here.
export function filePreviewPath(url: string): string | null {
  const origin = ORIGIN.exec(url);
  if (origin === null) return null;
  let path = url.slice(origin[0].length);
  const cut = path.search(/[?#]/);
  if (cut !== -1) path = path.slice(0, cut);
  try {
    path = decodeURIComponent(path);
  } catch (error) {
    // A stray % is part of the name.
  }
  return path.startsWith('/') ? path : null;
}

// The bare type: ArkWeb takes one with a charset for a type it does not know, and shows a page as text.
export function previewMimeType(path: string): string {
  const dot = path.lastIndexOf('.');
  const extension = dot === -1 ? '' : path.slice(dot + 1).toLowerCase();
  switch (extension) {
    case 'html':
    case 'htm':
      return 'text/html';
    case 'svg':
      return 'image/svg+xml';
    case 'css':
      return 'text/css';
    case 'js':
    case 'mjs':
      return 'text/javascript';
    case 'json':
      return 'application/json';
    case 'txt':
      return 'text/plain';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'ico':
      return 'image/x-icon';
    case 'avif':
      return 'image/avif';
    case 'bmp':
      return 'image/bmp';
    case 'woff':
      return 'font/woff';
    case 'woff2':
      return 'font/woff2';
    case 'ttf':
      return 'font/ttf';
    case 'otf':
      return 'font/otf';
    default:
      return 'application/octet-stream';
  }
}

// '' leaves the encoding to the format, as SVG and JSON name their own.
export function previewEncoding(mimeType: string): string {
  return mimeType.startsWith('text/') ? 'utf-8' : '';
}

// The page may style itself and run its own scripts, but reach nothing else: no network, no other
// frames, no forms. Same policy as desktop main's preview protocol.
const PREVIEW_CSP = "default-src 'none'; style-src antumi-preview: 'unsafe-inline'; " +
  "img-src antumi-preview: data: blob:; font-src antumi-preview: data:; " +
  "script-src antumi-preview: 'unsafe-inline'; media-src antumi-preview: data: blob:; " +
  "connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

export function previewHeaders(): PreviewHeader[] {
  return [
    { headerKey: 'Cache-Control', headerValue: 'no-store' },
    { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' },
    { headerKey: 'Content-Security-Policy', headerValue: PREVIEW_CSP }
  ];
}
