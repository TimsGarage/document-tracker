// Copies pdf.js font/CMap data from node_modules into static/ so the built
// app can serve it. Required for text extraction (getTextContent) and correct
// rendering of PDFs that use standard fonts or CMaps — without
// standardFontDataUrl/cMapUrl pdf.js fails silently in the browser.
// Runs via npm predev/prebuild; the output is git-ignored.
import { cpSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'static', 'pdfjs');
mkdirSync(target, { recursive: true });
for (const dir of ['standard_fonts', 'cmaps']) {
  cpSync(join(root, 'node_modules', 'pdfjs-dist', dir), join(target, dir), { recursive: true });
}
console.log('pdf.js font assets copied to static/pdfjs/');
