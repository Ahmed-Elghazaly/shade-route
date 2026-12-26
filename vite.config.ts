import { readFileSync } from 'node:fs';

import { defineConfig, type Plugin } from 'vite';

/**
 * Production pages declare what they may load: only their own files, plus the
 * Overpass API for people who download their own area. The demo build for a
 * sandboxed preview frame leaves this out, because the host frame sets its own
 * policy (which blocks all outside requests).
 */
function csp(): Plugin {
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "worker-src 'self'",
    "connect-src 'self' https://overpass-api.de",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html.replace(
          '<meta charset="utf-8" />',
          `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
        ),
    },
  };
}

/**
 * For the demo in Claude's page viewer only: the viewer reloads open pages
 * when a new version is published, and this snippet (from the viewer's own
 * guidance) puts back what was typed into the form.
 */
function restoreFields(): Plugin {
  const snippet = readFileSync(new URL('./scripts/restore-fields.html', import.meta.url), 'utf8').trim();
  return {
    name: 'restore-fields',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('</body>', `${snippet}\n  </body>`),
  };
}

export default defineConfig(({ mode }) => ({
  // Relative base so the same build works at a domain root, under a GitHub
  // Pages sub-path, or inside a sandboxed preview frame.
  base: './',
  json: { stringify: true },
  plugins: mode === 'demo' ? [restoreFields()] : [csp()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: mode !== 'demo',
    // The bundled area (buildings and walking network) ships as JSON.
    chunkSizeWarningLimit: 1200,
  },
}));
