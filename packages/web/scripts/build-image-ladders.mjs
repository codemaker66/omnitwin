/**
 * WebP and AVIF copies for pages to draw: most far smaller than their sources, the
 * room plans at their own size.
 *
 *   node scripts/build-image-ladders.mjs <repository> [set directory]
 *
 * <repository> is a checkout whose tools/twin-forge has its dependencies
 * installed; sharp is pinned there. With a set's directory, only that set is
 * written. Sources are never modified and remain the files of record. Each
 * output directory gets a provenance.json with the source and variant hashes
 * and every variant's encoding error, measured against the exact Lanczos
 * resample of its source (alpha-premultiplied, the way it is composited).
 *
 * Widths come from the largest box each page draws the image at, measured in
 * Chromium across viewports: 1x, 2x and 3x of that box, never above the
 * source width. `source` keeps the source width for surfaces that need all of
 * it (re-encoded only). `middle` cuts so many source pixels out of the middle of
 * the width first, for a surface that shows no more of the picture than that.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [repository, only] = process.argv.slice(2);
if (!repository) throw new Error('Usage: node build-image-ladders.mjs <repository-with-twin-forge-dependencies> [set directory]');
const sharp = createRequire(path.resolve(repository, 'tools/twin-forge/package.json'))('sharp');
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CRESTS = ['bakers', 'barbers', 'coopers', 'cordiners', 'dyers', 'fleshers', 'gardeners', 'hammermen',
  'maltmen', 'masons', 'skinners', 'tailors', 'weavers', 'wrights'];

const ENCODINGS = {
  // For pictures that never stand beside their source: at the size they are drawn the difference is not seen.
  'quality-86': { options: { quality: 86, alphaQuality: 95, smartSubsample: true, effort: 6 }, label: 'WebP quality 86 (alpha 95), smart chroma subsampling, effort 6' },
  // libwebp's near_lossless preprocessing at level 60, which moves a channel by at most a few levels.
  'near-lossless': { options: { nearLossless: true, quality: 60, effort: 6 }, label: 'WebP near-lossless (libwebp near_lossless 60), effort 6' },
  // Colour is stored at half the size, so the colour of a line's edge is what moves most.
  'quality-96': { options: { quality: 96, smartSubsample: true, effort: 6 }, label: 'WebP quality 96, smart chroma subsampling, effort 6' },
  // Nearer to its source than the WebP copies of quality 80 beside it, at two thirds of their weight.
  'avif-65': { format: 'avif', options: { quality: 65, effort: 6, chromaSubsampling: '4:2:0' }, label: 'AVIF quality 65, chroma at half the size, effort 6' },
};

const SETS = [
  {
    directory: 'public/trades-house-media/assets/crests/ladder',
    purpose: 'Craft quiz crests: the intro rails draw them at most 56 CSS px wide; the result medallion uses the source-width copy.',
    sources: CRESTS.map((crest) => `public/trades-house-media/assets/crests/${crest}.png`),
    widths: [56, 112, 168, 'source'],
    encoding: 'near-lossless',
  },
  {
    directory: 'public/trades-house-media/assets/ladder',
    purpose: 'Craft quiz intro armorial (achievement below 1180 px, arms alone above), drawn at most 216 CSS px wide.',
    sources: ['public/trades-house-media/assets/achievement.png', 'public/trades-house-media/assets/crest-sm.png'],
    widths: [216, 432, 648],
    encoding: 'near-lossless',
  },
  {
    directory: 'public/trades-house-media/assets/leaflet',
    purpose: 'Printable leaflet, two copies of each picture. The small one is what a phone draws first: the A4 sheet stands there at about 0.3 of its size, so about one pixel for each CSS pixel of the picture\'s box fills a 3x screen (the cover has 0.88). The large one is for computers, a closer look and paper: 300 dots an inch at the printed size, or the whole source where that has fewer.',
    sources: [
      ...CRESTS.map((crest) => ({ path: `public/trades-house-media/assets/crests/${crest}.png`, widths: [96, 'source'] })),
      { path: 'public/trades-house-media/assets/crest-sm.png', widths: [96, 288] },
      { path: 'public/trades-house-media/assets/building-gold.png', widths: [160, 480] },
      { path: 'public/trades-house-media/assets/aerial-dome.jpg', widths: [560, 'source'] },
      { path: 'public/trades-house-media/assets/tartan.jpg', widths: [360, 'source'] },
      { path: 'public/trades-house-media/assets/engraving.jpg', widths: [340, 'source'] },
      { path: 'public/trades-house-media/assets/aerial-city.jpg', widths: [340, 960] },
      { path: 'public/trades-house-media/assets/staircase.jpg', widths: [340, 960] },
      { path: 'public/trades-house-media/assets/grand-hall.jpeg', widths: [340, 960] },
      { path: 'public/trades-house-media/assets/saloon.jpg', widths: [160, 480] },
      { path: 'public/trades-house-media/assets/ceremony-stained-glass.jpeg', widths: [160, 480] },
    ],
    encoding: 'quality-86',
  },
  {
    directory: 'src/assets/inventory-style/ladder',
    purpose: 'Inventory illustrations: the list draws them in a box 96 CSS px tall and the featured one in a box at most 360 px tall (object-fit: contain). The lossless full-size WebP beside each PNG stays the widest copy.',
    sources: [
      { path: 'src/assets/inventory-style/chiavari-chair.png', widths: [128, 256, 480, 720] },
      { path: 'src/assets/inventory-style/round-table.png', widths: [288, 576, 1080] },
      { path: 'src/assets/inventory-style/projector.png', widths: [288, 576, 1080] },
    ],
    encoding: 'near-lossless',
  },
  {
    directory: 'public/room-plans/cleaned/ladder',
    purpose: 'Room plans for the hall team: light copies of the cleaned drawings to look at. Each PNG holds a signed statement of its origin (C2PA) and stays the file of record; the signature is over its own bytes, so a copy cannot carry it and repeats the statement as plain metadata. A copy keeps its pixel size, because the page draws a plan at that size where there is room, and so that a zoom or a print is as sharp.',
    sources: ['grand-hall', 'saloon', 'robert-adam-room', 'reception-room', 'south-gallery'].map((room) => `public/room-plans/cleaned/${room}.png`),
    widths: ['source'],
    encoding: 'quality-96',
    repeatsOrigin: true,
  },
  {
    directory: 'public/images/venue/front-door',
    purpose: "The front door's photograph of the Grand Hall, for browsers that read AVIF; the others take the WebP copies in ../ladder. On an upright phone the page draws it at least 62 % of the screen tall, so of its 1535 pixels in width at most the middle 1239 are ever on the screen: the upright copies hold those alone.",
    sources: [
      { path: 'public/images/rooms/supplied/grand-hall.jpeg', widths: [768, 1120, 'source'] },
      { path: 'public/images/rooms/supplied/grand-hall.jpeg', as: 'grand-hall-upright', middle: 1239, widths: [929, 'source'] },
    ],
    encoding: 'avif-65',
  },
];
if (only !== undefined && !SETS.some((set) => set.directory === only)) throw new Error(`No set is written to ${only}.`);

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Premultiplied RGBA error: what differs once the pixel is composited. */
function encodingError(reference, decoded) {
  let squared = 0;
  let max = 0;
  for (let index = 0; index < reference.length; index += 4) {
    const alphaA = reference[index + 3] / 255;
    const alphaB = decoded[index + 3] / 255;
    for (let channel = 0; channel < 4; channel += 1) {
      const a = channel === 3 ? reference[index + 3] : reference[index + channel] * alphaA;
      const b = channel === 3 ? decoded[index + 3] : decoded[index + channel] * alphaB;
      squared += (a - b) ** 2;
      max = Math.max(max, Math.abs(a - b));
    }
  }
  const mse = squared / reference.length;
  return { psnrDb: mse === 0 ? null : Number((10 * Math.log10((255 * 255) / mse)).toFixed(2)), maxChannelError: Math.round(max) };
}

/** What a PNG's C2PA manifest says it was made with: the IPTC digital source type, a CBOR text with its length in the byte before it. */
function digitalSourceType(png, name) {
  const at = png.indexOf('http://cv.iptc.org/newscodes/digitalsourcetype/');
  if (at < 2 || png[at - 2] !== 0x78) throw new Error(`${name} states no digital source type.`);
  return png.toString('utf8', at, at + png[at - 1]);
}

/** The same statement as an XMP packet for a copy. */
const originPacket = (sourceType, sourcePath) => `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/">
<Iptc4xmpExt:DigitalSourceType>${sourceType}</Iptc4xmpExt:DigitalSourceType>
<dc:source>${sourcePath}</dc:source>
<dc:description><rdf:Alt><rdf:li xml:lang="x-default">Display copy of ${sourcePath}, which holds the signed statement of origin (C2PA).</rdf:li></rdf:Alt></dc:description>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="r"?>`;

for (const set of SETS) {
  if (only !== undefined && set.directory !== only) continue;
  const directory = path.join(web, set.directory);
  await fs.mkdir(directory, { recursive: true });
  const encoding = ENCODINGS[set.encoding];
  const images = [];
  for (const entry of set.sources) {
    const source = typeof entry === 'string' ? entry : entry.path;
    const widths = typeof entry === 'string' ? set.widths : entry.widths;
    const input = await fs.readFile(path.join(web, source));
    const metadata = await sharp(input).metadata();
    if (!metadata.width || !metadata.height) throw new Error(`${source} has no dimensions.`);
    const sitePath = `/${source.replace(/^public\//u, '')}`;
    const sourceType = set.repeatsOrigin === true ? digitalSourceType(input, source) : undefined;
    const base = entry.as ?? path.basename(source, path.extname(source));
    const variants = [];
    // Every pixel of the source first. Asked to resize a JPEG, sharp lets the JPEG decoder shrink it by 2, 4 or 8 before
    // the resample; its fastShrinkOnLoad option only makes that rarer.
    const taken = entry.middle ?? metadata.width;
    if (taken > metadata.width || (metadata.width - taken) % 2 !== 0) throw new Error(`The middle ${taken} px of ${source}, ${metadata.width} px wide, are not a whole number of pixels from both its sides.`);
    const cut = { left: (metadata.width - taken) / 2, top: 0, width: taken, height: metadata.height };
    const pixels = await sharp(input).ensureAlpha().extract(cut).raw().toBuffer({ resolveWithObject: true });
    for (const requested of widths) {
      const width = requested === 'source' ? taken : requested;
      if (width > taken) throw new Error(`${source} gives ${taken} px in width; a ${width} px copy would upscale it.`);
      const pipeline = sharp(pixels.data, { raw: pixels.info });
      const resampled = width === taken ? pipeline : pipeline.resize({ width, kernel: 'lanczos3' });
      const reference = await resampled.raw().toBuffer({ resolveWithObject: true });
      const { width: outWidth, height: outHeight } = reference.info;
      const raw = { width: outWidth, height: outHeight, channels: 4 };
      const hasAlpha = metadata.hasAlpha === true;
      const encoder = hasAlpha ? sharp(reference.data, { raw }) : sharp(reference.data, { raw }).removeAlpha();
      if (sourceType !== undefined) encoder.withXmp(originPacket(sourceType, sitePath));
      const format = encoding.format ?? 'webp';
      const bytes = await encoder.toFormat(format, encoding.options).toBuffer();
      const decoded = await sharp(bytes).ensureAlpha().raw().toBuffer();
      const name = `${base}-${outWidth}.${format}`;
      await fs.writeFile(path.join(directory, name), bytes);
      variants.push({
        path: `/${path.posix.join(set.directory.replace(/^public\//u, ''), name)}`,
        width: outWidth, height: outHeight, bytes: bytes.length, sha256: sha256(bytes),
        ...encodingError(reference.data, decoded),
      });
    }
    images.push({
      source: { path: sitePath, width: metadata.width, height: metadata.height, bytes: input.length, sha256: sha256(input), ...(sourceType === undefined ? {} : { digitalSourceType: sourceType }) },
      ...(entry.middle === undefined ? {} : { crop: cut }),
      variants,
    });
  }
  const provenance = {
    schemaVersion: 'venviewer.image-ladder.v1',
    generator: 'packages/web/scripts/build-image-ladders.mjs',
    purpose: set.purpose,
    transformation: {
      tool: `sharp ${sharp.versions.sharp} (libvips ${sharp.versions.vips}, ${encoding.format === 'avif' ? `libheif ${sharp.versions.heif}, libaom ${sharp.versions.aom}` : `libwebp ${sharp.versions.webp}`})`,
      resize: `Lanczos3 with premultiplied alpha; aspect ratio kept; ${images.some((image) => image.crop !== undefined) ? 'cut first where an image names its crop, in pixels of the source' : 'no crop'}; source-width copies are not resampled`,
      encoding: encoding.label,
      ...(set.repeatsOrigin === true ? { origin: "each copy repeats the digital source type that its source's C2PA manifest states, as XMP (Iptc4xmpExt:DigitalSourceType), and names that source; the signed manifest stays with the source" } : {}),
      error: 'psnrDb and maxChannelError compare each decoded copy with the exact resample of its source (premultiplied RGBA; psnrDb is null when identical)',
    },
    images,
  };
  await fs.writeFile(path.join(directory, 'provenance.json'), `${JSON.stringify(provenance, null, 2)}\n`);
  console.log(`${set.directory}: ${images.length} sources, ${images.reduce((n, image) => n + image.variants.length, 0)} copies`);
}
