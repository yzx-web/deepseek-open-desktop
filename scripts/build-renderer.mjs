import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const { OPEN_MODELS, LLAMA_RELEASE } = require(path.join(root, 'lib', 'catalog.js'));

const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle vendor libraries into local IIFE script (offline-capable inside Electron)
await esbuild.build({
  entryPoints: [path.join(root, 'scripts', 'vendor-entry.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['chrome130'],
  outfile: path.join(distDir, 'vendor.js'),
  legalComments: 'none'
});

// Copy KaTeX CSS and fonts for offline local math rendering
fs.copyFileSync(path.join(root, 'node_modules', 'katex', 'dist', 'katex.min.css'), path.join(distDir, 'katex.min.css'));
const fontsSrc = path.join(root, 'node_modules', 'katex', 'dist', 'fonts');
const fontsDst = path.join(distDir, 'fonts');
fs.rmSync(fontsDst, { recursive: true, force: true });
fs.cpSync(fontsSrc, fontsDst, { recursive: true });

const srcDir = path.join(root, 'src', 'renderer');
const readSrc = (name) => fs.readFileSync(path.join(srcDir, name), 'utf8');

const appJs = [
  '// ===== icons.js =====', readSrc('icons.js'),
  '// ===== markdown.js =====', readSrc('markdown.js'),
  '// ===== transports.js =====', readSrc('transports.js'),
  '// ===== app-core.js =====', readSrc('app-core.js'),
  '// ===== hub.js =====', readSrc('hub.js')
].join('\n\n');

const catalogJs = `window.DS_CATALOG = ${JSON.stringify({ OPEN_MODELS, LLAMA_RELEASE })};\n`;

fs.writeFileSync(path.join(distDir, 'styles.css'), readSrc('styles.css'));
fs.writeFileSync(path.join(distDir, 'app.js'), appJs);
fs.writeFileSync(path.join(distDir, 'catalog.js'), catalogJs);

const tpl = readSrc('template.html');

// Electron desktop HTML (local scripts only, strict CSP)
const electronCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'"
].join('; ');

const electronHtml = tpl
  .replace('__CSP__', electronCsp)
  .replace('<!--VENDOR_HEAD-->', '<link rel="stylesheet" href="katex.min.css">')
  .replace('<!--APP_STYLE_LINK-->', '<link rel="stylesheet" href="styles.css">')
  .replace('<!--APP_SCRIPTS-->', '<script src="catalog.js"></script>\n  <script src="vendor.js"></script>\n  <script src="app.js"></script>');
fs.writeFileSync(path.join(distDir, 'index.html'), electronHtml);

// Standalone HTML website (self-contained CSS and app JS; vendor libs from jsDelivr per html skill)
const outWebDir = path.join(root, 'web-build');
fs.mkdirSync(outWebDir, { recursive: true });

const webCsp = [
  "default-src *",
  "script-src 'unsafe-inline' 'unsafe-eval' https://fastly.jsdelivr.net https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fastly.jsdelivr.net https://cdn.jsdelivr.net",
  "img-src * data: blob:",
  "font-src * data:",
  "connect-src * http: https: ws: wss:",
  "object-src 'none'",
  "base-uri 'self'"
].join('; ');

const webVendorHead = [
  '<link rel="stylesheet" href="https://fastly.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css">',
  '<script src="https://fastly.jsdelivr.net/npm/marked@15.0.12/marked.min.js"></script>',
  '<script src="https://fastly.jsdelivr.net/npm/dompurify@3.2.6/purify.min.js"></script>',
  '<script src="https://fastly.jsdelivr.net/npm/highlight.js@11.11.1/highlight.min.js"></script>',
  '<script src="https://fastly.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.js"></script>'
].join('\n  ');

const safeInlineJs = (s) => s.replace(/<\/script/gi, '<\\/script');

const webHtml = tpl
  .replace('__CSP__', webCsp)
  .replace('<!--VENDOR_HEAD-->', webVendorHead)
  .replace('<!--APP_STYLE_LINK-->', () => `<style>\n${readSrc('styles.css')}\n</style>`)
  .replace('<!--APP_SCRIPTS-->', () => `<script>\n${safeInlineJs(catalogJs)}\n${safeInlineJs(appJs)}\n</script>`);

const webOutPath = path.join(outWebDir, 'deepseek-open-chat.html');
fs.writeFileSync(webOutPath, webHtml);

console.log('Built Electron renderer -> dist/');
console.log('Built standalone HTML ->', webOutPath, `(${ (fs.statSync(webOutPath).size / 1024).toFixed(1) } KB)`);
