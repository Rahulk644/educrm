import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
};

/** Reads the built screens into memory once. Nothing is looked up by a path from a request, so nothing else can be reached. */
export function staticFiles(folder: string, page: string, headers: Record<string, string>) {
  const files = new Map<string, { body: Uint8Array<ArrayBuffer>; type: string }>();
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(`/${relative(folder, path).replaceAll('\\', '/')}`, { body: new Uint8Array(readFileSync(path)), type: TYPES[extname(path)] ?? 'application/octet-stream' });
  }
  const index = files.get(`/${page}`);
  if (!index) throw new Error(`${folder} has no ${page}. Run "npm run build" first.`);
  return (path: string) => {
    const file = files.get(path);
    return new Response((file ?? index).body, {
      headers: { ...headers, 'content-type': (file ?? index).type, 'cache-control': file && path !== `/${page}` ? 'public, max-age=31536000, immutable' : 'no-cache' },
    });
  };
}
