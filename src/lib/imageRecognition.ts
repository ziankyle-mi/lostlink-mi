import { ITEM_CATEGORIES } from './constants.ts';
import type { Item, ItemType } from '../types.ts';

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export type ObjectFamily =
  | 'wallet'
  | 'id-card'
  | 'document'
  | 'phone'
  | 'laptop'
  | 'audio'
  | 'calculator'
  | 'charger'
  | 'watch'
  | 'accessory'
  | 'keys'
  | 'lanyard'
  | 'bag'
  | 'tumbler'
  | 'glasses'
  | 'other';

export interface RawPrediction {
  className: string;
  probability: number;
}

export interface ColorSample {
  color: string | null;
  prefix: string | null;
  swatchHex: string | null;
  aliases: string[];
}

export interface ItemScanResult {
  suggestedCategory: ItemCategory;
  secondaryCategory: ItemCategory | null;
  objectFamily: ObjectFamily;
  suggestedName: string;
  detectedLabel: string;
  color: string | null;
  colorSwatch: string | null;
  colorAliases: string[];
  keywords: string[];
  confidence: number;
  isSensitive: boolean;
  previewUrl: string;
}

export interface ItemMatch {
  item: Item;
  score: number;
  reasons: string[];
}

export interface FindBestMatchesOptions {
  targetType?: ItemType | 'all';
  location?: string;
  locationConfirmed?: boolean;
  draftText?: string;
  limit?: number;
  threshold?: number;
}

interface SynsetRule {
  match: string[];
  category: ItemCategory;
  family: ObjectFamily;
  label: string;
  noun: string;
  keywords: string[];
  sensitive?: boolean;
  weight?: number;
}

interface ColorBucketDef {
  color: string;
  prefix: string;
  swatchHex: string;
  aliases: string[];
  conflicts: string[];
}

const SCAN_SIZE = 224;
const PREVIEW_SIZE = 64;
const DEFAULT_THRESHOLD = 45;

const COLOR_BUCKETS: Record<string, ColorBucketDef> = {
  black: {
    color: 'black',
    prefix: 'Black',
    swatchHex: '#1c1c1c',
    aliases: ['black', 'charcoal', 'onyx', 'obsidian', 'ebony'],
    conflicts: ['white', 'silver', 'yellow', 'pink'],
  },
  white: {
    color: 'white',
    prefix: 'White',
    swatchHex: '#f3f4f0',
    aliases: ['white', 'ivory', 'cream', 'pearl', 'clear'],
    conflicts: ['black', 'navy', 'maroon'],
  },
  silver: {
    color: 'silver',
    prefix: 'Silver',
    swatchHex: '#9ca3af',
    aliases: ['silver', 'gray', 'grey', 'metallic', 'stainless', 'aluminum', 'chrome', 'titanium'],
    conflicts: ['red', 'yellow', 'pink', 'green'],
  },
  blue: {
    color: 'blue',
    prefix: 'Blue',
    swatchHex: '#1d4ed8',
    aliases: ['blue', 'navy', 'cobalt', 'cyan', 'sky', 'denim', 'indigo', 'aqua'],
    conflicts: ['red', 'orange', 'yellow', 'brown'],
  },
  green: {
    color: 'green',
    prefix: 'Green',
    swatchHex: '#1f6b3a',
    aliases: ['green', 'olive', 'mint', 'sage', 'forest', 'emerald', 'teal', 'lime'],
    conflicts: ['red', 'pink', 'purple'],
  },
  red: {
    color: 'red',
    prefix: 'Red',
    swatchHex: '#b91c1c',
    aliases: ['red', 'maroon', 'crimson', 'burgundy', 'scarlet', 'wine'],
    conflicts: ['green', 'blue', 'white'],
  },
  brown: {
    color: 'brown',
    prefix: 'Brown',
    swatchHex: '#7c4a2d',
    aliases: ['brown', 'leather', 'tan', 'beige', 'khaki', 'camel', 'bronze', 'coffee'],
    conflicts: ['blue', 'pink', 'purple', 'white'],
  },
  yellow: {
    color: 'yellow',
    prefix: 'Gold',
    swatchHex: '#ca8a04',
    aliases: ['yellow', 'gold', 'golden', 'brass', 'mustard', 'amber'],
    conflicts: ['black', 'blue', 'purple'],
  },
  orange: {
    color: 'orange',
    prefix: 'Orange',
    swatchHex: '#ea580c',
    aliases: ['orange', 'coral', 'peach', 'copper', 'rust'],
    conflicts: ['blue', 'green', 'purple'],
  },
  purple: {
    color: 'purple',
    prefix: 'Purple',
    swatchHex: '#7e22ce',
    aliases: ['purple', 'violet', 'lavender', 'lilac', 'plum'],
    conflicts: ['yellow', 'green', 'orange'],
  },
  pink: {
    color: 'pink',
    prefix: 'Pink',
    swatchHex: '#db2777',
    aliases: ['pink', 'rose', 'magenta', 'blush', 'fuchsia'],
    conflicts: ['green', 'brown', 'black'],
  },
};

// Maps ImageNet-1000 synset strings (including proxy classes for keys, lanyards, IDs, tumblers, calculators, and earbuds)
// to LostLink's 5 campus categories.
const SYNSET_RULES: SynsetRule[] = [
  // 1. IDs, Cards & Wallets
  {
    match: ['wallet', 'billfold', 'notecase', 'pocketbook'],
    category: 'IDs, Cards & Wallets',
    family: 'wallet',
    label: 'Wallet',
    noun: 'Wallet',
    keywords: ['wallet', 'bifold', 'billfold', 'leather', 'cardholder', 'cards'],
    sensitive: true,
    weight: 1.25,
  },
  {
    match: ['purse'],
    category: 'IDs, Cards & Wallets',
    family: 'wallet',
    label: 'Coin Purse / Pouch',
    noun: 'Purse',
    keywords: ['purse', 'wallet', 'pouch', 'clutch', 'coin', 'cardholder'],
    sensitive: true,
  },
  {
    match: ['envelope', 'packet'],
    category: 'IDs, Cards & Wallets',
    family: 'id-card',
    label: 'ID Card / Sleeve',
    noun: 'ID Card',
    keywords: ['id', 'card', 'rfid', 'student', 'badge', 'holder', 'sleeve', 'pass'],
    sensitive: true,
  },
  {
    match: ['binder', 'ring-binder', 'file'],
    category: 'IDs, Cards & Wallets',
    family: 'document',
    label: 'Binder / Document',
    noun: 'Document Folder',
    keywords: ['binder', 'folder', 'document', 'id', 'card', 'clearbook'],
    sensitive: true,
    weight: 0.9,
  },
  {
    match: ['book jacket', 'web site', 'menu', 'comic book', 'brass, memorial tablet', 'street sign', 'Band Aid'],
    category: 'IDs, Cards & Wallets',
    family: 'id-card',
    label: 'Printed Card / ID',
    noun: 'ID Card',
    keywords: ['id', 'card', 'rfid', 'student', 'badge', 'license', 'debit'],
    sensitive: true,
    weight: 0.78,
  },

  // 2. Electronics
  {
    match: ['cellular telephone', 'cellphone', 'mobile phone', 'dial telephone', 'pay-phone'],
    category: 'Electronics',
    family: 'phone',
    label: 'Smartphone',
    noun: 'Phone',
    keywords: ['phone', 'smartphone', 'iphone', 'android', 'cellphone', 'mobile', 'case'],
  },
  {
    match: ['laptop', 'notebook computer', 'notebook, notebook'],
    category: 'Electronics',
    family: 'laptop',
    label: 'Laptop',
    noun: 'Laptop',
    keywords: ['laptop', 'notebook', 'macbook', 'computer', 'sleeve', 'charger'],
  },
  {
    match: ['desktop computer', 'monitor', 'screen, CRT', 'television'],
    category: 'Electronics',
    family: 'laptop',
    label: 'Tablet / Display',
    noun: 'Tablet',
    keywords: ['tablet', 'ipad', 'laptop', 'screen', 'display'],
    weight: 0.85,
  },
  {
    match: ['hand-held computer', 'abacus', 'slide rule', 'cash machine'],
    category: 'Electronics',
    family: 'calculator',
    label: 'Scientific Calculator',
    noun: 'Scientific Calculator',
    keywords: ['calculator', 'casio', 'scientific', 'fx', 'keypad'],
  },
  {
    match: ['remote control'],
    category: 'Electronics',
    family: 'calculator',
    label: 'Calculator / Remote',
    noun: 'Calculator',
    keywords: ['calculator', 'casio', 'scientific', 'remote', 'keypad'],
    weight: 0.92,
  },
  {
    match: ['iPod', 'cassette player', 'CD player', 'tape player', 'loudspeaker', 'microphone', 'radio, wireless'],
    category: 'Electronics',
    family: 'audio',
    label: 'Earbuds / Audio Case',
    noun: 'Wireless Earbuds',
    keywords: ['earbuds', 'airpods', 'earphones', 'charging', 'case', 'wireless', 'headphones', 'speaker'],
  },
  {
    match: ['computer mouse'],
    category: 'Electronics',
    family: 'accessory',
    label: 'Wireless Case / Mouse',
    noun: 'Wireless Device',
    keywords: ['mouse', 'earbuds', 'airpods', 'wireless', 'charging', 'case', 'usb'],
    weight: 0.72,
  },
  {
    match: ['computer keyboard', 'typewriter keyboard', 'space bar'],
    category: 'Electronics',
    family: 'accessory',
    label: 'Keyboard / Keypad',
    noun: 'Keyboard',
    keywords: ['keyboard', 'keypad', 'calculator', 'wireless'],
  },
  {
    match: ['modem', 'hard disc', 'electric switch', 'power drill', 'joystick', 'Polaroid camera', 'reflex camera', 'lighter'],
    category: 'Electronics',
    family: 'charger',
    label: 'Charger / Adapter',
    noun: 'Charger',
    keywords: ['charger', 'adapter', 'powerbank', 'cable', 'usb', 'cord', 'flash', 'camera'],
    weight: 0.88,
  },
  {
    match: ['digital watch', 'digital clock', 'analog clock', 'stopwatch', 'magnetic compass', 'wall clock'],
    category: 'Electronics',
    family: 'watch',
    label: 'Watch',
    noun: 'Watch',
    keywords: ['watch', 'smartwatch', 'digital', 'wrist', 'strap'],
  },

  // 3. Keys & Lanyards (ImageNet lacks "key"/"lanyard"; maps locks, chains, hooks, ties, whistles)
  {
    match: ['padlock', 'combination lock', 'safe'],
    category: 'Keys & Lanyards',
    family: 'keys',
    label: 'Keys & Keychain',
    noun: 'Keys',
    keywords: ['keys', 'key', 'keychain', 'keyring', 'lock', 'padlock', 'lanyard', 'brass'],
  },
  {
    match: ['chain', 'hook, claw', 'buckle', 'safety pin', 'can opener', 'corkscrew', 'letter opener', 'whistle', 'nail', 'screw', 'screwdriver'],
    category: 'Keys & Lanyards',
    family: 'keys',
    label: 'Keys / Keyring Clip',
    noun: 'Keychain',
    keywords: ['keys', 'key', 'keychain', 'keyring', 'clip', 'carabiner', 'lanyard', 'brass'],
    weight: 0.92,
  },
  {
    match: ['bolo tie', 'necklace', 'knot', 'seat belt', 'stethoscope', 'bow tie', 'Windsor tie', 'hair slide'],
    category: 'Keys & Lanyards',
    family: 'lanyard',
    label: 'ID Lanyard / Lace',
    noun: 'Lanyard',
    keywords: ['lanyard', 'lace', 'strap', 'woven', 'cord', 'keys', 'id', 'clip'],
    weight: 0.9,
  },

  // 4. Bags & Tumblers
  {
    match: ['backpack', 'knapsack', 'rucksack', 'haversack'],
    category: 'Bags & Tumblers',
    family: 'bag',
    label: 'Backpack',
    noun: 'Backpack',
    keywords: ['backpack', 'daypack', 'bag', 'knapsack', 'canvas', 'pack'],
  },
  {
    match: ['mailbag', 'postbag', 'plastic bag', 'sleeping bag', 'punching bag', 'shopping basket', 'hamper'],
    category: 'Bags & Tumblers',
    family: 'bag',
    label: 'Tote / Shoulder Bag',
    noun: 'Bag',
    keywords: ['bag', 'tote', 'sling', 'shoulder', 'messenger', 'canvas', 'duffel', 'pouch'],
  },
  {
    match: ['pencil box', 'pencil case', 'scabbard', 'umbrella', 'carton'],
    category: 'Bags & Tumblers',
    family: 'bag',
    label: 'Pouch / Case',
    noun: 'Pouch',
    keywords: ['pouch', 'case', 'sleeve', 'pencil', 'bag', 'umbrella'],
    weight: 0.88,
  },
  {
    match: ['water bottle', 'water jug', 'pop bottle', 'beer bottle', 'wine bottle', 'pitcher', 'whiskey jug'],
    category: 'Bags & Tumblers',
    family: 'tumbler',
    label: 'Water Tumbler',
    noun: 'Water Tumbler',
    keywords: ['tumbler', 'bottle', 'flask', 'hydroflask', 'aquaflask', 'water', 'insulated', 'jug'],
  },
  {
    match: ['cocktail shaker', 'coffee mug', 'coffeepot', 'milk can', 'pill bottle', 'hair spray', 'lotion', 'sunscreen', 'perfume', 'saltshaker', 'soap dispenser', 'beaker', 'measuring cup', 'vase'],
    category: 'Bags & Tumblers',
    family: 'tumbler',
    label: 'Insulated Tumbler',
    noun: 'Insulated Tumbler',
    keywords: ['tumbler', 'flask', 'bottle', 'insulated', 'mug', 'cup', 'thermos', 'water', 'hydroflask'],
    weight: 0.9,
  },
  {
    match: ['cup', 'espresso', 'goblet', 'beer glass'],
    category: 'Bags & Tumblers',
    family: 'tumbler',
    label: 'Cup / Mug',
    noun: 'Tumbler Mug',
    keywords: ['tumbler', 'mug', 'cup', 'flask', 'bottle'],
    weight: 0.85,
  },

  // 5. Eyewear
  {
    match: ['sunglasses', 'dark glasses', 'sunglass'],
    category: 'Eyewear',
    family: 'glasses',
    label: 'Eyeglasses / Shades',
    noun: 'Eyeglasses',
    keywords: ['eyeglasses', 'glasses', 'sunglasses', 'spectacles', 'frames', 'shades', 'wire-frame', 'eyewear', 'case'],
  },
  {
    match: ['loupe', 'binoculars', 'gasmask', 'ski mask', 'snorkel', 'oxygen mask', 'holster'],
    category: 'Eyewear',
    family: 'glasses',
    label: 'Eyewear / Case',
    noun: 'Eyeglasses',
    keywords: ['eyeglasses', 'glasses', 'goggles', 'eyewear', 'frames', 'lens', 'case'],
    weight: 0.9,
  },
];

const TEXT_FAMILY_DETECTORS: Array<{ family: ObjectFamily; terms: string[] }> = [
  { family: 'wallet', terms: ['wallet', 'bifold', 'billfold', 'coin purse', 'cardholder'] },
  { family: 'id-card', terms: ['rfid', 'student id', 'id card', 'badge', 'debit card', 'library card'] },
  { family: 'document', terms: ['binder', 'document', 'certificate', 'clearbook', 'folder'] },
  { family: 'phone', terms: ['iphone', 'smartphone', 'cellphone', 'android', 'phone'] },
  { family: 'laptop', terms: ['laptop', 'macbook', 'notebook computer', 'thinkpad', 'chromebook', 'ipad', 'tablet'] },
  { family: 'audio', terms: ['earbuds', 'airpods', 'earphones', 'headphones', 'headset', 'charging case', 'speaker'] },
  { family: 'calculator', terms: ['calculator', 'casio', 'fx-991', 'scientific'] },
  { family: 'charger', terms: ['charger', 'powerbank', 'power bank', 'adapter', 'usb-c', 'cable', 'cord'] },
  { family: 'watch', terms: ['watch', 'smartwatch', 'casio watch', 'garmin'] },
  { family: 'accessory', terms: ['mouse', 'keyboard', 'flash drive', 'usb'] },
  { family: 'keys', terms: ['key', 'keys', 'keychain', 'keyring', 'padlock'] },
  { family: 'lanyard', terms: ['lanyard', 'id lace', 'lace', 'neck strap'] },
  { family: 'bag', terms: ['backpack', 'daypack', 'knapsack', 'tote', 'bag', 'duffel', 'pouch', 'sleeve'] },
  { family: 'tumbler', terms: ['tumbler', 'hydroflask', 'aquaflask', 'flask', 'water bottle', 'bottle', 'thermos', 'mug'] },
  { family: 'glasses', terms: ['eyeglasses', 'glasses', 'sunglasses', 'spectacles', 'eyewear', 'shades'] },
];

const COMPATIBLE_SIBLINGS: Partial<Record<ObjectFamily, ObjectFamily[]>> = {
  wallet: ['id-card', 'document'],
  'id-card': ['wallet', 'document', 'lanyard'],
  document: ['wallet', 'id-card', 'bag'],
  audio: ['accessory', 'charger'],
  accessory: ['audio', 'laptop', 'calculator'],
  calculator: ['phone', 'accessory'],
  phone: ['calculator', 'charger'],
  laptop: ['charger', 'accessory', 'bag'],
  charger: ['laptop', 'phone', 'audio'],
  keys: ['lanyard'],
  lanyard: ['keys', 'id-card'],
};

interface LoadedVisionRuntime {
  tf: typeof import('@tensorflow/tfjs-core');
  model: import('@tensorflow-models/mobilenet').MobileNet;
}

let runtimePromise: Promise<LoadedVisionRuntime> | null = null;
const scanCache = new Map<string, ItemScanResult>();

function resolveModelUrl(): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base.endsWith('/') ? base : `${base}/`}models/mobilenet/model.json`;
}

async function loadVisionRuntime(): Promise<LoadedVisionRuntime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const [tf, mobilenet] = await Promise.all([
        import('@tensorflow/tfjs-core'),
        import('@tensorflow-models/mobilenet'),
        import('@tensorflow/tfjs-backend-webgl'),
      ]);
      let ready = false;
      try {
        ready = await tf.setBackend('webgl');
        if (ready) await tf.ready();
      } catch {
        ready = false;
      }
      if (!ready || tf.getBackend() !== 'webgl') {
        await import('@tensorflow/tfjs-backend-cpu');
        await tf.setBackend('cpu');
        await tf.ready();
      }
      const model = await mobilenet.load({
        version: 2,
        alpha: 0.5,
        modelUrl: resolveModelUrl(),
        inputRange: [0, 1],
      });
      return { tf, model };
    })().catch((err) => {
      runtimePromise = null;
      throw err;
    });
  }
  return runtimePromise;
}

/** Kick off background chunk + model warmup when the user opens a file picker or hovers Scan. */
export function warmupImageRecognition(): void {
  if (typeof window === 'undefined') return;
  void loadVisionRuntime().catch(() => {
    // Fail soft: analyzeItemPhoto handles offline/load errors per scan.
  });
}

function rgbToHsl(r255: number, g255: number, b255: number): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}

function classifyPixelColor(r: number, g: number, b: number): { key: string; chromaBoost: number } {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (l < 0.19) return { key: 'black', chromaBoost: 1.05 };
  if (l > 0.82 && s < 0.2) return { key: 'white', chromaBoost: 0.9 };
  if (s < 0.14) {
    if (l < 0.27) return { key: 'black', chromaBoost: 1.0 };
    return { key: 'silver', chromaBoost: 0.95 };
  }
  if (s < 0.38 && h >= 14 && h < 50 && l < 0.62) {
    return { key: 'brown', chromaBoost: 1.15 };
  }
  const boost = 1 + s * 0.45;
  if (h < 14 || h >= 345) return { key: 'red', chromaBoost: boost };
  if (h < 42) return { key: l < 0.42 ? 'brown' : 'orange', chromaBoost: boost };
  if (h < 68) return { key: 'yellow', chromaBoost: boost };
  if (h < 168) return { key: 'green', chromaBoost: boost };
  if (h < 258) return { key: 'blue', chromaBoost: boost };
  if (h < 305) return { key: 'purple', chromaBoost: boost };
  return { key: 'pink', chromaBoost: boost };
}

/**
 * Samples dominant foreground color while down-weighting uniform desk/paper/floor borders.
 * Exported as a pure pixel function so unit tests can verify color extraction without DOM mocks.
 */
export function sampleForegroundColor(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): ColorSample {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return { color: null, prefix: null, swatchHex: null, aliases: [] };
  }

  const borderX = Math.max(1, Math.floor(width * 0.1));
  const borderY = Math.max(1, Math.floor(height * 0.1));
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;
  let fgMeanR = 0;
  let fgMeanG = 0;
  let fgMeanB = 0;
  let fgCount = 0;

  const stride = width >= 128 ? 2 : 1;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const idx = (y * width + x) * 4;
      if (rgba[idx + 3] < 128) continue;
      const isBorder = x < borderX || x >= width - borderX || y < borderY || y >= height - borderY;
      if (isBorder) {
        bgR += rgba[idx];
        bgG += rgba[idx + 1];
        bgB += rgba[idx + 2];
        bgCount += 1;
      } else if (x >= width * 0.25 && x < width * 0.75 && y >= height * 0.25 && y < height * 0.75) {
        fgMeanR += rgba[idx];
        fgMeanG += rgba[idx + 1];
        fgMeanB += rgba[idx + 2];
        fgCount += 1;
      }
    }
  }

  const hasDistinctBackground =
    bgCount > 0 &&
    fgCount > 0 &&
    (() => {
      const dr = bgR / bgCount - fgMeanR / fgCount;
      const dg = bgG / bgCount - fgMeanG / fgCount;
      const db = bgB / bgCount - fgMeanB / fgCount;
      return dr * dr + dg * dg + db * db > 900;
    })();

  const meanBgR = bgCount > 0 ? bgR / bgCount : 0;
  const meanBgG = bgCount > 0 ? bgG / bgCount : 0;
  const meanBgB = bgCount > 0 ? bgB / bgCount : 0;

  const scores: Record<string, number> = {};
  const innerMinX = width * 0.15;
  const innerMaxX = width * 0.85;
  const innerMinY = height * 0.15;
  const innerMaxY = height * 0.85;
  const coreMinX = width * 0.28;
  const coreMaxX = width * 0.72;
  const coreMinY = height * 0.28;
  const coreMaxY = height * 0.72;

  for (let y = Math.floor(innerMinY); y < innerMaxY; y += stride) {
    for (let x = Math.floor(innerMinX); x < innerMaxX; x += stride) {
      const idx = (y * width + x) * 4;
      if (rgba[idx + 3] < 128) continue;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      let weight =
        x >= coreMinX && x < coreMaxX && y >= coreMinY && y < coreMaxY ? 2.4 : 1.0;

      if (hasDistinctBackground) {
        const dr = r - meanBgR;
        const dg = g - meanBgG;
        const db = b - meanBgB;
        if (dr * dr + dg * dg + db * db < 1650) {
          weight *= 0.08;
        }
      }

      const { key, chromaBoost } = classifyPixelColor(r, g, b);
      scores[key] = (scores[key] ?? 0) + weight * chromaBoost;
    }
  }

  let bestKey: string | null = null;
  let bestScore = 0;
  for (const [k, val] of Object.entries(scores)) {
    if (val > bestScore) {
      bestScore = val;
      bestKey = k;
    }
  }

  if (!bestKey || !COLOR_BUCKETS[bestKey]) {
    return { color: null, prefix: null, swatchHex: null, aliases: [] };
  }
  const bucket = COLOR_BUCKETS[bestKey];
  return {
    color: bucket.color,
    prefix: bucket.prefix,
    swatchHex: bucket.swatchHex,
    aliases: bucket.aliases,
  };
}

/** Maps raw Top-K ImageNet predictions + foreground color into a LostLink campus scan signature. */
export function buildScanFromPredictions(
  predictions: RawPrediction[],
  colorSample: ColorSample,
  previewUrl = ''
): ItemScanResult {
  const categoryScores = new Map<ItemCategory, number>();
  const familyScores = new Map<ObjectFamily, number>();
  let bestRule: SynsetRule | null = null;
  let bestRuleScore = 0;
  let sensitiveSignal = false;
  const keywordSet = new Set<string>();

  for (const pred of predictions) {
    const lower = pred.className.toLowerCase();
    for (const rule of SYNSET_RULES) {
      if (rule.match.some((term) => lower.includes(term.toLowerCase()))) {
        const weighted = pred.probability * (rule.weight ?? 1);
        categoryScores.set(
          rule.category,
          (categoryScores.get(rule.category) ?? 0) + weighted
        );
        familyScores.set(rule.family, (familyScores.get(rule.family) ?? 0) + weighted);
        if (weighted > bestRuleScore) {
          bestRuleScore = weighted;
          bestRule = rule;
        }
        if (rule.sensitive && pred.probability >= 0.11) {
          sensitiveSignal = true;
        }
        if (pred.probability >= 0.06) {
          for (const kw of rule.keywords) keywordSet.add(kw);
        }
        break;
      }
    }
  }

  const rankedCategories = [...categoryScores.entries()].sort((a, b) => b[1] - a[1]);
  const suggestedCategory: ItemCategory = rankedCategories[0]?.[0] ?? 'Electronics';
  const primaryCatScore = rankedCategories[0]?.[1] ?? 0;
  const secondaryCategory: ItemCategory | null =
    rankedCategories[1] && rankedCategories[1][1] >= 0.12 ? rankedCategories[1][0] : null;

  const rankedFamilies = [...familyScores.entries()].sort((a, b) => b[1] - a[1]);
  const objectFamily: ObjectFamily = rankedFamilies[0]?.[0] ?? bestRule?.family ?? 'other';

  const detectedLabel = bestRule?.label ?? suggestedCategory;
  const baseNoun = bestRule?.noun ?? 'Campus Item';
  const suggestedName =
    colorSample.prefix && !baseNoun.toLowerCase().startsWith(colorSample.prefix.toLowerCase())
      ? `${colorSample.prefix} ${baseNoun}`
      : baseNoun;

  // Blend aggregated Top-5 category probability with top synset confidence for an honest campus %
  const topRaw = predictions[0]?.probability ?? 0;
  const rawConf = bestRule
    ? Math.min(0.98, Math.max(primaryCatScore, bestRuleScore * 1.15))
    : Math.min(0.32, topRaw * 0.5);
  const confidence = Math.round(Math.max(0.12, rawConf) * 100) / 100;

  const isSensitive = suggestedCategory === 'IDs, Cards & Wallets' || sensitiveSignal;

  return {
    suggestedCategory,
    secondaryCategory,
    objectFamily,
    suggestedName,
    detectedLabel,
    color: colorSample.color,
    colorSwatch: colorSample.swatchHex,
    colorAliases: colorSample.aliases,
    keywords: [...keywordSet],
    confidence,
    isSensitive,
    previewUrl,
  };
}

function cacheKeyForSource(source: string | File | Blob): string | null {
  if (typeof source === 'string') {
    return `str:${source.length}:${source.slice(0, 48)}:${source.slice(-48)}`;
  }
  if (typeof File !== 'undefined' && source instanceof File) {
    return `file:${source.name}:${source.size}:${source.lastModified}`;
  }
  return null;
}

async function decodeToScanCanvases(source: string | File | Blob): Promise<{
  fullCanvas: HTMLCanvasElement;
  focusCanvas: HTMLCanvasElement;
  colorSample: ColorSample;
  previewUrl: string;
}> {
  const revokeUrl = typeof source === 'string' ? null : URL.createObjectURL(source);
  const srcUrl = typeof source === 'string' ? source : revokeUrl!;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image for local scan.'));
      el.src = srcUrl;
    });

    const sw = img.naturalWidth || SCAN_SIZE;
    const sh = img.naturalHeight || SCAN_SIZE;

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = SCAN_SIZE;
    fullCanvas.height = SCAN_SIZE;
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) throw new Error('Canvas 2D context unavailable.');
    fullCtx.drawImage(img, 0, 0, SCAN_SIZE, SCAN_SIZE);

    // Foreground tabletop/handheld crop zooms past room backgrounds onto the centered item
    const focusCanvas = document.createElement('canvas');
    focusCanvas.width = SCAN_SIZE;
    focusCanvas.height = SCAN_SIZE;
    const focusCtx = focusCanvas.getContext('2d', { willReadFrequently: true });
    if (!focusCtx) throw new Error('Canvas 2D context unavailable.');
    focusCtx.drawImage(
      img,
      Math.floor(sw * 0.18),
      Math.floor(sh * 0.28),
      Math.max(1, Math.floor(sw * 0.64)),
      Math.max(1, Math.floor(sh * 0.58)),
      0,
      0,
      SCAN_SIZE,
      SCAN_SIZE
    );

    const { data } = focusCtx.getImageData(0, 0, SCAN_SIZE, SCAN_SIZE);
    const colorSample = sampleForegroundColor(data, SCAN_SIZE, SCAN_SIZE);

    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = PREVIEW_SIZE;
    previewCanvas.height = PREVIEW_SIZE;
    const pCtx = previewCanvas.getContext('2d');
    pCtx?.drawImage(focusCanvas, 0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    const previewUrl = pCtx ? previewCanvas.toDataURL('image/webp', 0.72) : '';

    return { fullCanvas, focusCanvas, colorSample, previewUrl };
  } finally {
    if (revokeUrl) URL.revokeObjectURL(revokeUrl);
  }
}

function mergeMultiViewPredictions(
  fullPreds: RawPrediction[],
  focusPreds: RawPrediction[]
): RawPrediction[] {
  const merged = new Map<string, number>();
  for (const p of fullPreds) {
    merged.set(p.className, (merged.get(p.className) ?? 0) + p.probability * 0.4);
  }
  for (const p of focusPreds) {
    merged.set(p.className, (merged.get(p.className) ?? 0) + p.probability * 0.6);
  }
  return [...merged.entries()]
    .map(([className, probability]) => ({ className, probability }))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 8);
}

/**
 * Analyzes an item photo locally on device (2-view MobileNet V2 + foreground color sampler).
 * Fails soft: returns null on any error so reporting or browsing is never blocked.
 */
export async function analyzeItemPhoto(
  source: string | File | Blob
): Promise<ItemScanResult | null> {
  if (typeof document === 'undefined') return null;
  const key = cacheKeyForSource(source);
  if (key && scanCache.has(key)) {
    return scanCache.get(key)!;
  }

  try {
    const [{ fullCanvas, focusCanvas, colorSample, previewUrl }, runtime] = await Promise.all([
      decodeToScanCanvases(source),
      loadVisionRuntime(),
    ]);

    const fullTensor = runtime.tf.tidy(() => runtime.tf.browser.fromPixels(fullCanvas));
    const focusTensor = runtime.tf.tidy(() => runtime.tf.browser.fromPixels(focusCanvas));
    let predictions: RawPrediction[];
    try {
      const [fullPreds, focusPreds] = await Promise.all([
        runtime.model.classify(fullTensor, 6),
        runtime.model.classify(focusTensor, 6),
      ]);
      predictions = mergeMultiViewPredictions(fullPreds, focusPreds);
    } finally {
      fullTensor.dispose();
      focusTensor.dispose();
    }

    const result = buildScanFromPredictions(predictions, colorSample, previewUrl);
    if (key) {
      if (scanCache.size >= 8) {
        const oldest = scanCache.keys().next().value;
        if (oldest) scanCache.delete(oldest);
      }
      scanCache.set(key, result);
    }
    return result;
  } catch {
    return null;
  }
}

function containsTerm(haystack: string, term: string): boolean {
  const clean = term.trim().toLowerCase();
  if (!clean) return false;
  if (clean.includes(' ') || clean.includes('-')) {
    return haystack.includes(clean);
  }
  const idx = haystack.indexOf(clean);
  if (idx === -1) return false;
  // Require word start boundary so "id" doesn't match inside "inside" or "braided", while allowing plurals ("wallet" -> "wallets")
  const before = idx === 0 ? ' ' : haystack[idx - 1];
  const isWordStart = !/[a-z0-9]/.test(before);
  if (!isWordStart) {
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}(?:s|es)?\\b`).test(haystack);
  }
  const afterIdx = idx + clean.length;
  if (clean.length <= 3) {
    const after = afterIdx >= haystack.length ? ' ' : haystack[afterIdx];
    const nextAfter = afterIdx + 1 >= haystack.length ? ' ' : haystack[afterIdx + 1];
    return !/[a-z0-9]/.test(after) || (after === 's' && !/[a-z0-9]/.test(nextAfter));
  }
  return true;
}

function detectItemFamilies(textLower: string): Set<ObjectFamily> {
  const found = new Set<ObjectFamily>();
  for (const det of TEXT_FAMILY_DETECTORS) {
    if (det.terms.some((t) => containsTerm(textLower, t))) {
      found.add(det.family);
    }
  }
  return found;
}

function extractDraftTokens(draftText?: string): string[] {
  if (!draftText) return [];
  const stop = new Set(['the', 'and', 'with', 'near', 'from', 'found', 'lost', 'left', 'item', 'dlsau', 'room']);
  return draftText
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((tok) => tok.length >= 3 && !stop.has(tok))
    .slice(0, 8);
}

/**
 * Ranks approved items against a photo scan using text & metadata only (never touches item.images,
 * keeping hidePhoto = true items 100% shielded).
 */
export function findBestMatches(
  scan: ItemScanResult,
  items: Item[],
  targetOrOptions?: ItemType | 'all' | FindBestMatchesOptions,
  locationArg?: string
): ItemMatch[] {
  const opts: FindBestMatchesOptions =
    typeof targetOrOptions === 'string' || targetOrOptions === undefined
      ? {
          targetType: targetOrOptions ?? 'all',
          location: locationArg,
          locationConfirmed: Boolean(locationArg && locationArg !== 'all'),
        }
      : targetOrOptions;

  const targetType = opts.targetType ?? 'all';
  const limit = opts.limit ?? 3;
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const checkBuilding =
    Boolean(opts.location && opts.location !== 'all') && (opts.locationConfirmed ?? true);

  const colorBucket = scan.color ? COLOR_BUCKETS[scan.color] : undefined;
  const colorTerms = scan.colorAliases.length > 0 ? scan.colorAliases : scan.color ? [scan.color] : [];
  const conflictColors = colorBucket?.conflicts ?? [];
  const compatibleSet = new Set(COMPATIBLE_SIBLINGS[scan.objectFamily] ?? []);
  const draftTokens = extractDraftTokens(opts.draftText);
  const mergedKeywords = [...new Set([...scan.keywords, ...draftTokens])];
  const nowMs = Date.now();

  const matches: ItemMatch[] = [];

  for (const item of items) {
    if (item.status !== 'approved') continue;
    if (targetType !== 'all' && item.type !== targetType) continue;

    const nameLower = item.name.toLowerCase();
    const descLower = item.description.toLowerCase();
    const fullText = `${nameLower} ${descLower}`;

    let score = 0;
    let hasSpecificSignal = false;
    const reasons: string[] = [];

    // 1. Category alignment (+35 primary, +15 secondary)
    if (item.category === scan.suggestedCategory) {
      score += 35;
      reasons.push(item.category);
    } else if (scan.secondaryCategory && item.category === scan.secondaryCategory) {
      score += 15;
    }

    // 2. Object family & keyword overlap (up to +40, or -20 on intra-category family conflict)
    const itemFamilies = detectItemFamilies(fullText);
    if (scan.objectFamily !== 'other') {
      if (itemFamilies.has(scan.objectFamily)) {
        score += 25;
        hasSpecificSignal = true;
        reasons.push(scan.detectedLabel);
      } else if ([...itemFamilies].some((f) => compatibleSet.has(f))) {
        score += 12;
        hasSpecificSignal = true;
      } else if (itemFamilies.size > 0) {
        score -= 20;
      }
    }

    let kwPoints = 0;
    let matchedKw: string | null = null;
    for (const kw of mergedKeywords) {
      if (containsTerm(nameLower, kw)) {
        kwPoints += matchedKw ? 4 : 9;
        matchedKw ??= kw;
      } else if (containsTerm(descLower, kw)) {
        kwPoints += matchedKw ? 3 : 5;
        matchedKw ??= kw;
      }
      if (kwPoints >= 15) {
        kwPoints = 15;
        break;
      }
    }
    if (kwPoints > 0) {
      score += kwPoints;
      hasSpecificSignal = true;
      if (!reasons.includes(scan.detectedLabel) && matchedKw) {
        reasons.push(matchedKw);
      }
    }

    // 3. Foreground color match (+15 match, -5 explicit conflict)
    if (colorTerms.length > 0) {
      const matchedColor = colorTerms.find((c) => containsTerm(fullText, c));
      if (matchedColor) {
        score += 15;
        hasSpecificSignal = true;
        if (colorBucket?.prefix) reasons.push(colorBucket.prefix);
      } else if (conflictColors.some((c) => containsTerm(nameLower, c))) {
        score -= 5;
      }
    }

    // 4. Campus building (+7) + recent intake tie-breaker (up to +3)
    if (checkBuilding && item.location === opts.location) {
      score += 7;
      reasons.push(item.location);
    }
    const createdMs = Date.parse(item.createdAt || item.eventDate);
    if (!Number.isNaN(createdMs)) {
      const ageDays = Math.max(0, (nowMs - createdMs) / 86_400_000);
      if (ageDays <= 14) score += 3;
      else if (ageDays <= 30) score += 1;
    }

    const clamped = Math.min(99, Math.round(score));
    if (hasSpecificSignal && clamped >= threshold) {
      matches.push({ item, score: clamped, reasons: reasons.slice(0, 3) });
    }
  }

  matches.sort((a, b) => b.score - a.score || Date.parse(b.item.createdAt) - Date.parse(a.item.createdAt));
  return matches.slice(0, limit);
}
