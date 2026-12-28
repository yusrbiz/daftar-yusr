// بناء ملفات الواجهة إلى مجلد www (يُنسخ داخل تطبيق أندرويد)
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync } from 'node:fs';

const out = 'www';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/fonts`, { recursive: true });
mkdirSync(`${out}/vendor`, { recursive: true });

await build({
  entryPoints: { app: 'src/main.js' },
  bundle: true,
  format: 'esm',
  splitting: true,
  outdir: out,
  minify: true,
  sourcemap: false,
  target: ['chrome80'],
  legalComments: 'none',
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
});
// عامل قراءة ملفات Excel: ملف مستقل يعمل خارج الواجهة
await build({ entryPoints: ['src/core/sheetworker.js'], bundle: true, format: 'iife', outfile: `${out}/vendor/sheet.worker.js`, minify: true, target: ['chrome80'], legalComments: 'none', logLevel: 'warning' });
await build({ entryPoints: { app: 'src/ui/styles.css' }, bundle: true, outdir: out, minify: true, external: ['./fonts/*'], logLevel: 'warning', loader: { '.woff2': 'file', '.png': 'dataurl', '.svg': 'dataurl' } });

copyFileSync('index.html', `${out}/index.html`);
for (const f of readdirSync('node_modules/@fontsource/cairo/files')) {
  if (/^cairo-(arabic|latin|latin-ext)-(400|600|700|800)-normal\.woff2$/.test(f)) copyFileSync(`node_modules/@fontsource/cairo/files/${f}`, `${out}/fonts/${f}`);
}
copyFileSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', `${out}/vendor/pdf.worker.min.mjs`);
cpSync('node_modules/pdfjs-dist/standard_fonts', `${out}/vendor/standard_fonts`, { recursive: true });
if (existsSync('assets/icon.png')) copyFileSync('assets/icon.png', `${out}/icon.png`);
console.log('built');
