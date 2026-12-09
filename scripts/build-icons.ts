// Nightly build: download every icon from game-icons.net, then write the SVGs, PNGs, the icon font and the
// CLIP image embeddings that the site uses for search by meaning. Everything lands in web/public so the
// Angular build copies it into the site.
//
//   node scripts/build-icons.ts            full build
//   SKIP_CLIP=1 node scripts/build-icons.ts  skip the embeddings (quick local runs)
//   OFFLINE=1 node scripts/build-icons.ts    reuse temp/icons.zip instead of downloading it
//   CLIP_MODEL_DIR=<dir> ...                 load the CLIP model from <dir>/Xenova/clip-vit-base-patch32
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { SVGIcons2SVGFontStream } from 'svgicons2svgfont';
import svg2ttf from 'svg2ttf';
import ttf2eot from 'ttf2eot';
import ttf2woff from 'ttf2woff';
import wawoff2 from 'wawoff2';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'web', 'public');
const TEMP = path.join(ROOT, 'temp');
const CACHE = path.join(ROOT, 'cache');

const ZIP_URL = 'https://game-icons.net/archives/svg/zip/000000/transparent/game-icons.net.svg.zip';
const FONT_NAME = 'game-icons';
// the old font started here, so keep it
const START_CODEPOINT = 0xf0000;
const PNG_SIZE = 512;

export const CLIP_MODEL = 'Xenova/clip-vit-base-patch32';
export const DIM = 512;

export interface Icon {
  /** CSS class suffix and file name, e.g. `anchor` or `anchor-2` when two authors drew an anchor */
  id: string;
  /** name the icon has on game-icons.net */
  name: string;
  author: string;
  /** set when the icon has its own tile size folder on game-icons.net (everything is `1x1` today) */
  size: string;
  codepoint: number;
}

interface Source extends Icon { svg: Buffer; hash: string }

function log(msg: string) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

async function getZip(): Promise<Uint8Array> {
  fs.mkdirSync(TEMP, { recursive: true });
  const file = path.join(TEMP, 'icons.zip');
  if (process.env.OFFLINE === '1' && fs.existsSync(file)) return fs.readFileSync(file);
  log(`downloading ${ZIP_URL}`);
  const res = await fetch(ZIP_URL);
  if (!res.ok) throw new Error(`couldn't download the icons: ${res.status} ${res.statusText}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  fs.writeFileSync(file, buf);
  return buf;
}

/** Turn the zip into a list of icons. Names that two authors share get `-2`, `-3` in zip order, like the old build. */
function readIcons(zip: Uint8Array): { icons: Source[]; license: string } {
  const files = unzipSync(zip);
  const seen = new Map<string, number>();
  const icons: Source[] = [];
  let license = '';
  for (const [entry, data] of Object.entries(files)) {
    if (entry.endsWith('license.txt')) license = new TextDecoder().decode(data);
    if (!entry.endsWith('.svg')) continue;
    // icons/000000/transparent/1x1/<author>/<name>.svg
    const parts = entry.split('/');
    const name = path.basename(entry, '.svg');
    const author = parts.at(-2) ?? 'unknown';
    const size = parts.at(-3) ?? '1x1';
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    const id = count === 1 ? name : `${name}-${count}`;
    const svg = Buffer.from(data);
    icons.push({ id, name, author, size, codepoint: 0, svg, hash: createHash('sha1').update(svg).digest('hex') });
  }
  icons.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  icons.forEach((icon, i) => (icon.codepoint = START_CODEPOINT + i));
  return { icons, license };
}

function resetDir(dir: string) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

async function writeFiles(icons: Source[]) {
  resetDir(path.join(OUT, 'svg'));
  resetDir(path.join(OUT, 'png'));
  await pool(icons, 16, async (icon) => {
    fs.writeFileSync(path.join(OUT, 'svg', `${icon.id}.svg`), icon.svg);
    const png = await sharp(icon.svg, { density: 144 }).resize(PNG_SIZE, PNG_SIZE).png({ compressionLevel: 9 }).toBuffer();
    fs.writeFileSync(path.join(OUT, 'png', `${icon.id}.png`), png);
  });
  log(`wrote ${icons.length} SVGs and PNGs`);
}

async function buildFont(icons: Source[]) {
  const svgFont = await new Promise<string>((resolve, reject) => {
    let out = "";
    const stream = new SVGIcons2SVGFontStream({ fontName: FONT_NAME, normalize: true, fontHeight: 1000, centerHorizontally: true });
    stream.on("data", (c: Buffer | string) => (out += c.toString())).on("end", () => resolve(out)).on('error', reject);
    for (const icon of icons) {
      const glyph = Readable.from([icon.svg]) as Readable & { metadata: { name: string; unicode: string[] } };
      glyph.metadata = { name: icon.id, unicode: [String.fromCodePoint(icon.codepoint)] };
      stream.write(glyph);
    }
    stream.end();
  });
  const ttf = Buffer.from(svg2ttf(svgFont, { ts: 0 }).buffer);
  const woff = Buffer.from(ttf2woff(new Uint8Array(ttf)).buffer);
  const eot = Buffer.from(ttf2eot(new Uint8Array(ttf)).buffer);
  const woff2 = Buffer.from(await wawoff2.compress(ttf));

  const dir = path.join(OUT, 'css');
  resetDir(dir);
  fs.writeFileSync(path.join(dir, `${FONT_NAME}.svg`), svgFont);
  fs.writeFileSync(path.join(dir, `${FONT_NAME}.ttf`), ttf);
  fs.writeFileSync(path.join(dir, `${FONT_NAME}.woff`), woff);
  fs.writeFileSync(path.join(dir, `${FONT_NAME}.woff2`), woff2);
  fs.writeFileSync(path.join(dir, `${FONT_NAME}.eot`), eot);

  const v = createHash('md5').update(ttf).digest('hex').slice(0, 12);
  const css = [
    '@font-face {',
    `\tfont-family: "${FONT_NAME}";`,
    `\tsrc: url("${FONT_NAME}.eot?${v}#iefix") format("embedded-opentype"),`,
    `\t\turl("${FONT_NAME}.woff2?${v}") format("woff2"),`,
    `\t\turl("${FONT_NAME}.woff?${v}") format("woff"),`,
    `\t\turl("${FONT_NAME}.ttf?${v}") format("truetype");`,
    '\tfont-display: block;',
    '}',
    '',
    '.game-icon {',
    '\tline-height: 1;',
    '}',
    '',
    '.game-icon:before {',
    `\tfont-family: ${FONT_NAME} !important;`,
    '\tfont-style: normal;',
    '\tfont-weight: normal !important;',
    '\tvertical-align: top;',
    '}',
    '',
    ...icons.map((i) => `.game-icon-${i.id}:before {\n\tcontent: "\\${i.codepoint.toString(16)}";\n}`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, `${FONT_NAME}.css`), css);
  log(`wrote the font (${(woff2.length / 1024).toFixed(0)} KB woff2)`);
}

// ---------------------------------------------------------------------------------------------------------
// CLIP. Icons are black on transparent, so they are put on white and fit into 224x224, the same way the
// asset library does it. Vectors are cached by SVG hash so nightly runs only embed new or changed icons.

const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];
const SIZE = 224;
const BATCH = 32;

function normalize(v: Float32Array): Float32Array {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / s;
  return out;
}

async function prep(svg: Buffer): Promise<Buffer> {
  return sharp(svg, { density: 72 })
    .resize(SIZE - 24, SIZE - 24)
    .extend({ top: 12, bottom: 12, left: 12, right: 12, background: { r: 255, g: 255, b: 255, alpha: 1 } })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .removeAlpha()
    .raw()
    .toBuffer();
}

async function buildEmbeddings(icons: Source[]) {
  const cacheFile = path.join(CACHE, `clip-${CLIP_MODEL.replace(/\W+/g, '_')}.json`);
  fs.mkdirSync(CACHE, { recursive: true });
  const cache: Record<string, string> = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
  const todo = icons.filter((i) => !cache[i.hash]);
  log(`CLIP: ${icons.length - todo.length} cached, ${todo.length} to embed`);

  if (todo.length) {
    const t = await import('@huggingface/transformers');
    t.env.cacheDir = path.join(CACHE, 'models');
    // a folder holding <model id>/config.json, onnx/... (e.g. the asset library's data/models) skips the download
    if (process.env.CLIP_MODEL_DIR) {
      t.env.localModelPath = path.resolve(process.env.CLIP_MODEL_DIR) + '/';
      t.env.allowRemoteModels = false;
    }
    const model = await t.CLIPVisionModelWithProjection.from_pretrained(CLIP_MODEL, { dtype: 'fp32', device: 'cpu' });
    const plane = SIZE * SIZE;
    const started = Date.now();
    for (let start = 0; start < todo.length; start += BATCH) {
      const chunk = todo.slice(start, start + BATCH);
      const crops = await Promise.all(chunk.map((i) => prep(i.svg)));
      const data = new Float32Array(chunk.length * 3 * plane);
      crops.forEach((c, b) => {
        const base = b * 3 * plane;
        for (let i = 0; i < plane; i++) {
          for (let ch = 0; ch < 3; ch++) data[base + ch * plane + i] = (c[i * 3 + ch] / 255 - MEAN[ch]) / STD[ch];
        }
      });
      const { image_embeds } = await model({ pixel_values: new t.Tensor('float32', data, [chunk.length, 3, SIZE, SIZE]) });
      const flat = image_embeds.data as Float32Array;
      chunk.forEach((icon, b) => (cache[icon.hash] = Buffer.from(normalize(flat.slice(b * DIM, (b + 1) * DIM)).buffer).toString('base64')));
      const done = Math.min(start + BATCH, todo.length);
      if (done % (BATCH * 10) === 0 || done === todo.length) {
        log(`CLIP: ${done}/${todo.length} (${(done / ((Date.now() - started) / 1000)).toFixed(1)}/s)`);
        fs.writeFileSync(cacheFile, JSON.stringify(cache));
      }
    }
    await model.dispose?.();
  }

  // drop icons that are gone so the cache doesn't grow forever
  const live = new Set(icons.map((i) => i.hash));
  for (const k of Object.keys(cache)) if (!live.has(k)) delete cache[k];
  fs.writeFileSync(cacheFile, JSON.stringify(cache));

  // embeddings.bin: Float32 scale per icon, then Int8 x DIM per icon, in icons.json order
  const n = icons.length;
  const out = Buffer.alloc(n * 4 + n * DIM);
  icons.forEach((icon, row) => {
    const v = new Float32Array(new Uint8Array(Buffer.from(cache[icon.hash], 'base64')).buffer);
    let m = 0;
    for (let i = 0; i < DIM; i++) m = Math.max(m, Math.abs(v[i]));
    const scale = m / 127 || 1;
    out.writeFloatLE(scale, row * 4);
    for (let i = 0; i < DIM; i++) out.writeInt8(Math.max(-127, Math.min(127, Math.round(v[i] / scale))), n * 4 + row * DIM + i);
  });
  fs.writeFileSync(path.join(OUT, 'data', 'embeddings.bin'), out);
  log(`wrote embeddings.bin (${(out.length / 1024 / 1024).toFixed(1)} MB)`);
}

async function main() {
  const { icons, license } = readIcons(await getZip());
  log(`found ${icons.length} icons by ${new Set(icons.map((i) => i.author)).size} authors`);
  resetDir(path.join(OUT, 'data'));

  await writeFiles(icons);
  await buildFont(icons);
  const clip = process.env.SKIP_CLIP !== '1';
  if (clip) await buildEmbeddings(icons);

  const meta = {
    builtAt: new Date().toISOString(),
    model: clip ? CLIP_MODEL : null,
    dim: DIM,
    icons: icons.map(({ id, name, author, size, codepoint }) => ({ id, name, author, size, codepoint })),
  };
  fs.writeFileSync(path.join(OUT, 'data', 'icons.json'), JSON.stringify(meta));
  if (license) fs.writeFileSync(path.join(OUT, 'data', 'license.txt'), license);
  log('done');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
