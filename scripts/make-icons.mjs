// Builds the app icons from the Tos Trade mark. Run: node scripts/make-icons.mjs
// Two sets: the trading app (dark tile, gold mark) and the admin app (gold tile, dark mark),
// so both can sit on one home screen and be told apart.
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const defs = `<defs>
<linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6D27A"/><stop offset="1" stop-color="#C9922B"/></linearGradient>
<linearGradient id="dark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B1F25"/><stop offset="1" stop-color="#0B0D10"/></linearGradient>
</defs>`;
const mark = (fill) => `<rect x="12" y="13" width="40" height="9" rx="2.5" fill="${fill}"/>
<g fill="none" stroke="${fill}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
<path d="M24 36 32 28 40 36"/><path d="M24 46 32 38 40 46" opacity=".7"/><path d="M24 56 32 48 40 56" opacity=".4"/></g>`;

/** radius: corner radius of the tile; scale: how much of the tile the mark fills. */
function svg(theme, radius, scale) {
  const [tile, ink] = theme === 'admin' ? ['url(#gold)', '#0B0D10'] : ['url(#dark)', 'url(#gold)'];
  const shift = (64 - 64 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${defs}<rect width="64" height="64" rx="${radius}" fill="${tile}"/><g transform="translate(${shift} ${shift}) scale(${scale})">${mark(ink)}</g></svg>`;
}

const out = [];
for (const [theme, prefix] of [['app', ''], ['admin', 'admin-']]) {
  out.push([`public/icons/${prefix}icon-192.png`, 192, svg(theme, 14, 1)]);
  out.push([`public/icons/${prefix}icon-512.png`, 512, svg(theme, 14, 1)]);
  // Maskable: full-bleed tile, mark inside the safe zone.
  out.push([`public/icons/${prefix}maskable-192.png`, 192, svg(theme, 0, 0.7)]);
  out.push([`public/icons/${prefix}maskable-512.png`, 512, svg(theme, 0, 0.7)]);
  // iOS rounds the corners itself and shows transparency as black.
  out.push([`public/icons/${prefix}apple-180.png`, 180, svg(theme, 0, 0.86)]);
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/tos-trade.svg', svg('app', 14, 1));
for (const [file, size, source] of out) {
  await sharp(Buffer.from(source), { density: 600 }).resize(size, size).png().toFile(file);
  console.log(file);
}
