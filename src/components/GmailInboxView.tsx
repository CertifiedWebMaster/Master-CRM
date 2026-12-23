import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Inbox,
  Mail,
  MailOpen,
  Pencil,
  RefreshCw,
  Reply,
  Search,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import {
  getGmailProfile,
  GmailApiError,
  type GmailMessageSummary,
  type GmailProfile,
  listGmailMessages,
  sendGmailMessage,
  setGmailMessageReadState,
  trashGmailMessage,
} from '../lib/googleGmail';

interface GmailInboxViewProps {
  accessToken: string | null;
  onReconnectGoogle: () => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'warn') => void;
  onStatusReport?: (status: { state: 'ok' | 'error'; code?: number; message: string }) => void;
}

type PendingGmailAction =
  | { type: 'send'; to: string; subject: string; body: string; threadId?: string }
  | { type: 'trash'; message: GmailMessageSummary }
  | { type: 'toggle_read'; message: GmailMessageSummary }
  | null;

const FOLDERS: { id: string; label: string; icon: typeof Inbox }[] = [
  { id: 'INBOX', label: 'Inbox', icon: Inbox },
  { id: 'SENT', label: 'Sent', icon: Send },
  { id: 'STARRED', label: 'Starred', icon: Star },
  { id: 'TRASH', label: 'Trash', icon: Trash2 },
  { id: 'ALL', label: 'All Mail', icon: Mail },
];

export function GmailInboxView({
  accessToken,
  onReconnectGoogle,
  onToast,
  onStatusReport,
}: GmailInboxViewProps) {
  const [profile, setProfile] = useState<GmailProfile | null>(null);
  const [folder, setFolder] = useState('INBOX');
  const [searchQuery, setSearchQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [activeMsg, setActiveMsg] = useState<GmailMessageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<GmailApiError | Error | null>(null);

  const [showCompose, setShowCompose] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [replyThreadId, setReplyThreadId] = useState<string | undefined>(undefined);
  const [pendingAction, setPendingAction] = useState<PendingGmailAction>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadInbox = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setApiError(null);
    try {
      const [prof, msgs] = await Promise.all([
        getGmailProfile(accessToken),
        listGmailMessages(accessToken, {
          labelId: folder,
          q: appliedQuery,
          maxResults: 25,
        }),
      ]);
      setProfile(prof);
      setMessages(msgs);
      if (msgs.length > 0 && (!activeMsg || !msgs.some((m) => m.id === activeMsg.id))) {
        setActiveMsg(msgs[0]);
      } else if (msgs.length === 0) {
        setActiveMsg(null);
      }
      onStatusReport?.({
        state: 'ok',
        message: `Connected to ${prof.emailAddress} (${msgs.length} emails loaded).`,
      });
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setApiError(errObj);
      const code = err instanceof GmailApiError ? err.status : undefined;
      onStatusReport?.({ state: 'error', code, message: errObj.message });
    } finally {
      setLoading(false);
    }
  }, [accessToken, folder, appliedQuery, activeMsg?.id, onStatusReport]);

  useEffect(() => {
    loadInbox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, folder, appliedQuery]);

  const executeConfirmed = async () => {
    if (!pendingAction || !accessToken) return;
    setActionBusy(true);
    try {
      if (pendingAction.type === 'send') {
        await sendGmailMessage(accessToken, {
          to: pendingAction.to,
          subject: pendingAction.subject,
          body: pendingAction.body,
          threadId: pendingAction.threadId,
        });
        setShowCompose(false);
        setComposeTo('');
        setComposeSubject('');
        setComposeBody('');
        setReplyThreadId(undefined);
        onToast('Email sent via Gmail.', 'success');
        await loadInbox();
      } else if (pendingAction.type === 'trash') {
        await trashGmailMessage(accessToken, pendingAction.message.id);
        onToast('Email moved to Gmail Trash.', 'success');
        setActiveMsg(null);
        await loadInbox();
      } else if (pendingAction.type === 'toggle_read') {
        const markRead = pendingAction.message.unread;
        await setGmailMessageReadState(accessToken, pendingAction.message.id, markRead);
        setMessages((prev) =>
          prev.map((m) => (m.id === pendingAction.message.id ? { ...m, unread: !markRead } : m)),
        );
        setActiveMsg((curr) =>
          curr?.id === pendingAction.message.id ? { ...curr, unread: !markRead } : curr,
        );
        onToast(markRead ? 'Marked as read.' : 'Marked as unread.', 'success');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gmail action failed.', 'error');
    } finally {
      setActionBusy(false);
      setPendingAction(null);
    }
  };

  const openReply = (msg: GmailMessageSummary) => {
    const emailMatch = msg.from.match(/<([^>]+)>/);
    const addr = emailMatch ? emailMatch[1] : msg.from;
    setComposeTo(addr);
    setComposeSubject(msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`);
    setComposeBody('');
    setReplyThreadId(msg.threadId);
    setShowCompose(true);
  };

  const GoogleSignInButton = () => (
    <button
      type="button"
      onClick={onReconnectGoogle}
      className="inline-flex items-center gap-3 rounded-xl bg-white px-5 py-3 text-sm font-medium text-[#1f1f1f] shadow-lg hover:bg-neutral-100 transition-colors cursor-pointer"
    >
      <svg className="h-5 w-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      </svg>
      <span>Sign in with Google</span>
    </button>
  );

  if (!accessToken) {
    return (
      <div className="omni-surface-3d rounded-2xl p-10 flex flex-col items-center justify-center text-center max-w-2xl mx-auto my-8 space-y-5">
        <div className="h-14 w-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center">
          <Mail className="h-7 w-7 text-[#00e887]" />
        </div>
        <div>
          <h2 className="text-2xl font-semibold text-[#eefbf4]">Connect your Gmail Inbox</h2>
          <p className="text-sm text-[#98b4a6] mt-2 max-w-md mx-auto leading-relaxed">
            Sign in with Google to view your real Gmail messages, search threads, reply, compose emails, and organize mail directly inside OmniReach. Your session token stays strictly in memory.
          </p>
        </div>
        <GoogleSignInButton />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="omni-surface-3d rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[#00e887]">Live Gmail Inbox</div>
          <h2 className="text-xl font-semibold text-[#eefbf4] truncate">
            {profile?.emailAddress || 'Gmail'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedQuery(searchQuery);
            }}
            className="relative"
          >
            <Search className="h-3.5 w-3.5 text-[#617d70] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Gmail..."
              className="omni-input rounded-xl pl-8 pr-3 py-2 text-xs w-48 sm:w-60"
            />
          </form>

          <button
            type="button"
            onClick={loadInbox}
            disabled={loading}
            className="omni-btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setReplyThreadId(undefined);
              setComposeTo('');
              setComposeSubject('');
              setComposeBody('');
              setShowCompose(true);
            }}
            className="omni-btn-primary rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Compose</span>
          </button>
        </div>
      </div>

      {/* API Error Banner */}
      {apiError && (
        <div className="rounded-2xl border border-red-500/40 bg-red-950/50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-red-100">
            <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <span>{apiError.message}</span>
          </div>
          {apiError instanceof GmailApiError && apiError.status === 401 && (
            <GoogleSignInButton />
          )}
        </div>
      )}

      {/* 3-Pane Gmail Client */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[calc(100vh-220px)]">
        {/* Folders */}
        <div className="lg:col-span-2 omni-surface rounded-2xl p-3 space-y-1">
          {FOLDERS.map((f) => {
            const Icon = f.icon;
            const active = folder === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFolder(f.id);
                  setActiveMsg(null);
                }}
                className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-emerald-500/20 text-[#00e887] border border-emerald-500/35'
                    : 'text-[#98b4a6] hover:bg-white/[0.04] hover:text-[#eefbf4] border border-transparent'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{f.label}</span>
              </button>
            );
          })}
        </div>

        {/* Message List */}
        <div className="lg:col-span-4 omni-surface rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-emerald-500/15 text-xs text-[#98b4a6] flex items-center justify-between">
            <span>{folder}</span>
            <span className="font-mono omni-tabular">{messages.length} messages</span>
          </div>

          <div className="flex-1 overflow-y-auto omni-scrollbar divide-y divide-emerald-500/10 max-h-[620px]">
            {loading && messages.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#79998a]">Loading emails from Gmail...</div>
            ) : messages.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#79998a]">
                No emails found in {folder}{appliedQuery ? ` matching "${appliedQuery}"` : ''}.
              </div>
            ) : (
              messages.map((msg) => {
                const selected = activeMsg?.id === msg.id;
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => setActiveMsg(msg)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer ${
                      selected ? 'bg-emerald-500/12' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs truncate ${
                          msg.unread ? 'font-bold text-[#eefbf4]' : 'font-medium text-[#b5d6c5]'
                        }`}
                      >
                        {msg.from}
                      </span>
                      {msg.unread && (
                        <span className="h-2 w-2 rounded-full bg-[#00e887] shrink-0" />
                      )}
                    </div>
                    <div className={`text-xs mt-1 truncate ${msg.unread ? 'font-semibold text-[#eefbf4]' : 'text-[#98b4a6]'}`}>
                      {msg.subject}
                    </div>
                    <div className="text-[11px] text-[#79998a] mt-1 line-clamp-2">{msg.snippet}</div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Message Reader */}
        <div className="lg:col-span-6 omni-surface rounded-2xl p-6 flex flex-col">
          {!activeMsg ? (
            <div className="flex-1 flex items-center justify-center text-sm text-[#79998a]">
              Select an email to read it here.
            </div>
          ) : (
            <div className="space-y-4 flex-1 flex flex-col">
              <div className="border-b border-emerald-500/15 pb-4 space-y-2">
                <h3 className="text-xl font-semibold text-[#eefbf4]">{activeMsg.subject}</h3>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#98b4a6]">
                  <div>
                    <div>From: <span className="text-[#eefbf4]">{activeMsg.from}</span></div>
                    {activeMsg.to && <div>To: <span className="text-[#b5d6c5]">{activeMsg.to}</span></div>}
                  </div>
                  <div className="font-mono text-[11px] text-[#79998a]">{activeMsg.date}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openReply(activeMsg)}
                  className="omni-btn-primary rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Reply className="h-3.5 w-3.5" />
                  <span>Reply</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingAction({ type: 'toggle_read', message: activeMsg })}
                  className="omni-btn-secondary rounded-xl px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {activeMsg.unread ? <MailOpen className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}
                  <span>{activeMsg.unread ? 'Mark Read' : 'Mark Unread'}</span>
                </button>
                {folder !== 'TRASH' && (
                  <button
                    type="button"
                    onClick={() => setPendingAction({ type: 'trash', message: activeMsg })}
                    className="omni-btn-secondary rounded-xl px-3.5 py-2 text-xs text-red-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Move to Trash</span>
                  </button>
                )}
              </div>

              <div className="flex-1 rounded-2xl bg-black/40 border border-emerald-500/15 p-5 text-sm text-[#e6f7ee] leading-relaxed whitespace-pre-wrap overflow-y-auto omni-scrollbar max-h-[460px]">
                {activeMsg.bodyText}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Compose / Reply Modal */}
      {showCompose && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="omni-surface-3d rounded-2xl w-full max-w-xl p-6 space-y-4 border border-emerald-500/30">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#eefbf4]">
                {replyThreadId ? 'Reply via Gmail' : 'New Gmail Message'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCompose(false)}
                className="text-[#98b4a6] hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              type="email"
              value={composeTo}
              onChange={(e) => setComposeTo(e.target.value)}
              placeholder="Recipient email"
              className="omni-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
            <input
              type="text"
              value={composeSubject}
              onChange={(e) => setComposeSubject(e.target.value)}
              placeholder="Subject"
              className="omni-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
            <textarea
              rows={7}
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              placeholder="Write your email message..."
              className="omni-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCompose(false)}
                className="omni-btn-secondary rounded-xl px-4 py-2 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!composeTo.trim() || !composeSubject.trim() || !composeBody.trim()}
                onClick={() =>
                  setPendingAction({
                    type: 'send',
                    to: composeTo.trim(),
                    subject: composeSubject.trim(),
                    body: composeBody.trim(),
                    threadId: replyThreadId,
                  })
                }
                className="omni-btn-primary rounded-xl px-5 py-2 text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send Email</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Dialog for Mutating Gmail Actions */}
      <ConfirmDialog
        open={pendingAction !== null}
        title={
          pendingAction?.type === 'send'
            ? 'Send email via Gmail?'
            : pendingAction?.type === 'trash'
              ? 'Move email to Gmail Trash?'
              : pendingAction?.message.unread
                ? 'Mark email as read?'
                : 'Mark email as unread?'
        }
        description={
          pendingAction?.type === 'send'
            ? `Send "${pendingAction.subject}" to ${pendingAction.to} from ${profile?.emailAddress || 'your Gmail account'}?`
            : pendingAction?.type === 'trash'
              ? `Move "${pendingAction.message.subject}" from ${pendingAction.message.from} to Trash?`
              : `Update read status for "${pendingAction?.message.subject}" in Gmail?`
        }
        confirmLabel={
          pendingAction?.type === 'send'
            ? 'Send Email'
            : pendingAction?.type === 'trash'
              ? 'Move to Trash'
              : 'Update'
        }
        destructive={pendingAction?.type === 'trash'}
        busy={actionBusy}
        onCancel={() => setPendingAction(null)}
        onConfirm={executeConfirmed}
      />
    </div>
  );
}
