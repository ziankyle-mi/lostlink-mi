import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Camera, X } from 'lucide-react';
import { Footer } from '../components/Footer';
import { Header } from '../components/Header';
import { InspectDialog } from '../components/InspectDialog';
import { PhotoSlider } from '../components/PhotoSlider';
import { StatusPill } from '../components/StatusPill';
import {
  analyzeItemPhoto,
  findBestMatches,
  warmupImageRecognition,
  type ItemScanResult,
} from '../lib/imageRecognition';
import {
  CAMPUS_BUILDINGS,
  HOTSPOT_BUILDINGS,
  ITEM_CATEGORIES,
  useLostLinkAuth,
  useLostLinkItems,
} from '../lib/store';
import { validateImageFile } from '../lib/validation';
import type { ItemType } from '../types';

let reportDialogPromise: Promise<{ default: typeof import('../components/ReportDialog').ReportDialog }> | null = null;
function preloadReportDialog() {
  if (!reportDialogPromise) {
    reportDialogPromise = import('../components/ReportDialog')
      .then((m) => ({ default: m.ReportDialog }))
      .catch((err) => {
        reportDialogPromise = null;
        throw err;
      });
  }
  return reportDialogPromise;
}
const ReportDialog = lazy(preloadReportDialog);

type FeedFilter = 'all' | 'found' | 'lost' | 'shield';

function parseFeedFilter(raw: string | null): FeedFilter {
  return raw === 'found' || raw === 'lost' || raw === 'shield' ? raw : 'all';
}

export function FeedPage() {
  const { currentUser, authReady } = useLostLinkAuth();
  const { items, broadcasts } = useLostLinkItems();
  const isAdmin = currentUser?.role === 'admin';
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [typeFilter, setTypeFilter] = useState<FeedFilter>(() =>
    parseFeedFilter(searchParams.get('type'))
  );
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [building, setBuilding] = useState('all');
  const [category, setCategory] = useState('all');

  const [inspectedItemId, setInspectedItemId] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportDefaultType, setReportDefaultType] = useState<ItemType>('found');

  const scanInputRef = useRef<HTMLInputElement>(null);
  const feedScanSeqRef = useRef(0);
  const [activeScan, setActiveScan] = useState<ItemScanResult | null>(null);
  const [scanningFeed, setScanningFeed] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanDragging, setScanDragging] = useState(false);

  // Apply deep-linked ?type=, ?report=, and ?inspect= intents from landing page or post-login redirects.
  const urlType = searchParams.get('type');
  const urlReport = searchParams.get('report');
  const urlInspect = searchParams.get('inspect');

  useEffect(() => {
    if (urlType) setTypeFilter(parseFeedFilter(urlType));
  }, [urlType]);

  useEffect(() => {
    if (!urlReport || !authReady) return;
    const kind: ItemType = urlReport === 'lost' ? 'lost' : 'found';
    if (!currentUser) {
      navigate(`/login?next=${encodeURIComponent(`/feed?report=${kind}`)}`, { replace: true });
      return;
    }
    setReportDefaultType(kind);
    setReportOpen(true);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('report');
        return next;
      },
      { replace: true }
    );
  }, [urlReport, authReady, currentUser, navigate, setSearchParams]);

  useEffect(() => {
    if (!urlInspect) return;
    if (!items.some((i) => i.id === urlInspect)) return;
    setInspectedItemId(urlInspect);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('inspect');
        return next;
      },
      { replace: true }
    );
  }, [urlInspect, items, setSearchParams]);

  const approvedItems = useMemo(
    () => items.filter((item) => item.status === 'approved'),
    [items]
  );

  const inspectedItem = useMemo(
    () => (inspectedItemId ? items.find((i) => i.id === inspectedItemId) ?? null : null),
    [items, inspectedItemId]
  );

  const scanScoreMap = useMemo(() => {
    if (!activeScan) return new Map<string, number>();
    const ranked = findBestMatches(activeScan, approvedItems, {
      targetType: typeFilter === 'found' || typeFilter === 'lost' ? typeFilter : 'all',
      location: building,
      locationConfirmed: building !== 'all',
      limit: Math.max(1, approvedItems.length),
    });
    return new Map(ranked.map((m) => [m.item.id, m.score]));
  }, [activeScan, approvedItems, typeFilter, building]);

  const visibleItems = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const filtered = approvedItems.filter((item) => {
      if (typeFilter === 'found' && item.type !== 'found') return false;
      if (typeFilter === 'lost' && item.type !== 'lost') return false;
      if (typeFilter === 'shield' && !item.hidePhoto) return false;
      if (building !== 'all' && item.location !== building) return false;
      if (category !== 'all' && item.category !== category) return false;
      if (q) {
        const hay = `${item.referenceCode} ${item.name} ${item.location} ${item.category} ${item.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (!activeScan) return filtered;
    return [...filtered].sort((a, b) => {
      const sa = scanScoreMap.get(a.id) ?? -1;
      const sb = scanScoreMap.get(b.id) ?? -1;
      if (sa !== sb) return sb - sa;
      const catA = a.category === activeScan.suggestedCategory ? 1 : 0;
      const catB = b.category === activeScan.suggestedCategory ? 1 : 0;
      return catB - catA;
    });
  }, [approvedItems, typeFilter, building, category, deferredSearch, activeScan, scanScoreMap]);

  const visibleMatchCount = useMemo(
    () =>
      scanScoreMap.size === 0
        ? 0
        : visibleItems.reduce((n, item) => n + (scanScoreMap.has(item.id) ? 1 : 0), 0),
    [visibleItems, scanScoreMap]
  );

  const spotlightItem = useMemo(
    () =>
      approvedItems.find((i) => i.type === 'found' && !i.hidePhoto && i.images.length > 0) ??
      approvedItems[0] ??
      null,
    [approvedItems]
  );

  const activeBroadcast = useMemo(
    () => broadcasts.find((b) => b.active),
    [broadcasts]
  );

  const openReport = useCallback(
    (kind: ItemType) => {
      if (!currentUser) {
        navigate(`/login?next=${encodeURIComponent(`/feed?report=${kind}`)}`, {
          viewTransition: true,
        });
        return;
      }
      setReportDefaultType(kind);
      setReportOpen(true);
    },
    [currentUser, navigate]
  );

  const openFoundReport = useCallback(() => openReport('found'), [openReport]);
  const closeInspect = useCallback(() => setInspectedItemId(null), []);
  const closeReport = useCallback(() => setReportOpen(false), []);

  const handleScanFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    feedScanSeqRef.current += 1;
    const seq = feedScanSeqRef.current;
    setScanError(null);

    const err = await validateImageFile(file);
    if (feedScanSeqRef.current !== seq) return;
    if (err) {
      setScanError(err);
      return;
    }

    setScanningFeed(true);
    startTransition(() => setCategory('all'));
    const res = await analyzeItemPhoto(file);
    if (feedScanSeqRef.current !== seq) return;
    setScanningFeed(false);
    if (!res) {
      setScanError('Could not scan photo locally. Try searching by item keyword.');
      return;
    }
    startTransition(() => setActiveScan(res));
  }, []);

  const clearScan = useCallback(() => {
    feedScanSeqRef.current += 1;
    setScanningFeed(false);
    setScanError(null);
    startTransition(() => setActiveScan(null));
  }, []);

  const handleFilterDrop = useCallback(
    (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      setScanDragging(false);
      void handleScanFile(e.dataTransfer.files?.[0]);
    },
    [handleScanFile]
  );

  const resetFilters = useCallback(() => {
    feedScanSeqRef.current += 1;
    setScanningFeed(false);
    setScanError(null);
    startTransition(() => {
      setTypeFilter('all');
      setSearch('');
      setBuilding('all');
      setCategory('all');
      setActiveScan(null);
    });
  }, []);

  return (
    <div className="flex min-h-[100svh] flex-col bg-[#f6f7f2]">
      {activeBroadcast && (
        <div className="bg-[#134e3a] px-4 py-2 text-[13px] text-[#f6f7f2]">
          <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-2 px-2 sm:px-8 lg:px-16">
            <span>
              <strong className="font-mono font-medium text-[#daef8a]">{activeBroadcast.tier}:</strong>{' '}
              {activeBroadcast.message}
            </span>
            <span className="font-mono text-xs text-[#d6e7dd]">Photo Shield active</span>
          </div>
        </div>
      )}

      <Header onOpenReport={openFoundReport} onPreloadReport={preloadReportDialog} />

      <main className="mx-auto w-full max-w-[1280px] flex-1 px-6 py-6 sm:px-12 lg:px-20 lg:py-8">
        <div className="grid gap-5">
          {/* Masthead */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--color-line)] pb-4">
            <div>
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] sm:text-[38px]">
                Campus Lost &amp; Found
              </h1>
              <p className="mt-2 max-w-[58ch] text-[15px] text-[#454545]">
                Browse verified items in custody at Life Science Building Room 102 or post a lost alert across 17 DLSAU buildings.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openReport('found')}
                onPointerEnter={preloadReportDialog}
                onFocus={preloadReportDialog}
                className="inline-flex min-h-[44px] items-center rounded-lg bg-[#1f6b3a] px-4 text-sm font-medium text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#19562e] active:scale-[0.985] cursor-pointer"
              >
                Report found item
              </button>
              <button
                type="button"
                onClick={() => openReport('lost')}
                onPointerEnter={preloadReportDialog}
                onFocus={preloadReportDialog}
                className="inline-flex min-h-[44px] items-center rounded-lg border border-[#c2d96c] bg-[#daef8a] px-4 text-sm font-medium text-[#0a0a0a] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#cde472] active:scale-[0.985] cursor-pointer"
              >
                Report lost item
              </button>
            </div>
          </div>

          {/* 8/4 Spotlight + Custody Pulse Row */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12" aria-label="Featured custody item and campus hotspots">
            {spotlightItem && (
              <article className="grid grid-cols-1 overflow-hidden rounded-xl border border-[var(--color-line-strong)] bg-white sm:grid-cols-[1.15fr_1fr] lg:col-span-8">
                <div className="min-h-[240px] border-b border-[var(--color-line)] bg-[#f6f7f2] sm:border-r sm:border-b-0">
                  <PhotoSlider
                    images={spotlightItem.images}
                    alt={spotlightItem.name}
                    shielded={spotlightItem.hidePhoto}
                    adminUnlocked={isAdmin}
                  />
                </div>
                <div className="flex flex-col justify-between gap-4 p-6">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center rounded-full border border-[#c2dec9] bg-[#e7f3ea] px-2.5 py-0.5 text-xs font-medium text-[#15522b]">
                        In custody · Latest intake
                      </span>
                      <span className="rounded-md border border-[var(--color-line)] bg-white px-2 py-0.5 font-mono text-xs">
                        {spotlightItem.referenceCode}
                      </span>
                    </div>
                    <h2 className="mt-3 text-[22px] font-semibold leading-tight">{spotlightItem.name}</h2>
                    <p className="mt-2 text-[15px] leading-relaxed text-[#454545]">{spotlightItem.description}</p>
                    <p className="mt-3 font-mono text-xs text-[#1f6b3a]">
                      {spotlightItem.location} · {spotlightItem.custodyNote}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedItemId(spotlightItem.id)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-white px-4 text-sm font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f6f7f2] active:scale-[0.985] cursor-pointer"
                  >
                    {currentUser ? 'Inspect & submit claim' : 'Inspect item details'}
                  </button>
                </div>
              </article>
            )}

            <aside className="flex flex-col justify-between gap-4 rounded-xl bg-[#134e3a] p-6 text-white lg:col-span-4">
              <div>
                <h2 className="text-lg font-semibold text-white">LSB Room 102 Desk</h2>
                <p className="mt-1 text-sm leading-relaxed text-[#d6e7dd]">
                  Open Mon–Fri, 8:00 AM–5:00 PM. IDs, Cards &amp; Wallets and user-shielded photos stay visible to DO Admins only.
                </p>
              </div>
              <div>
                <span className="font-mono text-xs text-[#daef8a]">Filter by active building</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {HOTSPOT_BUILDINGS.map((spot) => {
                    const active = building === spot;
                    return (
                      <button
                        key={spot}
                        type="button"
                        aria-pressed={active}
                        onClick={() => startTransition(() => setBuilding(active ? 'all' : spot))}
                        className={`min-h-[44px] rounded-lg border px-3 text-sm transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer ${
                          active
                            ? 'border-[#daef8a] bg-[#daef8a] font-medium text-[#0a0a0a]'
                            : 'border-white/25 bg-white/10 text-white hover:bg-white/15'
                        }`}
                      >
                        {spot}
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>
          </section>

          {/* Filter Bar */}
          <search
            aria-label="Filter campus gallery"
            onDragOver={(e) => {
              e.preventDefault();
              if (!scanDragging) warmupImageRecognition();
              setScanDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setScanDragging(false);
              }
            }}
            onDrop={handleFilterDrop}
            className={`grid grid-cols-1 items-end gap-3 rounded-xl border p-4 transition-colors sm:grid-cols-2 lg:grid-cols-[auto_1.3fr_1fr_1fr_auto] ${
              scanDragging
                ? 'border-[#1f6b3a] bg-[#e7f3ea]/70'
                : 'border-[var(--color-line-strong)] bg-white'
            }`}
          >
            <div className="flex flex-wrap gap-1.5 sm:col-span-2 lg:col-span-1" role="group" aria-label="Classification">
              {(
                [
                  ['all', 'All'],
                  ['found', 'Found'],
                  ['lost', 'Lost'],
                  ['shield', 'Shielded'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={typeFilter === key}
                  onClick={() => startTransition(() => setTypeFilter(key))}
                  className={`min-h-[44px] rounded-lg border px-3 text-sm font-medium transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer ${
                    typeFilter === key
                      ? 'border-[#1f6b3a] bg-[#1f6b3a] text-white'
                      : 'border-[var(--color-line-strong)] bg-white text-[#0a0a0a] hover:bg-[#f6f7f2]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid min-w-0 gap-1.5">
              <label htmlFor="feed-search" className="text-[13px] font-medium text-[#454545]">
                Search item or photo
              </label>
              <div className="flex min-w-0 items-center gap-1.5">
                <input
                  id="feed-search"
                  name="q"
                  type="search"
                  size={1}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Wallet, LL-4821, Library…"
                  className="h-[44px] w-0 min-w-0 flex-1 rounded-lg border border-[var(--color-line-strong)] bg-white px-3 text-base"
                />
                <input
                  ref={scanInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    void handleScanFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onPointerEnter={warmupImageRecognition}
                  onFocus={warmupImageRecognition}
                  onClick={() => {
                    warmupImageRecognition();
                    scanInputRef.current?.click();
                  }}
                  aria-label="Scan photo to find matching items"
                  className={`inline-flex h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer ${
                    activeScan
                      ? 'border-[#1f6b3a] bg-[#e7f3ea] text-[#15522b]'
                      : 'border-[var(--color-line-strong)] bg-[#f6f7f2] text-[#0a0a0a] hover:bg-[#ecefe7]'
                  }`}
                >
                  <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden xl:inline">Scan</span>
                </button>
              </div>
            </div>

            <div className="grid min-w-0 gap-1.5">
              <label htmlFor="feed-building" className="text-[13px] font-medium text-[#454545]">
                Building
              </label>
              <select
                id="feed-building"
                value={building}
                onChange={(e) => setBuilding(e.target.value)}
                className="h-[44px] w-full rounded-lg border border-[var(--color-line-strong)] bg-white px-3 text-base"
              >
                <option value="all">All 17 buildings</option>
                {CAMPUS_BUILDINGS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid min-w-0 gap-1.5">
              <label htmlFor="feed-category" className="text-[13px] font-medium text-[#454545]">
                Category
              </label>
              <select
                id="feed-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-[44px] w-full rounded-lg border border-[var(--color-line-strong)] bg-white px-3 text-base"
              >
                <option value="all">All categories</option>
                {ITEM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex h-[44px] items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-white px-4 text-sm font-medium hover:bg-[#f6f7f2] cursor-pointer"
            >
              Reset
            </button>
          </search>

          {/* Active Photo Scan Chip / Status */}
          {(scanningFeed || activeScan || scanError) && (
            <div
              role="status"
              aria-live="polite"
              className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-4 py-2 ${
                scanError
                  ? 'border-[#f5b5b5] bg-[#fef2f2] text-[#991b1b]'
                  : 'border-[#b7d9c2] bg-[#e7f3ea] text-[#0a0a0a]'
              }`}
            >
              {scanningFeed ? (
                <div className="flex min-h-[36px] items-center gap-2.5 text-sm text-[#15522b]">
                  <span
                    className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#1f6b3a]"
                    aria-hidden="true"
                  />
                  <span>Scanning photo locally on your device…</span>
                </div>
              ) : scanError ? (
                <span className="text-sm font-medium">{scanError}</span>
              ) : activeScan ? (
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  {activeScan.previewUrl && (
                    <img
                      src={activeScan.previewUrl}
                      alt=""
                      width={32}
                      height={32}
                      className="h-8 w-8 shrink-0 rounded-md border border-black/15 object-cover"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-[#0a0a0a]">
                      <span>Photo scan: {activeScan.suggestedName}</span>
                      <span className="rounded bg-white/90 px-1.5 py-0.5 font-mono text-xs text-[#15522b]">
                        {Math.round(activeScan.confidence * 100)}%
                      </span>
                    </div>
                    <p className="text-xs text-[#1f5633]">
                      {visibleMatchCount > 0
                        ? `${visibleMatchCount} best-fit ${visibleMatchCount === 1 ? 'item' : 'items'} ranked first · Shielded photos stay protected`
                        : `No high-score match yet · Showing ${activeScan.suggestedCategory} items first`}
                    </p>
                  </div>
                </div>
              ) : null}

              {!scanningFeed && (
                <button
                  type="button"
                  onClick={clearScan}
                  aria-label="Clear photo scan"
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-line-strong)] bg-white px-3 text-xs font-medium text-[#0a0a0a] transition-colors hover:bg-[#f6f7f2] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          )}

          {/* Gallery Header */}
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xl font-semibold">Campus gallery</h2>
            <span className="font-mono text-xs text-[#454545]">
              Showing {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'} · Click any photo to inspect
            </span>
          </div>

          {/* Open 4:3 Photo Gallery */}
          {visibleItems.length === 0 ? (
            <div className="grid justify-items-center gap-3 rounded-xl border border-[var(--color-line-strong)] bg-white p-10 text-center">
              <p className="text-[#454545]">
                {approvedItems.length === 0
                  ? 'No approved campus listings yet. Found something on campus or lost an item?'
                  : 'No campus items match your active search or building filters.'}
              </p>
              {approvedItems.length === 0 ? (
                <button
                  type="button"
                  onClick={() => openReport('found')}
                  className="inline-flex min-h-[44px] items-center rounded-lg bg-[#1f6b3a] px-4 text-sm font-medium text-white hover:bg-[#19562e] cursor-pointer"
                >
                  Report an item
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--color-line-strong)] px-4 text-sm font-medium hover:bg-[#f6f7f2] cursor-pointer"
                >
                  Reset all filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map((item) => {
                const matchScore = scanScoreMap.get(item.id);
                return (
                <article key={item.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setInspectedItemId(item.id)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setInspectedItemId(item.id);
                      }
                    }}
                    className="group grid cursor-pointer gap-2.5 text-left"
                  >
                    <div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-[var(--color-line-strong)] bg-[#ecefe7]">
                      <PhotoSlider
                        images={item.images}
                        alt={item.name}
                        shielded={item.hidePhoto}
                        adminUnlocked={isAdmin}
                        compact
                      />
                      <div className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2">
                        <StatusPill
                          tone={item.type === 'found' ? 'green' : 'amber'}
                          label={item.type === 'found' ? 'In custody' : 'Lost report'}
                        />
                        <div className="flex items-center gap-1.5">
                          {matchScore !== undefined && (
                            <span className="rounded-md bg-[#134e3a] px-2 py-0.5 font-mono text-xs font-medium text-[#daef8a]">
                              {matchScore}% match
                            </span>
                          )}
                          <span className="rounded-md border border-[var(--color-line)] bg-white/95 px-2 py-0.5 font-mono text-xs text-[#0a0a0a]">
                            {item.referenceCode}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-[17px] font-semibold leading-snug transition-colors group-hover:text-[#1f6b3a]">
                        {item.name}
                      </h3>
                      <p className="text-sm text-[#454545]">
                        {item.location} · {item.category} · {item.eventDate}
                      </p>
                    </div>
                  </div>
                </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      <InspectDialog item={inspectedItem} onClose={closeInspect} />
      {currentUser && (
        <Suspense fallback={null}>
          <ReportDialog
            open={reportOpen}
            defaultType={reportDefaultType}
            onClose={closeReport}
            onCreated={resetFilters}
            onInspectItem={setInspectedItemId}
          />
        </Suspense>
      )}
      <Footer />
    </div>
  );
}
