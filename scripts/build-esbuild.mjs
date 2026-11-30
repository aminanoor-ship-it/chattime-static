// Builds the static site without Vite: esbuild bundles the app and writes dist/.
// Usage: node scripts/build-esbuild.mjs   (needs esbuild, react, react-dom, lucide-react, @fontsource/inter)
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, 'assets'), { recursive: true });

const alias = {};
// Use the bundled hash router unless the real react-router-dom is installed.
if (!existsSync(path.join(root, 'node_modules', 'react-router-dom'))) alias['react-router-dom'] = path.join(root, 'shims', 'react-router-dom.jsx');

if (!existsSync(path.join(root, 'node_modules', 'lucide-react', 'dist', 'esm', 'icons', 'index.js'))) alias['lucide-react'] = path.join(root, 'shims', 'lucide-react.js');

const result = await build({
  entryPoints: [path.join(root, 'src', 'main.jsx')],
  bundle: true, minify: true, format: 'iife', target: ['es2020'], sourcemap: false,
  outdir: path.join(out, 'assets'), entryNames: 'app-[hash]', assetNames: '[name]-[hash]',
  loader: { '.jsx': 'jsx', '.woff': 'file', '.woff2': 'file', '.svg': 'file', '.png': 'file' },
  jsx: 'automatic', alias, logLevel: 'info', metafile: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter) : [],
});

const files = Object.keys(result.metafile.outputs).map((file) => path.basename(file));
const js = files.find((file) => file.endsWith('.js'));
const css = files.find((file) => file.endsWith('.css'));

let html = readFileSync(path.join(root, 'index.html'), 'utf8');
html = html.replace(/<script type="module" src="\/src\/main.jsx"><\/script>/, `<script defer src="./assets/${js}"></script>`);
if (css) html = html.replace('</head>', `    <link rel="stylesheet" href="./assets/${css}" />\n  </head>`);
writeFileSync(path.join(out, 'index.html'), html);
writeFileSync(path.join(out, 'error.html'), html.replace('</head>', '    <script>location.replace(location.pathname.replace(/[^/]*$/, ""))</script>\n  </head>'));
if (existsSync(path.join(root, 'public'))) cpSync(path.join(root, 'public'), out, { recursive: true });
console.log('Built', readdirSync(path.join(out, 'assets')).length, 'assets into', out);
