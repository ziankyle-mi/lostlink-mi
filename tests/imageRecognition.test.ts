import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  buildScanFromPredictions,
  findBestMatches,
  sampleForegroundColor,
} from '../src/lib/imageRecognition.ts';
import { CAMPUS_BUILDINGS, ITEM_CATEGORIES } from '../src/lib/constants.ts';
import { INITIAL_DEMO_STATE } from '../src/lib/seedData.ts';
import type { Item } from '../src/types.ts';

function makeCanvasPixels(
  width: number,
  height: number,
  bg: [number, number, number],
  fg: [number, number, number]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inCenter = x >= width * 0.25 && x < width * 0.75 && y >= height * 0.25 && y < height * 0.75;
      const [r, g, b] = inCenter ? fg : bg;
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

test('maps ImageNet predictions across all 5 LostLink ITEM_CATEGORIES and flags sensitive items', () => {
  const cases = [
    {
      preds: [{ className: 'wallet, billfold, notecase, pocketbook', probability: 0.68 }],
      rgb: [22, 22, 24] as [number, number, number],
      expectedCat: 'IDs, Cards & Wallets',
      expectedSensitive: true,
    },
    {
      preds: [
        { className: 'envelope', probability: 0.29 },
        { className: 'packet', probability: 0.24 },
      ],
      rgb: [240, 242, 240] as [number, number, number],
      expectedCat: 'IDs, Cards & Wallets',
      expectedSensitive: true,
    },
    {
      preds: [
        { className: 'hand-held computer, hand-held microcomputer', probability: 0.34 },
        { className: 'remote control, remote', probability: 0.25 },
      ],
      rgb: [30, 32, 35] as [number, number, number],
      expectedCat: 'Electronics',
      expectedSensitive: false,
    },
    {
      preds: [
        { className: 'padlock', probability: 0.31 },
        { className: 'bolo tie, bolo, bola tie, bola', probability: 0.22 },
      ],
      rgb: [35, 130, 65] as [number, number, number],
      expectedCat: 'Keys & Lanyards',
      expectedSensitive: false,
    },
    {
      preds: [
        { className: 'water bottle', probability: 0.48 },
        { className: 'cocktail shaker', probability: 0.19 },
      ],
      rgb: [30, 85, 200] as [number, number, number],
      expectedCat: 'Bags & Tumblers',
      expectedSensitive: false,
    },
    {
      preds: [{ className: 'sunglasses, dark glasses, shades', probability: 0.72 }],
      rgb: [20, 20, 20] as [number, number, number],
      expectedCat: 'Eyewear',
      expectedSensitive: false,
    },
  ];

  const covered = new Set<string>();
  for (const c of cases) {
    const pixels = makeCanvasPixels(64, 64, [235, 232, 222], c.rgb);
    const color = sampleForegroundColor(pixels, 64, 64);
    const scan = buildScanFromPredictions(c.preds, color);
    assert.equal(scan.suggestedCategory, c.expectedCat);
    assert.equal(scan.isSensitive, c.expectedSensitive);
    covered.add(scan.suggestedCategory);
  }

  assert.equal(covered.size, ITEM_CATEGORIES.length, 'All 5 campus categories must be covered');
});

test('foreground color sampler ignores light desk border and extracts centered black object', () => {
  const pixels = makeCanvasPixels(112, 112, [242, 238, 228], [18, 18, 20]);
  const sample = sampleForegroundColor(pixels, 112, 112);
  assert.equal(sample.color, 'black');
  assert.equal(sample.prefix, 'Black');
});

test('sub-family disambiguation prevents Laptop scan from matching Wireless Earbuds while matching shielded Wallet without reading images', () => {
  // Wrap every item's images property in a throwing getter to prove findBestMatches never touches photos
  const guardedItems: Item[] = INITIAL_DEMO_STATE.items.map((raw) => {
    const clone = { ...raw };
    Object.defineProperty(clone, 'images', {
      get() {
        throw new Error('Privacy violation: findBestMatches must never read item.images');
      },
    });
    return clone;
  });

  // 1. Laptop scan should match LL-4830 (Silver laptop) and NOT LL-4798 (White earbuds)
  const laptopColor = sampleForegroundColor(
    makeCanvasPixels(64, 64, [245, 245, 245], [160, 165, 172]),
    64,
    64
  );
  const laptopScan = buildScanFromPredictions(
    [{ className: 'laptop, laptop computer', probability: 0.78 }],
    laptopColor
  );
  const laptopMatches = findBestMatches(laptopScan, guardedItems, 'all', 'Admin Lobby');
  assert.ok(laptopMatches.some((m) => m.item.referenceCode === 'LL-4830'));
  assert.ok(!laptopMatches.some((m) => m.item.referenceCode === 'LL-4798'));

  // 2. Black Wallet scan matches shielded LL-4821 (hidePhoto = true) purely via approved text/metadata
  const walletColor = sampleForegroundColor(
    makeCanvasPixels(64, 64, [240, 236, 228], [20, 20, 22]),
    64,
    64
  );
  const walletScan = buildScanFromPredictions(
    [{ className: 'wallet, billfold, notecase, pocketbook', probability: 0.81 }],
    walletColor
  );
  const walletMatches = findBestMatches(walletScan, guardedItems, 'found', 'Library 2F');
  assert.equal(walletMatches[0]?.item.referenceCode, 'LL-4821');
  assert.equal(walletMatches[0]?.item.hidePhoto, true);
  assert.ok((walletMatches[0]?.score ?? 0) >= 85);
});

test('findBestMatches ranks 250+ approved items in under 20ms', () => {
  const bulkItems: Item[] = Array.from({ length: 250 }, (_, i) => ({
    id: `bulk-${i}`,
    referenceCode: `LL-${10000 + i}`,
    type: i % 2 === 0 ? 'found' : 'lost',
    status: 'approved',
    name:
      i === 173
        ? 'Blue Aquaflask insulated water tumbler'
        : `${i % 3 === 0 ? 'Black' : 'Silver'} campus item #${i}`,
    category: ITEM_CATEGORIES[i % ITEM_CATEGORIES.length],
    location: CAMPUS_BUILDINGS[i % CAMPUS_BUILDINGS.length],
    eventDate: '2026-11-28',
    description:
      i === 173
        ? 'Matte blue 32oz stainless water bottle left near the bleachers.'
        : 'Standard campus lost and found listing held for verification.',
    images: [],
    hidePhoto: i % 5 === 0,
    custodyNote: 'LSB Room 102',
    reporterId: 'user-admin',
    createdAt: '2026-11-28T10:00:00Z',
  }));

  const blueSample = sampleForegroundColor(
    makeCanvasPixels(64, 64, [235, 235, 235], [28, 78, 210]),
    64,
    64
  );
  const tumblerScan = buildScanFromPredictions(
    [{ className: 'water bottle', probability: 0.74 }],
    blueSample
  );

  const t0 = performance.now();
  const top = findBestMatches(tumblerScan, bulkItems, 'lost', bulkItems[173].location);
  const elapsedMs = performance.now() - t0;

  assert.equal(top[0]?.item.id, 'bulk-173');
  assert.ok(elapsedMs < 20, `Expected < 20ms for 250 items, took ${elapsedMs.toFixed(2)}ms`);
});
