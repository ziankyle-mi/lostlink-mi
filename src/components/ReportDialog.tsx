import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
} from 'react';
import { AlertCircle, Check, ChevronDown, Plus, ShieldCheck, X } from 'lucide-react';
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
  useLostLinkActions,
  useLostLinkAuth,
  useLostLinkItems,
} from '../lib/store';
import { sanitizeImageToDataUrl, validateImageFile } from '../lib/validation';
import type { ItemType } from '../types';
import { Toggletip } from './InfoTip';
import { useFieldValidation, ValidationBubble } from './ValidationBubble';

const DRAWER_SHELL =
  'm-0 ml-auto h-[100dvh] max-h-[100dvh] w-[min(100%,560px)] max-w-none flex-col overflow-hidden border-0 border-l border-[var(--color-line-strong)] bg-[#f6f7f2] p-0 text-[#0a0a0a] shadow-[-20px_0_48px_-12px_rgba(10,10,10,0.25)] open:flex backdrop:bg-[#0a0a0a]/50 backdrop:backdrop-blur-[2px]';

const FIELD_BASE =
  'w-full rounded-lg border border-[var(--color-line-strong)] bg-white text-[15px] text-[#0a0a0a] transition-colors hover:border-black/35 focus:border-[#1f6b3a] focus:outline-none focus:ring-2 focus:ring-[#1f6b3a]/20';

const CLOSE_BTN =
  'grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[#454545] transition-colors hover:bg-black/[0.06] hover:text-[#0a0a0a] cursor-pointer';

const choicePillClass = (active: boolean) =>
  `min-h-[44px] rounded-lg border px-3 text-[13px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer ${active
    ? 'border-[#0a0a0a] bg-[#0a0a0a] text-white'
    : 'border-[var(--color-line-strong)] bg-white text-[#0a0a0a] hover:bg-[#ecefe7]'
  }`;

function closeOnBackdrop(e: MouseEvent<HTMLDialogElement>, onClose: () => void) {
  if (e.target === e.currentTarget) onClose();
}

interface ReportDialogProps {
  open: boolean;
  defaultType: ItemType;
  onClose: () => void;
  onCreated: () => void;
  onInspectItem?: (itemId: string) => void;
}

export function ReportDialog({
  open,
  defaultType,
  onClose,
  onCreated,
  onInspectItem,
}: ReportDialogProps) {
  const { currentUser } = useLostLinkAuth();
  const { items } = useLostLinkItems();
  const { createItem, isLiveBackend } = useLostLinkActions();
  const isAdmin = currentUser?.role === 'admin';
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanSeqRef = useRef(0);

  const [type, setType] = useState<ItemType>(defaultType);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(ITEM_CATEGORIES[1]);
  const [location, setLocation] = useState<string>(CAMPUS_BUILDINGS[0]);
  const [locationTouched, setLocationTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [hidePhoto, setHidePhoto] = useState(false);
  const [scanningPhoto, setScanningPhoto] = useState(false);
  const [scanResult, setScanResult] = useState<ItemScanResult | null>(null);
  const [scanDismissed, setScanDismissed] = useState(false);
  const [scanApplied, setScanApplied] = useState(false);
  const [autoShieldNoted, setAutoShieldNoted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [processingImages, setProcessingImages] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const reportValidators = useMemo(
    () => ({
      name: (v: string) =>
        v.trim().length < 2 ? 'Enter an item name (e.g. Black Hydroflask, DLSAU ID).' : null,
      photos: (v: string) => {
        if (type === 'found' && isLiveBackend && Number(v) < 1) {
          return 'Upload at least 1 photo (up to 3) for found custody items.';
        }
        return null;
      },
      description: (v: string) => {
        const len = v.trim().length;
        if (len === 0) return 'Add a short description (color, brand, or exact spot).';
        if (len < 10) return `Add at least ${10 - len} more character${10 - len === 1 ? '' : 's'} (minimum 10).`;
        return null;
      },
    }),
    [type, isLiveBackend]
  );
  const validation = useFieldValidation(reportValidators);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setType(defaultType);
      setHidePhoto(false);
      setAutoShieldNoted(false);
      setLocationTouched(false);
      setError(null);
      setDragging(false);
      validation.reset();
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open, defaultType, validation.reset]);

  const firstImage = images[0] ?? null;

  useEffect(() => {
    scanSeqRef.current += 1;
    const seq = scanSeqRef.current;
    if (!open || !firstImage) {
      setScanningPhoto(false);
      setScanResult(null);
      setScanDismissed(false);
      setScanApplied(false);
      setAutoShieldNoted(false);
      return;
    }

    setScanningPhoto(true);
    setScanDismissed(false);
    setScanApplied(false);
    setAutoShieldNoted(false);

    void analyzeItemPhoto(firstImage).then((res) => {
      if (scanSeqRef.current !== seq) return;
      setScanningPhoto(false);
      if (!res) {
        setScanResult(null);
        return;
      }
      setScanResult(res);
      if (res.isSensitive) {
        setHidePhoto(true);
        setAutoShieldNoted(true);
      }
    });
  }, [open, firstImage]);

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    validation.setFieldError('photos', null);
    setProcessingImages(true);
    try {
      const remaining = Math.max(0, 3 - images.length);
      const added: string[] = [];
      for (const file of files) {
        if (added.length >= remaining) break;
        const err = await validateImageFile(file);
        if (err) {
          validation.setFieldError('photos', err);
          continue;
        }
        try {
          added.push(await sanitizeImageToDataUrl(file));
        } catch {
          validation.setFieldError('photos', 'Could not process selected image.');
        }
      }
      if (added.length > 0) {
        setImages((prev) => [...prev, ...added].slice(0, 3));
        validation.handleChange('photos', String(Math.min(3, images.length + added.length)));
      }
    } finally {
      setProcessingImages(false);
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void handleFiles(Array.from(e.dataTransfer.files));
  };

  const isIdCategory = category === 'IDs, Cards & Wallets';
  const effectiveHidePhoto = isIdCategory || hidePhoto;
  const isFound = type === 'found';

  const bestMatches = useMemo(() => {
    if (!scanResult) return [];
    return findBestMatches(scanResult, items, {
      targetType: isFound ? 'lost' : 'found',
      location,
      locationConfirmed: locationTouched,
      draftText: name,
      limit: 3,
    });
  }, [scanResult, items, isFound, location, locationTouched, name]);

  const handleApplyScan = () => {
    if (!scanResult) return;
    setCategory(scanResult.suggestedCategory);
    if (name.trim().length === 0) {
      setName(scanResult.suggestedName);
      validation.handleChange('name', scanResult.suggestedName);
    }
    setScanApplied(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || processingImages) return;
    setError(null);
    const ok = validation.validateAll(
      { name, photos: String(images.length), description },
      { name: 'rep-name', photos: 'rep-photo-slot-0', description: 'rep-desc' }
    );
    if (!ok) return;
    setSubmitting(true);
    try {
      const submitImages =
        images.length > 0 ? images : isLiveBackend ? [] : ['/assets/img/backpack.webp'];
      const res = await createItem({
        type,
        name,
        category,
        location,
        description,
        images: submitImages,
        hidePhoto: effectiveHidePhoto,
      });
      if (!res.ok) {
        setError(res.error ?? 'Could not publish report.');
        return;
      }
      setName('');
      setDescription('');
      setImages([]);
      setHidePhoto(false);
      setAutoShieldNoted(false);
      setLocationTouched(false);
      validation.reset();
      onCreated();
      onClose();
    } catch {
      setError('Could not publish report.');
    } finally {
      setSubmitting(false);
    }
  };

  const descLen = description.trim().length;

  return (
    <dialog
      ref={dialogRef}
      data-drawer=""
      onClose={onClose}
      onClick={(e) => closeOnBackdrop(e, onClose)}
      aria-labelledby="report-dlg-title"
      className={DRAWER_SHELL}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b border-[var(--color-line)] bg-white px-5 py-5 sm:px-7">
        <div className="min-w-0">
          <h2
            id="report-dlg-title"
            className="text-[22px] font-semibold leading-tight tracking-[-0.025em] text-[#0a0a0a]"
          >
            {isFound ? 'Log a found item' : 'Post a lost alert'}
          </h2>
          <p className="mt-1 text-[13.5px] text-[#454545]">
            {isFound
              ? isAdmin
                ? 'Logs a found item directly into LSB Room 102 custody.'
                : 'Logs a custody reference tag for turn-in and DO approval at LSB Room 102.'
              : isAdmin
                ? 'Publishes directly across all 17 DLSAU buildings.'
                : 'Sent to the Discipline Office for approval before appearing on the Campus Feed.'}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close drawer" className={CLOSE_BTN}>
          <X className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      </div>

      {/* Scrollable Bands */}
      <form
        id="report-item-form"
        onSubmit={handleSubmit}
        noValidate
        className="flex-1 overflow-y-auto [scrollbar-color:rgba(10,10,10,0.22)_transparent] [scrollbar-width:thin]"
      >
        {/* Band 1: Mode */}
        <div className="border-b border-[var(--color-line)] px-5 py-5 sm:px-7">
          <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Report type">
            <button
              type="button"
              aria-pressed={isFound}
              onClick={() => setType('found')}
              className={`flex min-h-[64px] flex-col justify-center gap-0.5 rounded-[10px] border px-3.5 py-3 text-left transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer ${isFound
                  ? 'border-[#134e3a] bg-[#134e3a] text-white'
                  : 'border-[var(--color-line-strong)] bg-white text-[#0a0a0a] hover:bg-[#ecefe7]'
                }`}
            >
              <span className="text-[14.5px] font-semibold leading-tight">Found an item</span>
              <span className={`text-xs ${isFound ? 'text-[#d6e7dd]' : 'text-[#454545]'}`}>
                Log tag &amp; turn in at LSB 102
              </span>
            </button>

            <button
              type="button"
              aria-pressed={!isFound}
              onClick={() => {
                setType('lost');
                validation.setFieldError('photos', null);
              }}
              className={`flex min-h-[64px] flex-col justify-center gap-0.5 rounded-[10px] border px-3.5 py-3 text-left transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.985] cursor-pointer ${!isFound
                  ? 'border-[#c2d96c] bg-[#daef8a] text-[#0a0a0a]'
                  : 'border-[var(--color-line-strong)] bg-white text-[#0a0a0a] hover:bg-[#ecefe7]'
                }`}
            >
              <span className="text-[14.5px] font-semibold leading-tight">Lost an item</span>
              <span className={`text-xs ${!isFound ? 'text-[#2b3314]' : 'text-[#454545]'}`}>
                {isAdmin ? 'Post alert to Campus Feed' : 'Reviewed by DO before publishing'}
              </span>
            </button>
          </div>
        </div>

        {/* Band 2: What & Where */}
        <div className="grid gap-4 border-b border-[var(--color-line)] px-5 py-5 sm:px-7">
          <div className="grid gap-1.5">
            <label htmlFor="rep-name" className="text-[13px] font-medium text-[#0a0a0a]">
              Item name
            </label>
            <input
              id="rep-name"
              name="name"
              type="text"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                validation.handleChange('name', e.target.value);
              }}
              onBlur={() => validation.handleBlur('name', name)}
              {...validation.ariaFor('name', 'rep-name-err')}
              placeholder="e.g. Black Hydroflask, DLSAU ID Lace"
              className={`${FIELD_BASE} h-11 px-3.5`}
            />
            <ValidationBubble id="rep-name-err" message={validation.errors.name} />
          </div>

          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="rep-loc" className="text-[13px] font-medium text-[#0a0a0a]">
                Campus building
              </label>
              <span className="font-mono text-xs text-[#454545]">quick pick or all 17</span>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Hotspot buildings">
              {HOTSPOT_BUILDINGS.map((spot) => {
                const active = location === spot;
                return (
                  <button
                    key={spot}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setLocation(spot);
                      setLocationTouched(true);
                    }}
                    className={choicePillClass(active)}
                  >
                    {spot}
                  </button>
                );
              })}
            </div>
            <div className="relative">
              <select
                id="rep-loc"
                value={location}
                onChange={(e) => {
                  setLocation(e.target.value);
                  setLocationTouched(true);
                }}
                className={`${FIELD_BASE} h-11 appearance-none pl-3.5 pr-10 cursor-pointer`}
              >
                {CAMPUS_BUILDINGS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#454545]"
                aria-hidden="true"
              />
            </div>
          </div>

          <div className="grid gap-2">
            <span id="rep-cat-label" className="text-[13px] font-medium text-[#0a0a0a]">
              Category
            </span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="rep-cat-label">
              {ITEM_CATEGORIES.map((c) => {
                const active = category === c;
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(c)}
                    className={choicePillClass(active)}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Band 3: 3-Slot Filmstrip Photos */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragging) warmupImageRecognition();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragging(false);
            }
          }}
          onDrop={handleDrop}
          className={`grid gap-3 border-b border-[var(--color-line)] px-5 py-5 transition-colors sm:px-7 ${dragging ? 'bg-[#e7f3ea]/60' : ''
            }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <span className="text-[13px] font-medium text-[#0a0a0a]">
                Photos{' '}
                <span className="font-normal text-[#454545]">
                  {isFound ? '(1–3 images)' : '(optional, up to 3)'}
                </span>
              </span>
              <Toggletip
                label="About photo EXIF privacy"
                text="Photos are verified by magic bytes and re-encoded on your device to strip camera and GPS metadata before upload."
              />
            </div>
            <span className="font-mono text-xs text-[#454545]">{images.length} / 3</span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            hidden
            onChange={(e) => {
              void handleFiles(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />

          <div className="grid grid-cols-3 gap-2.5">
            {[0, 1, 2].map((slot) => {
              const src = images[slot];
              if (src) {
                return (
                  <div
                    key={`${slot}-${src.length}-${src.slice(-12)}`}
                    className="relative aspect-[4/3] overflow-hidden rounded-[10px] border border-[var(--color-line-strong)] bg-[#ecefe7]"
                  >
                    <img
                      src={src}
                      alt={`Upload preview ${slot + 1}`}
                      className="h-full w-full object-cover"
                    />
                    {effectiveHidePhoto && (
                      <span className="pointer-events-none absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded bg-[#134e3a]/92 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#daef8a]">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        Admin only
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== slot))}
                      aria-label={`Remove photo ${slot + 1}`}
                      className="absolute top-0 right-0 grid h-11 w-11 place-items-start justify-items-end p-1.5 cursor-pointer"
                    >
                      <span className="grid h-6 w-6 place-items-center rounded-full bg-[#0a0a0a]/80 text-white transition-colors hover:bg-[#0a0a0a]">
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </button>
                  </div>
                );
              }
              return (
                <button
                  key={slot}
                  id={slot === 0 ? 'rep-photo-slot-0' : undefined}
                  type="button"
                  {...(slot === 0 ? validation.ariaFor('photos', 'rep-photos-err') : undefined)}
                  onPointerEnter={slot === 0 ? warmupImageRecognition : undefined}
                  onFocus={slot === 0 ? warmupImageRecognition : undefined}
                  onClick={() => {
                    warmupImageRecognition();
                    fileInputRef.current?.click();
                  }}
                  className={`flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-[10px] border-[1.5px] border-dashed bg-white text-center transition-colors hover:border-[#1f6b3a] hover:bg-[#eff4ec] cursor-pointer ${validation.errors.photos ? 'border-[#b91c1c] bg-[#fef2f2]' : 'border-[var(--color-line-strong)]'
                    }`}
                >
                  <Plus className="h-4 w-4 text-[#1f6b3a]" aria-hidden="true" />
                  <span className="font-mono text-[11px] text-[#454545]">Slot {slot + 1}</span>
                </button>
              );
            })}
          </div>
          <ValidationBubble id="rep-photos-err" message={validation.errors.photos} />
          <p className="text-xs text-[#454545]">
            Click a slot or drop PNG, JPG, or WebP images (max 5 MB each).
          </p>

          {/* Local Photo Recognition Bar */}
          {scanningPhoto && (
            <div
              role="status"
              aria-live="polite"
              className="flex min-h-[44px] items-center gap-2.5 rounded-[10px] border border-[var(--color-line-strong)] bg-[#ecefe7] px-3.5 py-2 text-[13px] text-[#454545]"
            >
              <span
                className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#1f6b3a]"
                aria-hidden="true"
              />
              <span>Scanning Slot 1 photo on your device…</span>
            </div>
          )}

          {!scanningPhoto && scanResult && !scanDismissed && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--color-line-strong)] bg-[#ecefe7] px-3.5 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-[#0a0a0a]">
                  {scanResult.colorSwatch && (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: scanResult.colorSwatch }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{scanResult.suggestedName}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#1f6b3a]">
                    {Math.round(scanResult.confidence * 100)}%
                  </span>
                </div>
                <p className="truncate text-xs text-[#454545]">
                  Category: {scanResult.suggestedCategory}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleApplyScan}
                  disabled={scanApplied}
                  className={`inline-flex min-h-[44px] items-center gap-1 rounded-lg px-3.5 text-xs font-medium transition-colors cursor-pointer ${
                    scanApplied
                      ? 'border border-[#b7d9c2] bg-[#e7f3ea] text-[#15522b] cursor-default'
                      : 'bg-[#1f6b3a] text-white hover:bg-[#19562e]'
                  }`}
                >
                  {scanApplied && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>{scanApplied ? 'Applied' : 'Apply'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setScanDismissed(true)}
                  aria-label="Dismiss photo suggestion"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-white px-2.5 text-xs font-medium text-[#454545] transition-colors hover:bg-[#f6f7f2] hover:text-[#0a0a0a] cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Opposite-Type Duplicate / Custody Matches */}
          {!scanningPhoto && bestMatches.length > 0 && (
            <div className="overflow-hidden rounded-[10px] border border-[var(--color-line-strong)] bg-white">
              <div className="border-b border-[var(--color-line)] bg-[#ecefe7]/80 px-3.5 py-2 text-xs font-medium text-[#0a0a0a]">
                {isFound
                  ? 'Possible matching lost alerts — inspect before logging:'
                  : 'Possible matches already in LSB Room 102 custody:'}
              </div>
              <ul className="divide-y divide-[var(--color-line)]">
                {bestMatches.map(({ item: matched, score }) => {
                  const showThumb = (!matched.hidePhoto || isAdmin) && matched.images.length > 0;
                  return (
                    <li
                      key={matched.id}
                      className="flex items-center justify-between gap-2.5 px-3 py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <div className="grid h-9 w-11 shrink-0 place-items-center overflow-hidden rounded-md border border-[var(--color-line)] bg-[#ecefe7]">
                          {showThumb ? (
                            <img
                              src={matched.images[0]}
                              alt=""
                              width={44}
                              height={36}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <ShieldCheck
                              className="h-4 w-4 text-[#1f6b3a]"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-[#0a0a0a]">
                            {matched.name}
                          </p>
                          <p className="truncate font-mono text-[11px] text-[#454545]">
                            {matched.referenceCode} · {matched.location}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded bg-[#e7f3ea] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#15522b]">
                          {score}%
                        </span>
                        {onInspectItem && (
                          <button
                            type="button"
                            onClick={() => onInspectItem(matched.id)}
                            className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--color-line-strong)] bg-[#f6f7f2] px-3 text-xs font-medium text-[#0a0a0a] transition-colors hover:bg-[#ecefe7] cursor-pointer"
                          >
                            Inspect
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <label
            className={`flex min-h-[44px] items-start gap-3 rounded-[10px] border px-3.5 py-3 transition-colors ${effectiveHidePhoto
                ? 'border-[#b7d9c2] bg-[#e7f3ea] text-[#15522b]'
                : 'border-[var(--color-line-strong)] bg-white text-[#0a0a0a] hover:bg-[#ecefe7]'
              } ${isIdCategory ? 'cursor-default' : 'cursor-pointer'}`}
          >
            <input
              type="checkbox"
              checked={effectiveHidePhoto}
              disabled={isIdCategory}
              onChange={(e) => {
                setHidePhoto(e.target.checked);
                if (!e.target.checked) setAutoShieldNoted(false);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[#1f6b3a]"
            />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-1.5 text-[13.5px] font-medium leading-snug">
                <span>Hide photos on public feed (DO Admin only)</span>
                <Toggletip
                  label="About ID Photo Shield"
                  text="Blocks public signed URLs at the database storage layer so students cannot view sensitive IDs, faces, or serial numbers."
                />
                {isIdCategory && (
                  <span className="rounded bg-[#1f6b3a] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-white">
                    Required for IDs
                  </span>
                )}
                {!isIdCategory && autoShieldNoted && effectiveHidePhoto && (
                  <span className="rounded bg-[#134e3a] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#daef8a]">
                    Auto-shielded
                  </span>
                )}
              </span>
              <span
                className={`mt-0.5 block text-xs leading-snug ${effectiveHidePhoto ? 'text-[#1f5633]' : 'text-[#454545]'
                  }`}
              >
                {autoShieldNoted && effectiveHidePhoto
                  ? 'Sensitive card, ID, wallet, or document detected locally — Photo Shield enabled for DO Admin eyes only.'
                  : 'Use for IDs, documents, personal files, faces, or serial numbers. Only LSB Room 102 admins can view them.'}
              </span>
            </span>
          </label>
        </div>

        {/* Band 4: Description */}
        <div className="grid gap-3 px-5 py-5 sm:px-7">
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="rep-desc" className="text-[13px] font-medium text-[#0a0a0a]">
                Description
              </label>
              <span
                className={`font-mono text-xs ${descLen >= 10 ? 'text-[#1f6b3a]' : 'text-[#454545]'
                  }`}
              >
                {descLen} / 10 min
              </span>
            </div>
            <textarea
              id="rep-desc"
              name="description"
              required
              minLength={10}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                validation.handleChange('description', e.target.value);
              }}
              onBlur={() => validation.handleBlur('description', description)}
              {...validation.ariaFor('description', 'rep-desc-err')}
              placeholder={
                isFound
                  ? 'Color, brand, distinct marks, or exact room where it was found…'
                  : 'Color, brand, stickers, or exact room/table where last seen…'
              }
              className={`${FIELD_BASE} min-h-[96px] resize-y px-3.5 py-2.5 leading-relaxed`}
            />
            <ValidationBubble id="rep-desc-err" message={validation.errors.description} />
          </div>

          {error && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[#f5b5b5] bg-[#fef2f2] px-3.5 py-2.5 text-[13px] font-medium text-[#991b1b]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
        </div>
      </form>

      {/* Pinned Action Footer */}
      <div className="flex items-center gap-2.5 border-t border-[var(--color-line)] bg-white px-5 py-4 sm:px-7">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-11 items-center justify-center rounded-lg border border-[var(--color-line-strong)] bg-white px-4 text-sm font-medium text-[#0a0a0a] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#ecefe7] active:scale-[0.985] cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          form="report-item-form"
          disabled={processingImages || submitting}
          className="inline-flex h-11 flex-1 items-center justify-center rounded-lg bg-[#1f6b3a] px-5 text-sm font-medium text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#19562e] active:scale-[0.985] disabled:opacity-60 cursor-pointer"
        >
          {processingImages
            ? 'Processing photos…'
            : submitting
              ? isAdmin
                ? 'Publishing…'
                : 'Submitting…'
              : isFound
                ? isAdmin
                  ? 'Log found item'
                  : 'Submit found report'
                : isAdmin
                  ? 'Publish lost alert'
                  : 'Submit for DO approval'}
        </button>
      </div>
    </dialog>
  );
}
