import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Clock,
  Lock,
  MessageSquare,
  Paperclip,
  SendHorizontal,
  UserRound,
  X,
} from 'lucide-react';
import { Footer } from '../components/Footer';
import { Header } from '../components/Header';
import { StatusPill } from '../components/StatusPill';
import { initialsOf } from '../lib/constants';
import { preloadRoute } from '../lib/routes';
import {
  useLostLinkActions,
  useLostLinkAuth,
  useLostLinkItems,
  useLostLinkMessages,
  useLostLinkPortal,
} from '../lib/store';
import type { ChatMessage, Item, Profile } from '../types';

type InboxTab = 'threads' | 'unread' | 'all';

const MAX_MESSAGE_LEN = 2000;

const STUDENT_PROMPTS = [
  'Hi Discipline Office, when can I pick up my verified item at LSB Room 102?',
  'Hi Discipline Office, I have a question about a report I submitted.',
] as const;

function formatDayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const now = new Date();
  const todayKey = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === todayKey) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function formatShortStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatTime(iso);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface ThreadSummary {
  profile: Profile;
  lastMessage: ChatMessage | null;
  unreadCount: number;
  lastTimestamp: number;
}

export function MessagesPage() {
  const { currentUser } = useLostLinkAuth();
  const { items } = useLostLinkItems();
  const { profiles, claims } = useLostLinkPortal();
  const messages = useLostLinkMessages();
  const { sendMessage, markThreadRead } = useLostLinkActions();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = currentUser?.role === 'admin';

  const paramUserId = searchParams.get('user');
  const paramItemId = searchParams.get('item');

  const [inboxTab, setInboxTab] = useState<InboxTab>('threads');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [selectedUserId, setSelectedUserId] = useState<string>(paramUserId ?? '');
  const [mobileView, setMobileView] = useState<'list' | 'thread'>(paramUserId ? 'thread' : 'list');
  const [attachedItemId, setAttachedItemId] = useState<string | null>(paramItemId);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Only animate messages arriving after initial mount so historical thread load is instant.
  const mountTimeRef = useRef<number>(Date.now());
  const logRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // Keep query-string navigation (?user=...&item=...) in sync if user jumps here from another page.
  useEffect(() => {
    if (paramUserId) {
      setSelectedUserId(paramUserId);
      setMobileView('thread');
    }
    if (paramItemId) {
      setAttachedItemId(paramItemId);
    }
  }, [paramUserId, paramItemId]);

  // Build admin inbox threads in one linear pass over messages + non-admin profiles.
  const adminThreads = useMemo<ThreadSummary[]>(() => {
    if (!isAdmin) return [];
    const byUser = new Map<string, { last: ChatMessage; lastTs: number; unread: number }>();
    for (const msg of messages) {
      const msgTs = Date.parse(msg.createdAt) || 0;
      const existing = byUser.get(msg.userId);
      const isUnread = msg.senderRole === 'user' && !msg.readAt ? 1 : 0;
      if (!existing) {
        byUser.set(msg.userId, { last: msg, lastTs: msgTs, unread: isUnread });
      } else {
        existing.unread += isUnread;
        if (msgTs >= existing.lastTs) {
          existing.last = msg;
          existing.lastTs = msgTs;
        }
      }
    }

    const candidates = profiles.filter((p) => p.id !== currentUser?.id && p.role !== 'admin');
    const summaries: ThreadSummary[] = candidates.map((profile) => {
      const entry = byUser.get(profile.id);
      return {
        profile,
        lastMessage: entry?.last ?? null,
        unreadCount: entry?.unread ?? 0,
        lastTimestamp: entry?.lastTs ?? 0,
      };
    });

    summaries.sort((a, b) => {
      if (a.unreadCount > 0 !== b.unreadCount > 0) return b.unreadCount - a.unreadCount;
      if (a.lastTimestamp !== b.lastTimestamp) return b.lastTimestamp - a.lastTimestamp;
      return a.profile.fullName.localeCompare(b.profile.fullName);
    });
    return summaries;
  }, [isAdmin, messages, profiles, currentUser?.id]);

  const filteredThreads = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return adminThreads.filter((t) => {
      if (inboxTab === 'unread' && t.unreadCount === 0) return false;
      if (inboxTab === 'threads' && !t.lastMessage && t.profile.id !== selectedUserId) return false;
      if (q) {
        const hay = `${t.profile.fullName} ${t.profile.email} ${t.profile.studentId ?? ''} ${t.profile.program} ${t.profile.college}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [adminThreads, inboxTab, deferredSearch, selectedUserId]);

  const activeThreadProfile = useMemo(() => {
    if (!isAdmin) return currentUser;
    const explicit = adminThreads.find((t) => t.profile.id === selectedUserId)?.profile;
    if (explicit) return explicit;
    return filteredThreads[0]?.profile ?? adminThreads[0]?.profile ?? null;
  }, [isAdmin, currentUser, adminThreads, filteredThreads, selectedUserId]);

  const activeThreadUserId = isAdmin ? (activeThreadProfile?.id ?? '') : (currentUser?.id ?? '');

  // Relevant items for optional reference chip (items reported or claimed by the thread's campus member).
  const contextItems = useMemo<Item[]>(() => {
    if (!activeThreadUserId) return [];
    const ids = new Set<string>();
    const result: Item[] = [];
    for (const c of claims) {
      if (c.claimantId === activeThreadUserId && c.status !== 'withdrawn') {
        const item = itemMap.get(c.itemId);
        if (item && !ids.has(item.id)) {
          ids.add(item.id);
          result.push(item);
        }
      }
    }
    for (const item of items) {
      if (item.reporterId === activeThreadUserId && !ids.has(item.id)) {
        ids.add(item.id);
        result.push(item);
      }
    }
    if (attachedItemId && !ids.has(attachedItemId)) {
      const explicit = itemMap.get(attachedItemId);
      if (explicit) result.unshift(explicit);
    }
    return result;
  }, [activeThreadUserId, claims, items, itemMap, attachedItemId]);

  const threadMessages = useMemo(() => {
    if (!activeThreadUserId) return [];
    return messages.filter((m) => m.userId === activeThreadUserId);
  }, [messages, activeThreadUserId]);

  const totalAdminUnread = useMemo(
    () => adminThreads.reduce((sum, t) => sum + t.unreadCount, 0),
    [adminThreads]
  );

  // Mark incoming messages read whenever viewing an active thread.
  useEffect(() => {
    if (!activeThreadUserId) return;
    if (isAdmin && mobileView === 'list' && window.innerWidth < 1024) return;
    markThreadRead(activeThreadUserId);
  }, [activeThreadUserId, threadMessages.length, isAdmin, mobileView, markThreadRead]);

  // Scroll only the inner message pane (never hijack window scroll).
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeThreadUserId, threadMessages.length]);

  const attachedItem = attachedItemId ? itemMap.get(attachedItemId) ?? null : null;

  const selectAdminThread = (userId: string) => {
    setSelectedUserId(userId);
    setMobileView('thread');
    setSendError(null);
    setAttachedItemId(null);
    if (searchParams.has('user') || searchParams.has('item')) {
      setSearchParams({ user: userId }, { replace: true });
    }
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeThreadUserId || sending) return;
    const clean = draft.trim();
    if (!clean) {
      setSendError('Write a message before sending.');
      composerRef.current?.focus();
      return;
    }
    if (clean.length > MAX_MESSAGE_LEN) {
      setSendError(`Keep messages under ${MAX_MESSAGE_LEN.toLocaleString()} characters.`);
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      const res = await sendMessage(activeThreadUserId, clean, attachedItem?.id ?? null);
      if (!res.ok) {
        setSendError(res.error ?? 'Could not send message.');
        return;
      }
      setDraft('');
      setAttachedItemId(null);
      composerRef.current?.focus();
    } finally {
      setSending(false);
    }
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const lastOwnMessageId = useMemo(() => {
    if (!currentUser) return null;
    for (let i = threadMessages.length - 1; i >= 0; i--) {
      if (threadMessages[i].senderRole === currentUser.role) return threadMessages[i].id;
    }
    return null;
  }, [threadMessages, currentUser]);

  const remainingChars = MAX_MESSAGE_LEN - draft.length;

  return (
    <div className="flex min-h-[100svh] flex-col bg-[#f6f7f2]">
      <Header />

      <main className="mx-auto w-full max-w-[1280px] flex-1 px-6 py-6 sm:px-12 lg:px-20 lg:py-8">
        <div className="grid gap-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.025em] text-[#0a0a0a] sm:text-[34px]">
                {isAdmin ? 'Discipline Office Inbox' : 'Discipline Office Chat'}
              </h1>
              <p className="mt-1.5 text-[15px] text-[#454545]">
                {isAdmin
                  ? 'Direct channel with verified @dlsau.edu.ph students and faculty for claim follow-ups, drop-offs, and pickups.'
                  : 'Message the DLSAU Discipline Office custody desk at Life Science Building Room 102.'}
              </p>
            </div>
            {isAdmin && totalAdminUnread > 0 && (
              <StatusPill
                tone="green"
                label={`${totalAdminUnread} unread ${totalAdminUnread === 1 ? 'message' : 'messages'}`}
              />
            )}
          </div>

          <div
            className={`grid h-[min(640px,calc(100svh-200px))] min-h-[480px] grid-cols-1 overflow-hidden rounded-2xl border border-[var(--color-line-strong)] bg-white lg:h-[min(680px,calc(100svh-240px))] ${
              isAdmin ? 'lg:grid-cols-[340px_minmax(0,1fr)]' : 'lg:grid-cols-[310px_minmax(0,1fr)]'
            }`}
          >
            {/* Left Rail: Admin Inbox OR Student Desk Details */}
            {isAdmin ? (
              <aside
                aria-label="Campus message threads"
                className={`flex min-h-0 flex-col border-b border-[var(--color-line)] bg-[#f6f7f2] lg:border-r lg:border-b-0 ${
                  mobileView === 'thread' ? 'hidden lg:flex' : 'flex'
                }`}
              >
                <div className="grid gap-3 border-b border-[var(--color-line)] p-4">
                  <div className="grid gap-1.5">
                    <label htmlFor="inbox-search" className="sr-only">
                      Search campus accounts
                    </label>
                    <input
                      id="inbox-search"
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search name, Student ID, or email"
                      className="h-[44px] w-full rounded-lg border border-[var(--color-line-strong)] bg-white px-3 text-sm text-[#0a0a0a]"
                    />
                  </div>

                  <div
                    role="group"
                    aria-label="Filter inbox"
                    className="grid grid-cols-3 gap-0.5 rounded-[9px] bg-[#ecefe7] p-0.5"
                  >
                    {(
                      [
                        ['threads', 'Active'],
                        ['unread', `Unread${totalAdminUnread > 0 ? ` (${totalAdminUnread})` : ''}`],
                        ['all', 'All users'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={inboxTab === key}
                        onClick={() => startTransition(() => setInboxTab(key))}
                        className={`min-h-[44px] rounded-[7px] px-1 text-[13px] font-medium transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer ${
                          inboxTab === key
                            ? 'bg-white text-[#0a0a0a] shadow-[0_1px_2px_rgba(10,10,10,0.08)]'
                            : 'text-[#454545] hover:text-[#0a0a0a]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  role="listbox"
                  aria-label="Conversations"
                  className="grid flex-1 grid-cols-1 content-start gap-1 overflow-x-hidden overflow-y-auto p-2 [scrollbar-color:rgba(10,10,10,0.22)_transparent] [scrollbar-width:thin]"
                >
                  {filteredThreads.length === 0 ? (
                    <div className="grid justify-items-center gap-2 px-4 py-10 text-center">
                      <p className="text-sm text-[#454545]">
                        {inboxTab === 'unread'
                          ? 'All campus messages have been read.'
                          : inboxTab === 'threads'
                            ? 'No active threads yet. Switch to All users to start a conversation.'
                            : 'No campus accounts match your search.'}
                      </p>
                      {inboxTab !== 'all' && (
                        <button
                          type="button"
                          onClick={() => setInboxTab('all')}
                          className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--color-line-strong)] bg-white px-3.5 text-xs font-medium text-[#0a0a0a] hover:bg-[#ecefe7] cursor-pointer"
                        >
                          Browse all users
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredThreads.map(({ profile, lastMessage, unreadCount }) => {
                      const isSelected = activeThreadProfile?.id === profile.id;
                      return (
                        <button
                          key={profile.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => selectAdminThread(profile.id)}
                          className={`grid w-full grid-cols-[44px_minmax(0,1fr)] items-start gap-3 rounded-[10px] border px-3 py-3 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-[var(--color-line-strong)] bg-white'
                              : 'border-transparent hover:bg-white/70'
                          }`}
                        >
                          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-[var(--color-line)] bg-[#f6f7f2] font-mono text-xs font-medium text-[#1f6b3a]">
                            {initialsOf(profile.fullName)}
                          </span>
                          <span className="grid min-w-0 grid-cols-1 gap-0.5">
                            <span className="flex items-center justify-between gap-2">
                              <span className="truncate text-[14.5px] font-semibold text-[#0a0a0a]">
                                {profile.fullName}
                              </span>
                              {lastMessage && (
                                <span className="shrink-0 font-mono text-[11px] text-[#454545]">
                                  {formatShortStamp(lastMessage.createdAt)}
                                </span>
                              )}
                            </span>
                            <span className="truncate text-xs text-[#454545]">
                              {profile.program} · {profile.college}
                              {profile.studentId ? ` · ${profile.studentId}` : ''}
                            </span>
                            <span className="mt-0.5 flex items-center justify-between gap-2">
                              <span
                                className={`truncate text-[13px] ${
                                  unreadCount > 0 ? 'font-medium text-[#0a0a0a]' : 'text-[#525252]'
                                }`}
                              >
                                {lastMessage
                                  ? `${lastMessage.senderRole === 'admin' ? 'DO: ' : ''}${lastMessage.body}`
                                  : 'No messages yet'}
                              </span>
                              {unreadCount > 0 && (
                                <span className="grid min-h-[20px] min-w-[20px] shrink-0 place-items-center rounded-full bg-[#1f6b3a] px-1.5 font-mono text-[11px] font-medium text-white">
                                  {unreadCount > 9 ? '9+' : unreadCount}
                                </span>
                              )}
                            </span>
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </aside>
            ) : (
              <aside
                aria-label="Discipline Office details"
                className="hidden min-h-0 flex-col justify-between border-r border-[var(--color-line)] bg-[#f6f7f2] lg:flex"
              >
                <div className="grid gap-4 p-5">
                  <div className="flex items-center gap-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#134e3a] font-mono text-xs font-semibold text-[#daef8a]">
                      DO
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold leading-tight text-[#0a0a0a]">
                        Discipline Office
                      </h2>
                      <p className="mt-0.5 text-xs text-[#454545]">DLSAU Custody Desk</p>
                    </div>
                  </div>

                  <dl className="grid gap-2.5 border-y border-[var(--color-line)] py-3.5 text-sm">
                    <div className="flex items-start gap-2.5">
                      <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#1f6b3a]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs text-[#454545]">Office location</dt>
                        <dd className="font-medium text-[#0a0a0a]">Life Science Building, Room 102</dd>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#1f6b3a]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs text-[#454545]">Desk hours</dt>
                        <dd className="font-medium text-[#0a0a0a]">Mon–Fri, 8:00 AM–5:00 PM</dd>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#1f6b3a]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs text-[#454545]">Privacy</dt>
                        <dd className="text-[13px] text-[#454545]">
                          Visible only to you and authorized DO Admins under RA 10173.
                        </dd>
                      </div>
                    </div>
                  </dl>

                  {contextItems.length > 0 && (
                    <div className="grid gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[13px] font-semibold text-[#0a0a0a]">
                          Reference an item
                        </h3>
                        <span className="font-mono text-[11px] text-[#454545]">Optional</span>
                      </div>
                      <div className="grid max-h-[250px] gap-1 overflow-y-auto [scrollbar-color:rgba(10,10,10,0.22)_transparent] [scrollbar-width:thin]">
                        {contextItems.map((item) => {
                          const active = attachedItem?.id === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setAttachedItemId(active ? null : item.id)}
                              className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                                active
                                  ? 'border-[#1f6b3a] bg-[#e7f3ea] text-[#15522b]'
                                  : 'border-transparent bg-white text-[#0a0a0a] hover:border-[var(--color-line)]'
                              }`}
                            >
                              <span className="min-w-0 truncate font-medium">{item.name}</span>
                              <span className="shrink-0 font-mono text-[11px] opacity-80">
                                {item.referenceCode}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="border-t border-[var(--color-line)] px-5 py-3.5 text-xs text-[#454545]">
                  Need to file a new report or claim?{' '}
                  <Link
                    to="/feed"
                    viewTransition
                    onPointerEnter={() => preloadRoute('/feed')}
                    className="font-medium text-[#1f6b3a] underline-offset-4 hover:underline"
                  >
                    Open Campus Feed
                  </Link>
                </div>
              </aside>
            )}

            {/* Right Main Thread Pane */}
            <section
              aria-label="Message thread"
              className={`flex min-h-0 flex-col bg-white ${
                isAdmin && mobileView === 'list' ? 'hidden lg:flex' : 'flex'
              }`}
            >
              {isAdmin && !activeThreadProfile ? (
                <div className="m-auto grid max-w-[36ch] justify-items-center gap-2 px-6 py-12 text-center">
                  <MessageSquare className="h-7 w-7 text-[#1f6b3a]" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#0a0a0a]">Select a conversation</h2>
                  <p className="text-sm text-[#454545]">
                    Choose a student or faculty account from the inbox to read messages or send a custody update.
                  </p>
                </div>
              ) : (
                <>
                  {/* Thread Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line)] bg-[#f6f7f2] px-4 py-3 sm:px-6">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setMobileView('list')}
                          aria-label="Back to inbox"
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-[var(--color-line-strong)] bg-white text-[#0a0a0a] hover:bg-[#ecefe7] lg:hidden cursor-pointer"
                        >
                          <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />
                        </button>
                      )}
                      <span
                        aria-hidden="true"
                        className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg font-mono text-xs font-semibold ${
                          isAdmin
                            ? 'border border-[var(--color-line)] bg-white text-[#1f6b3a]'
                            : 'bg-[#134e3a] text-[#daef8a]'
                        }`}
                      >
                        {isAdmin ? initialsOf(activeThreadProfile?.fullName ?? 'DL') : 'DO'}
                      </span>
                      <div className="min-w-0">
                        <h2 className="truncate text-[16px] font-semibold leading-tight text-[#0a0a0a]">
                          {isAdmin ? activeThreadProfile?.fullName : 'Discipline Office · LSB Room 102'}
                        </h2>
                        <p className="mt-0.5 truncate text-xs text-[#454545]">
                          {isAdmin && activeThreadProfile
                            ? `${activeThreadProfile.program} · ${activeThreadProfile.college}${
                                activeThreadProfile.studentId ? ` · ${activeThreadProfile.studentId}` : ''
                              }`
                            : 'Mon–Fri, 8:00 AM–5:00 PM · Direct custody support'}
                        </p>
                      </div>
                    </div>

                    {isAdmin && activeThreadProfile ? (
                      <Link
                        to={`/admin/users?user=${encodeURIComponent(activeThreadProfile.id)}`}
                        viewTransition
                        onPointerEnter={() => preloadRoute('/admin/users')}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--color-line-strong)] bg-white px-3 text-xs font-medium text-[#0a0a0a] transition-colors hover:bg-[#ecefe7]"
                      >
                        <UserRound className="h-3.5 w-3.5 text-[#1f6b3a]" aria-hidden="true" />
                        <span>Account Profile</span>
                      </Link>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e7f3ea] px-2.5 py-1 text-xs font-medium text-[#15522b]">
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#1f6b3a]" />
                        Direct channel
                      </span>
                    )}
                  </div>

                  {/* Messages Feed */}
                  <div
                    ref={logRef}
                    role="log"
                    aria-live="polite"
                    aria-label="Conversation messages"
                    className="flex-1 overflow-x-hidden overflow-y-auto px-4 py-5 sm:px-6 [scrollbar-color:rgba(10,10,10,0.22)_transparent] [scrollbar-width:thin]"
                  >
                    {threadMessages.length === 0 ? (
                      <div className="mx-auto my-auto grid max-w-[44ch] justify-items-center gap-3 py-10 text-center">
                        <span className="grid h-12 w-12 place-items-center rounded-xl bg-[#e7f3ea] text-[#1f6b3a]">
                          <MessageSquare className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <h3 className="text-base font-semibold text-[#0a0a0a]">
                          {isAdmin
                            ? `Start a conversation with ${activeThreadProfile?.fullName ?? 'this member'}`
                            : 'Ask the Discipline Office'}
                        </h3>
                        <p className="text-sm leading-relaxed text-[#454545]">
                          {isAdmin
                            ? 'Send pickup instructions, request clarifying proof, or coordinate an LSB Room 102 drop-off.'
                            : 'Use this private channel for claim verification follow-ups, drop-off questions, or pickup schedules at LSB Room 102.'}
                        </p>
                        {!isAdmin && (
                          <div className="mt-1 flex flex-wrap justify-center gap-2">
                            {STUDENT_PROMPTS.map((prompt) => (
                              <button
                                key={prompt}
                                type="button"
                                onClick={() => {
                                  setDraft(prompt);
                                  composerRef.current?.focus();
                                }}
                                className="min-h-[44px] rounded-lg border border-[var(--color-line-strong)] bg-[#f6f7f2] px-3.5 py-2 text-left text-xs font-medium text-[#0a0a0a] transition-colors hover:bg-[#ecefe7] cursor-pointer"
                              >
                                {prompt}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-1">
                        {threadMessages.map((msg, idx) => {
                          const prev = threadMessages[idx - 1];
                          const dayChanged =
                            !prev || msg.createdAt.slice(0, 10) !== prev.createdAt.slice(0, 10);
                          const senderChanged = !prev || prev.senderRole !== msg.senderRole || dayChanged;
                          const isOwn = msg.senderRole === currentUser?.role;
                          const refItem = msg.itemId ? itemMap.get(msg.itemId) : undefined;
                          const showReceipt = isOwn && msg.id === lastOwnMessageId;
                          const isLiveArrival = (Date.parse(msg.createdAt) || 0) >= mountTimeRef.current;

                          return (
                            <div key={msg.id} className={isLiveArrival ? 'll-msg-enter' : undefined}>
                              {dayChanged && (
                                <div className="my-4 flex items-center gap-3">
                                  <span aria-hidden="true" className="h-px flex-1 bg-[var(--color-line)]" />
                                  <span className="font-mono text-[11px] font-medium text-[#525252]">
                                    {formatDayLabel(msg.createdAt)}
                                  </span>
                                  <span aria-hidden="true" className="h-px flex-1 bg-[var(--color-line)]" />
                                </div>
                              )}

                              <div
                                className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'} ${
                                  senderChanged ? 'mt-3' : 'mt-1'
                                }`}
                              >
                                {senderChanged && (
                                  <span className="mb-1 px-1 text-[11.5px] font-medium text-[#525252]">
                                    {isOwn
                                      ? isAdmin
                                        ? 'Discipline Office (You)'
                                        : 'You'
                                      : msg.senderRole === 'admin'
                                        ? 'Discipline Office'
                                        : activeThreadProfile?.fullName ?? 'Campus member'}
                                  </span>
                                )}

                                <div
                                  className={`max-w-[min(85%,56ch)] rounded-2xl px-4 py-2.5 text-[14.5px] leading-relaxed ${
                                    isOwn
                                      ? 'rounded-br-md bg-[#134e3a] text-white'
                                      : 'rounded-bl-md border border-[var(--color-line)] bg-[#f6f7f2] text-[#0a0a0a]'
                                  }`}
                                >
                                  {refItem && (
                                    <Link
                                      to={`/feed?inspect=${encodeURIComponent(refItem.id)}`}
                                      viewTransition
                                      onPointerEnter={() => preloadRoute('/feed')}
                                      className={`mb-2 inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[11px] underline-offset-2 transition-opacity hover:underline ${
                                        isOwn
                                          ? 'bg-white/14 text-[#daef8a] hover:bg-white/20'
                                          : 'bg-[#e7f3ea] text-[#15522b] hover:bg-[#d8ecde]'
                                      }`}
                                    >
                                      <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                                      <span className="truncate">
                                        {refItem.referenceCode} · {refItem.name}
                                      </span>
                                    </Link>
                                  )}
                                  <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                                  <div
                                    className={`mt-1.5 flex items-center justify-end gap-2 font-mono text-[10.5px] ${
                                      isOwn ? 'text-[#d6e7dd]' : 'text-[#525252]'
                                    }`}
                                  >
                                    <span>{formatTime(msg.createdAt)}</span>
                                    {showReceipt && (
                                      <span>· {msg.readAt ? 'Seen' : 'Sent'}</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Composer */}
                  <form
                    onSubmit={handleSubmit}
                    noValidate
                    className="grid gap-2.5 border-t border-[var(--color-line)] bg-[#f6f7f2] p-3.5 sm:px-5 sm:py-4"
                  >
                    {(attachedItem || contextItems.length > 0) && (
                      <div
                        className={`flex flex-wrap items-center gap-2 ${
                          !attachedItem && !isAdmin ? 'lg:hidden' : ''
                        }`}
                      >
                        {attachedItem ? (
                          <span className="inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-lg border border-[#b7d9c2] bg-[#e7f3ea] pl-3 font-mono text-xs text-[#15522b]">
                            <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              {attachedItem.referenceCode} · {attachedItem.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => setAttachedItemId(null)}
                              aria-label="Remove item reference"
                              className="grid h-11 w-11 shrink-0 place-items-center rounded-r-lg text-[#15522b] hover:bg-[#d8ecde] cursor-pointer"
                            >
                              <X className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </span>
                        ) : (
                          <>
                            <label htmlFor="chat-item-ref" className="sr-only">
                              Reference an item
                            </label>
                            <select
                              id="chat-item-ref"
                              value={attachedItemId ?? ''}
                              onChange={(e) => setAttachedItemId(e.target.value || null)}
                              className="h-[44px] max-w-full rounded-lg border border-[var(--color-line-strong)] bg-white px-3 text-xs text-[#0a0a0a]"
                            >
                              <option value="">Reference an item (optional)</option>
                              {contextItems.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.referenceCode} · {item.name}
                                </option>
                              ))}
                            </select>
                          </>
                        )}
                      </div>
                    )}

                    {sendError && (
                      <p
                        role="alert"
                        className="flex items-center gap-2 rounded-lg border border-[#f5b5b5] bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#991b1b]"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{sendError}</span>
                      </p>
                    )}

                    <div className="flex items-end gap-2.5">
                      <label htmlFor="chat-composer" className="sr-only">
                        Write a message
                      </label>
                      <textarea
                        ref={composerRef}
                        id="chat-composer"
                        rows={2}
                        value={draft}
                        maxLength={MAX_MESSAGE_LEN}
                        disabled={sending}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          if (sendError && e.target.value.trim()) setSendError(null);
                        }}
                        onKeyDown={handleComposerKeyDown}
                        placeholder={
                          isAdmin
                            ? `Reply to ${activeThreadProfile?.fullName ?? 'account'}…`
                            : 'Write a message to the Discipline Office…'
                        }
                        className="min-h-[48px] max-h-[140px] min-w-0 flex-1 resize-y rounded-xl border border-[var(--color-line-strong)] bg-white px-3.5 py-2.5 text-[15px] leading-snug text-[#0a0a0a] transition-colors hover:border-black/35 focus:border-[#1f6b3a] focus:outline-none focus:ring-2 focus:ring-[#1f6b3a]/20 disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        disabled={sending || !draft.trim()}
                        className="inline-flex h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#1f6b3a] px-4 text-sm font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#19562e] active:scale-[0.985] disabled:opacity-45 cursor-pointer sm:px-5"
                      >
                        <SendHorizontal className="h-4 w-4" aria-hidden="true" />
                        <span className="hidden sm:inline">{sending ? 'Sending…' : 'Send'}</span>
                        <span className="sr-only sm:hidden">Send message</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 px-0.5 text-[11.5px] text-[#525252]">
                      <span>Press Enter to send · Shift+Enter for new line</span>
                      {draft.length >= 1500 && (
                        <span
                          className={`font-mono ${
                            remainingChars < 100 ? 'font-medium text-[#b91c1c]' : ''
                          }`}
                        >
                          {draft.length} / {MAX_MESSAGE_LEN}
                        </span>
                      )}
                    </div>
                  </form>
                </>
              )}
            </section>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
