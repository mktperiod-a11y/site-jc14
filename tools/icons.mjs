// Favicon set, all derived from the single vector source.
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

function ico(pngs) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const dir = pngs.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size, 0);
    e.writeUInt8(size, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([head, ...dir, ...pngs.map((p) => p.data)]);
}

export async function makeIcons(source, outDir) {
  const svg = readFileSync(source);
  const png = (size) => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer();
  const small = await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(size) })));
  writeFileSync(join(outDir, 'favicon.ico'), ico(small));
  writeFileSync(join(outDir, 'favicon-192.png'), await png(192));
  writeFileSync(join(outDir, 'apple-touch-icon.png'), await png(180));
  copyFileSync(source, join(outDir, 'favicon.svg'));
}
