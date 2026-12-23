import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Hash,
  Plus,
  RefreshCw,
  Send,
  ThumbsUp,
  Trash2,
  Users,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import {
  addMessageReaction,
  CHAT_CONSOLE_CONFIG_URL,
  createChatSpace,
  deleteSpaceMessage,
  GoogleChatApiError,
  GoogleChatMembership,
  GoogleChatMessage,
  GoogleChatSpace,
  listChatSpaces,
  listSpaceMembers,
  listSpaceMessages,
  sendSpaceMessage,
} from '../lib/googleChat';

interface TeamChatViewProps {
  accessToken: string | null;
  onReconnectGoogle: () => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'warn') => void;
  onStatusReport?: (status: { state: 'ok' | 'error'; code?: number; message: string }) => void;
}

type PendingAction =
  | { type: 'send_message'; text: string }
  | { type: 'create_space'; displayName: string; description: string }
  | { type: 'delete_message'; message: GoogleChatMessage }
  | { type: 'react_message'; message: GoogleChatMessage; emoji: string }
  | null;

export function TeamChatView({
  accessToken,
  onReconnectGoogle,
  onToast,
  onStatusReport,
}: TeamChatViewProps) {
  const [spaces, setSpaces] = useState<GoogleChatSpace[]>([]);
  const [activeSpace, setActiveSpace] = useState<GoogleChatSpace | null>(null);
  const [messages, setMessages] = useState<GoogleChatMessage[]>([]);
  const [members, setMembers] = useState<GoogleChatMembership[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [apiError, setApiError] = useState<GoogleChatApiError | Error | null>(null);

  const [draftMessage, setDraftMessage] = useState('');
  const [showNewSpace, setShowNewSpace] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [newSpaceDesc, setNewSpaceDesc] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadSpaces = useCallback(async () => {
    if (!accessToken) return;
    setLoadingSpaces(true);
    setApiError(null);
    try {
      const list = await listChatSpaces(accessToken);
      setSpaces(list);
      if (list.length > 0 && !activeSpace) {
        setActiveSpace(list[0]);
      }
      onStatusReport?.({
        state: 'ok',
        message: `Connected — ${list.length} space${list.length === 1 ? '' : 's'} accessible.`,
      });
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error(String(err));
      setApiError(errorObj);
      const code = err instanceof GoogleChatApiError ? err.status : undefined;
      onStatusReport?.({
        state: 'error',
        code,
        message: errorObj.message,
      });
    } finally {
      setLoadingSpaces(false);
    }
  }, [accessToken, activeSpace, onStatusReport]);

  const loadActiveSpaceData = useCallback(
    async (space: GoogleChatSpace) => {
      if (!accessToken) return;
      setLoadingMessages(true);
      setApiError(null);
      try {
        const [msgs, mems] = await Promise.all([
          listSpaceMessages(accessToken, space.name),
          listSpaceMembers(accessToken, space.name).catch(() => []),
        ]);
        setMessages(msgs);
        setMembers(mems);
      } catch (err) {
        setApiError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        setLoadingMessages(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    loadSpaces();
  }, [accessToken]);

  useEffect(() => {
    if (activeSpace && accessToken) {
      loadActiveSpaceData(activeSpace);
    } else {
      setMessages([]);
      setMembers([]);
    }
  }, [activeSpace?.name, accessToken]);

  const executeConfirmedAction = async () => {
    if (!pendingAction || !accessToken) return;
    setActionBusy(true);
    try {
      if (pendingAction.type === 'send_message' && activeSpace) {
        await sendSpaceMessage(accessToken, activeSpace.name, pendingAction.text);
        setDraftMessage('');
        await loadActiveSpaceData(activeSpace);
        onToast('Message sent to Google Chat space.', 'success');
      } else if (pendingAction.type === 'create_space') {
        const created = await createChatSpace(accessToken, {
          displayName: pendingAction.displayName,
          description: pendingAction.description,
        });
        setShowNewSpace(false);
        setNewSpaceName('');
        setNewSpaceDesc('');
        await loadSpaces();
        setActiveSpace(created);
        onToast(`Created Google Chat space "${created.displayName || pendingAction.displayName}".`, 'success');
      } else if (pendingAction.type === 'delete_message' && activeSpace) {
        await deleteSpaceMessage(accessToken, pendingAction.message.name);
        await loadActiveSpaceData(activeSpace);
        onToast('Message deleted from Google Chat.', 'success');
      } else if (pendingAction.type === 'react_message' && activeSpace) {
        await addMessageReaction(accessToken, pendingAction.message.name, pendingAction.emoji);
        await loadActiveSpaceData(activeSpace);
        onToast('Reaction added.', 'success');
      }
      setPendingAction(null);
    } catch (err) {
      setApiError(err instanceof Error ? err : new Error(String(err)));
      onToast(err instanceof Error ? err.message : 'Google Chat action failed.', 'error');
      setPendingAction(null);
    } finally {
      setActionBusy(false);
    }
  };

  if (!accessToken) {
    return (
      <div className="omni-surface-3d rounded-2xl p-8 max-w-2xl mx-auto text-center space-y-4">
        <Users className="h-10 w-10 text-[#00e887] mx-auto" />
        <h2 className="text-xl font-semibold text-[#eefbf4]">Reconnect Google Chat</h2>
        <p className="text-sm leading-relaxed text-[#98b4a6]">
          Your Google Chat access token is held only in memory and expires after a session refresh. Reconnect your Google Workspace account to view and message your internal team spaces.
        </p>
        <button
          type="button"
          onClick={onReconnectGoogle}
          className="omni-btn-primary rounded-xl px-5 py-2.5 text-sm cursor-pointer"
        >
          Reconnect Google Account
        </button>
      </div>
    );
  }

  const chatErr = apiError instanceof GoogleChatApiError ? apiError : null;

  return (
    <div className="space-y-4">
      {/* Live Setup Prerequisites & Honest API Error Banner */}
      {apiError && (
        <div className="omni-surface rounded-2xl p-5 border border-amber-500/40 bg-amber-500/10 space-y-3">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-sm">
              <div className="font-semibold text-amber-100">
                {chatErr?.appNotConfigured
                  ? 'Google Chat app configuration required'
                  : chatErr?.needsReauth
                    ? 'Google Chat session expired'
                    : chatErr?.requiresWorkspace
                      ? 'Business or Enterprise Google Workspace account required'
                      : 'Google Chat API response'}
              </div>
              <p className="text-xs leading-relaxed text-amber-200/90 break-words">
                {apiError.message}
              </p>
              <p className="text-xs text-[#98b4a6]">
                Google Chat API user access requires (1) a Business or Enterprise Google Workspace account (consumer @gmail.com accounts are not supported) and (2) completing the one-time Chat app setup (App name, Avatar URL, Description) in Google Cloud Console.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 pl-8">
            <a
              href={CHAT_CONSOLE_CONFIG_URL}
              target="_blank"
              rel="noreferrer"
              className="omni-btn-primary rounded-xl px-4 py-2 text-xs inline-flex items-center gap-1.5"
            >
              <span>Open Google Chat Console Setup</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={loadSpaces}
              className="omni-btn-secondary rounded-xl px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Connection</span>
            </button>
            {chatErr?.needsReauth && (
              <button
                type="button"
                onClick={onReconnectGoogle}
                className="omni-btn-secondary rounded-xl px-4 py-2 text-xs cursor-pointer"
              >
                Re-authenticate Google
              </button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[calc(100vh-180px)]">
        {/* Spaces Sidebar */}
        <div className="lg:col-span-3 omni-surface rounded-2xl flex flex-col overflow-hidden">
          <div className="p-4 border-b border-emerald-500/15 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#eefbf4]">Team Spaces</h3>
              <p className="text-[11px] text-[#79998a]">Live Google Chat</p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={loadSpaces}
                className="rounded-lg p-1.5 text-[#98b4a6] hover:bg-white/5 hover:text-white cursor-pointer"
                title="Refresh spaces"
              >
                <RefreshCw className={`h-4 w-4 ${loadingSpaces ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setShowNewSpace((v) => !v)}
                className="omni-btn-primary rounded-lg p-1.5 cursor-pointer"
                title="Create Google Chat space"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          {showNewSpace && (
            <div className="p-4 border-b border-emerald-500/15 bg-black/35 space-y-2.5">
              <input
                type="text"
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                placeholder="Space name (e.g., Tampa Closers)"
                className="omni-input w-full rounded-lg px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={newSpaceDesc}
                onChange={(e) => setNewSpaceDesc(e.target.value)}
                placeholder="Optional description"
                className="omni-input w-full rounded-lg px-3 py-2 text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewSpace(false)}
                  className="text-xs text-[#98b4a6] px-2 py-1 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!newSpaceName.trim()}
                  onClick={() =>
                    setPendingAction({
                      type: 'create_space',
                      displayName: newSpaceName.trim(),
                      description: newSpaceDesc.trim(),
                    })
                  }
                  className="omni-btn-primary rounded-lg px-3 py-1 text-xs cursor-pointer disabled:opacity-50"
                >
                  Create
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto omni-scrollbar divide-y divide-emerald-500/10">
            {loadingSpaces ? (
              <div className="p-4 space-y-2.5">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-11 rounded-xl bg-emerald-500/5 animate-pulse" />
                ))}
              </div>
            ) : spaces.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#79998a] space-y-2">
                <p>No Google Chat spaces returned yet.</p>
                <p className="text-[11px] text-[#617d70]">
                  Create a new space above or verify Workspace Chat access in Google Cloud Console.
                </p>
              </div>
            ) : (
              spaces.map((space) => (
                <button
                  key={space.name}
                  type="button"
                  onClick={() => setActiveSpace(space)}
                  className={`w-full text-left px-4 py-3 flex items-center gap-2.5 transition-colors cursor-pointer ${
                    activeSpace?.name === space.name ? 'bg-emerald-500/12 text-[#00e887]' : 'text-[#eefbf4] hover:bg-white/[0.03]'
                  }`}
                >
                  <Hash className="h-4 w-4 shrink-0 text-[#00e887]" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {space.displayName || space.name.replace('spaces/', 'Space ')}
                    </div>
                    <div className="text-[11px] text-[#79998a] truncate">
                      {space.spaceType || space.type || 'SPACE'}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Active Space Timeline */}
        <div className="lg:col-span-6 omni-surface rounded-2xl flex flex-col overflow-hidden">
          {!activeSpace ? (
            <div className="flex-1 flex items-center justify-center p-10 text-center text-sm text-[#98b4a6]">
              Select a Google Chat space on the left to view live internal team conversations.
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 border-b border-emerald-500/15 flex items-center justify-between bg-[#09120e]/80">
                <div className="min-w-0">
                  <div className="text-base font-semibold text-[#eefbf4] truncate">
                    {activeSpace.displayName || activeSpace.name}
                  </div>
                  <div className="text-xs text-[#79998a] truncate">
                    {activeSpace.spaceDetails?.description || 'Internal team collaboration space'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => loadActiveSpaceData(activeSpace)}
                  className="omni-btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingMessages ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto omni-scrollbar p-5 space-y-3">
                {loadingMessages ? (
                  <div className="space-y-3">
                    {[1, 2, 3].map((n) => (
                      <div key={n} className="h-16 rounded-xl bg-emerald-500/5 animate-pulse" />
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center text-sm text-[#79998a]">
                    No messages in this space yet. Start the conversation below.
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.name}
                      className="rounded-2xl border border-emerald-500/15 bg-[#0d1713] p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#00e887]">
                          {msg.sender?.displayName || 'Workspace Member'}
                          {msg.createTime && (
                            <span className="ml-2 font-normal text-[#617d70] font-mono">
                              {new Date(msg.createTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPendingAction({ type: 'react_message', message: msg, emoji: '👍' })}
                            className="rounded-lg p-1 text-[#79998a] hover:bg-emerald-500/15 hover:text-[#00e887] cursor-pointer"
                            title="Add thumbs up reaction"
                          >
                            <ThumbsUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingAction({ type: 'delete_message', message: msg })}
                            className="rounded-lg p-1 text-[#79998a] hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                            title="Delete message"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-sm text-[#eefbf4] whitespace-pre-wrap leading-relaxed">
                        {msg.text || msg.formattedText || '(Attachment or card message)'}
                      </p>
                      {msg.emojiReactionSummaries && msg.emojiReactionSummaries.length > 0 && (
                        <div className="pt-1 flex items-center gap-2 text-xs text-[#98b4a6]">
                          {msg.emojiReactionSummaries.map((r, i) => (
                            <span key={i}>
                              {r.emoji?.unicode} {r.reactionCount}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="p-4 border-t border-emerald-500/15 bg-[#08100c] flex items-end gap-2">
                <textarea
                  rows={2}
                  value={draftMessage}
                  onChange={(e) => setDraftMessage(e.target.value)}
                  placeholder="Write an internal message to this Google Chat space..."
                  className="omni-input flex-1 rounded-xl px-3.5 py-2.5 text-sm resize-none"
                />
                <button
                  type="button"
                  disabled={!draftMessage.trim()}
                  onClick={() =>
                    setPendingAction({
                      type: 'send_message',
                      text: draftMessage.trim(),
                    })
                  }
                  className="omni-btn-primary rounded-xl px-4 py-3 text-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  <span>Send</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Space Members */}
        <div className="lg:col-span-3 omni-surface rounded-2xl p-5 flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-[#eefbf4]">Space Members ({members.length})</h3>
          <div className="flex-1 overflow-y-auto omni-scrollbar divide-y divide-emerald-500/10">
            {members.length === 0 ? (
              <p className="text-xs text-[#79998a]">
                Select a space to load its Google Chat membership directory.
              </p>
            ) : (
              members.map((m) => (
                <div key={m.name} className="py-2.5">
                  <div className="text-sm text-[#eefbf4] font-medium">
                    {m.member?.displayName || m.member?.name || 'Member'}
                  </div>
                  <div className="text-[11px] text-[#79998a]">
                    {m.role || 'ROLE_MEMBER'} · {m.state || 'JOINED'}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="border-t border-emerald-500/15 pt-3 text-[11px] text-[#617d70] leading-relaxed">
            Every sending, creation, reaction, and deletion action prompts for confirmation before calling Google Chat.
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={pendingAction !== null}
        title={
          pendingAction?.type === 'send_message'
            ? 'Send Google Chat message?'
            : pendingAction?.type === 'create_space'
              ? 'Create new Google Chat space?'
              : pendingAction?.type === 'delete_message'
                ? 'Delete Google Chat message?'
                : 'Add emoji reaction?'
        }
        description={
          pendingAction?.type === 'send_message'
            ? `Send the following message to "${activeSpace?.displayName || activeSpace?.name}"?\n\n"${pendingAction.text}"`
            : pendingAction?.type === 'create_space'
              ? `Create a new internal team space named "${pendingAction.displayName}" in Google Chat?`
              : pendingAction?.type === 'delete_message'
                ? `Permanently delete this message from "${activeSpace?.displayName || activeSpace?.name}"? This cannot be undone.`
                : `Add reaction ${pendingAction?.emoji || ''} to this message in Google Chat?`
        }
        confirmLabel={
          pendingAction?.type === 'delete_message'
            ? 'Delete Message'
            : pendingAction?.type === 'create_space'
              ? 'Create Space'
              : pendingAction?.type === 'send_message'
                ? 'Send Message'
                : 'Add Reaction'
        }
        destructive={pendingAction?.type === 'delete_message'}
        busy={actionBusy}
        onConfirm={executeConfirmedAction}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
