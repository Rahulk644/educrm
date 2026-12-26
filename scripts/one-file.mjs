// Folds dist/preview into a single HTML file that opens from anywhere, even a double click with no internet.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const folder = 'dist/preview';
let html = readFileSync(`${folder}/preview.html`, 'utf8');
const asset = (name) => readFileSync(`${folder}/assets/${name}`);
const names = readdirSync(`${folder}/assets`);
const css = names.filter((n) => n.endsWith('.css')).map((n) => asset(n).toString()).join('\n')
  .replace(/url\(([^)]*?)([\w.-]+\.woff2)\)/g, (_, __, font) => `url(data:font/woff2;base64,${asset(font).toString('base64')})`);
const js = names.filter((n) => n.endsWith('.js')).map((n) => asset(n).toString()).join('\n').replaceAll('</script', '<\\/script');
html = html.replace(/<link rel="stylesheet"[^>]*>/g, '').replace(/<script type="module"[^>]*><\/script>/g, '')
  .replace('</head>', () => `<style>${css}</style></head>`).replace('</body>', () => `<script type="module">${js}</script></body>`);
writeFileSync('dist/educrm-demo.html', html);
console.log(`dist/educrm-demo.html  ${(html.length / 1024 / 1024).toFixed(2)} MB`);
