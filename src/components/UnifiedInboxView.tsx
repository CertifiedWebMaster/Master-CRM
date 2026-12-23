import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  Bot,
  Calendar,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  requestAiLeadScore,
  requestAiReplySuggestions,
  requestAiSmsClassification,
  requestAiSummary,
} from '../lib/aiClient';
import { recordUnifiedCommunicationEvent, updateContactFields } from '../lib/crmService';
import { activeTelecomAdapter, checkDeterministicComplianceKeyword, interpolateTemplate } from '../lib/telecom';
import type {
  AiSummaryResult,
  Contact,
  Conversation,
  MessageTemplate,
  Tenant,
  TimelineEvent,
} from '../types/crm';

interface UnifiedInboxViewProps {
  tenant: Tenant;
  userUid: string;
  userName: string;
  contacts: Contact[];
  conversations: Conversation[];
  templates: MessageTemplate[];
  selectedContactId: string | null;
  onSelectContact: (contactId: string) => void;
  onStartCallWithContact: (contact: Contact) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'warn') => void;
}

export function UnifiedInboxView({
  tenant,
  userUid,
  userName,
  contacts,
  conversations,
  templates,
  selectedContactId,
  onSelectContact,
  onStartCallWithContact,
  onToast,
}: UnifiedInboxViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | 'sms' | 'voice' | 'unread'>('all');
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [composerText, setComposerText] = useState('');
  const [composerMode, setComposerMode] = useState<'sms' | 'note' | 'simulate_inbound'>('sms');
  const [mmsUrl, setMmsUrl] = useState('');
  const [isSending, setIsSending] = useState(false);

  const [aiSummary, setAiSummary] = useState<AiSummaryResult | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<{ label: string; text: string }[]>([]);
  const [aiBusy, setAiBusy] = useState(false);

  const smsTemplates = useMemo(
    () => templates.filter((t) => t.channel === 'sms' || t.channel === 'both'),
    [templates],
  );

  const activeConversation = useMemo(() => {
    if (selectedContactId) {
      return conversations.find((c) => c.contactId === selectedContactId) || null;
    }
    return conversations[0] || null;
  }, [conversations, selectedContactId]);

  const activeContact = useMemo(() => {
    if (!activeConversation) return null;
    return contacts.find((c) => c.id === activeConversation.contactId) || null;
  }, [contacts, activeConversation]);

  const filteredConversations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (channelFilter === 'sms' && !['sms', 'mms'].includes(conv.lastChannel)) return false;
      if (channelFilter === 'voice' && !['voice_in', 'voice_out'].includes(conv.lastChannel)) return false;
      if (channelFilter === 'unread' && conv.unreadCount <= 0) return false;
      if (!q) return true;
      return (
        conv.contactName.toLowerCase().includes(q) ||
        conv.normalizedPhone.toLowerCase().includes(q) ||
        conv.lastMessage.toLowerCase().includes(q)
      );
    });
  }, [conversations, searchTerm, channelFilter]);

  useEffect(() => {
    if (!activeConversation) {
      setTimeline([]);
      return;
    }
    const convId = activeConversation.id;
    const path = `tenants/${tenant.id}/conversations/${convId}/timeline`;
    const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setTimeline(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TimelineEvent, 'id'>) })),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path),
    );

    if (activeConversation.unreadCount > 0) {
      updateDoc(doc(db, 'tenants', tenant.id, 'conversations', convId), {
        unreadCount: 0,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    setAiSummary(null);
    setAiSuggestions([]);
    return unsub;
  }, [tenant.id, activeConversation?.id]);

  const handleSend = async () => {
    if (!activeContact || !composerText.trim()) return;
    const text = composerText.trim();
    setIsSending(true);
    try {
      if (composerMode === 'sms') {
        if (activeContact.suppressed || !activeContact.smsConsent) {
          onToast('Blocked by compliance gate: contact is opted out or missing SMS consent.', 'warn');
          return;
        }
        const sent = await activeTelecomAdapter.sendSms({
          from: '(813) 555-0190',
          to: activeContact.normalizedPhone,
          body: text,
          mediaUrl: mmsUrl.trim() || undefined,
        });
        await recordUnifiedCommunicationEvent({
          tenantId: tenant.id,
          contact: activeContact,
          channel: mmsUrl.trim() ? 'mms' : 'sms',
          direction: 'outbound',
          body: text,
          actorUid: userUid,
          actorName: userName,
          eventId: sent.providerMessageId,
          mediaUrl: mmsUrl.trim() || undefined,
          incrementSms: true,
        });
        setComposerText('');
        setMmsUrl('');
        onToast('SMS synchronized to customer timeline.', 'success');
      } else if (composerMode === 'note') {
        await recordUnifiedCommunicationEvent({
          tenantId: tenant.id,
          contact: activeContact,
          channel: 'note',
          direction: 'internal',
          body: text,
          actorUid: userUid,
          actorName: userName,
        });
        setComposerText('');
        onToast('Internal team note added.', 'success');
      } else {
        // Simulate inbound customer SMS reply with deterministic STOP check + Gemini classification
        const control = checkDeterministicComplianceKeyword(text);
        let classification = control.isOptOut ? 'Stop/opt-out' : '';
        if (!control.isOptOut) {
          try {
            const aiCls = await requestAiSmsClassification(text);
            classification = aiCls.category;
          } catch {
            classification = 'Unclear response';
          }
        }
        const res = await recordUnifiedCommunicationEvent({
          tenantId: tenant.id,
          contact: activeContact,
          channel: 'sms',
          direction: 'inbound',
          body: text,
          actorUid: 'customer',
          actorName: activeContact.fullName,
          classification,
          incrementUnread: false,
        });
        setComposerText('');
        if (res.optOutTriggered) {
          onToast('Deterministic STOP detected — customer suppressed across all campaigns & dialer.', 'warn');
        } else {
          onToast(`Inbound SMS logged & classified as "${classification}".`, 'success');
        }
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send message.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const handleRunAiSummary = async () => {
    if (!activeContact || timeline.length === 0) return;
    setAiBusy(true);
    try {
      const transcript = timeline
        .map((e) => `[${e.channel} · ${e.direction}] ${e.actorName}: ${e.body}${e.transcript ? `\nTranscript: ${e.transcript}` : ''}`)
        .join('\n');
      const result = await requestAiSummary({
        contactName: activeContact.fullName,
        industry: tenant.industry,
        transcript,
      });
      setAiSummary(result);
      await updateContactFields(tenant.id, activeContact.id, { aiSummary: result.summary });
      await recordUnifiedCommunicationEvent({
        tenantId: tenant.id,
        contact: activeContact,
        channel: 'ai',
        direction: 'internal',
        body: `AI Summary: ${result.summary} · Suggested disposition: ${result.suggestedDisposition} · Next step: ${result.suggestedNextStep}`,
        actorUid: userUid,
        actorName: 'OmniReach AI Intelligence',
      });
      onToast('AI conversation summary attached to timeline.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'AI summary failed.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleSuggestReplies = async () => {
    if (!activeContact || timeline.length === 0) return;
    setAiBusy(true);
    try {
      const recent = timeline
        .slice(-8)
        .map((e) => `${e.direction === 'inbound' ? activeContact.fullName : e.actorName}: ${e.body}`)
        .join('\n');
      const data = await requestAiReplySuggestions({
        contactName: activeContact.fullName,
        industry: tenant.industry,
        recentMessages: recent,
      });
      setAiSuggestions(data.suggestions || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not load AI reply suggestions.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleScoreLead = async () => {
    if (!activeContact) return;
    setAiBusy(true);
    try {
      const context = `Name: ${activeContact.fullName}\nLocation: ${activeContact.location}\nProperty: ${activeContact.companyOrProperty}\nSource: ${activeContact.leadSource}\nConsent SMS:${activeContact.smsConsent} Voice:${activeContact.voiceConsent}\nSuppressed: ${activeContact.suppressed}\nRecent messages:\n${timeline.slice(-6).map((e) => e.body).join('\n')}`;
      const score = await requestAiLeadScore(context);
      await updateContactFields(tenant.id, activeContact.id, {
        leadScore: score.score,
        leadTier: score.tier,
      });
      onToast(`Lead score updated: ${score.score}/100 (${score.tier}).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lead scoring failed.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const channelIcon = (channel: string) => {
    if (channel === 'voice_in') return <PhoneIncoming className="h-3.5 w-3.5 text-sky-400" />;
    if (channel === 'voice_out') return <PhoneOutgoing className="h-3.5 w-3.5 text-[#00e887]" />;
    if (channel === 'ai') return <Bot className="h-3.5 w-3.5 text-emerald-300" />;
    if (channel === 'appointment') return <Calendar className="h-3.5 w-3.5 text-amber-300" />;
    if (channel === 'note') return <FileText className="h-3.5 w-3.5 text-[#98b4a6]" />;
    if (channel === 'mms') return <ImageIcon className="h-3.5 w-3.5 text-emerald-300" />;
    return <MessageSquare className="h-3.5 w-3.5 text-[#00e887]" />;
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[calc(100vh-132px)]">
      {/* LEFT: Synchronized Conversation List */}
      <div className="lg:col-span-3 omni-surface rounded-2xl flex flex-col overflow-hidden">
        <div className="p-4 border-b border-emerald-500/15 space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-[#617d70] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search name or phone..."
              className="omni-input w-full rounded-xl pl-9 pr-3 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/45 p-1 border border-emerald-500/10">
            {(['all', 'sms', 'voice', 'unread'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setChannelFilter(tab)}
                className={`rounded-lg py-1.5 text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  channelFilter === tab
                    ? 'bg-emerald-500/20 text-[#00e887]'
                    : 'text-[#79998a] hover:text-[#eefbf4]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto omni-scrollbar divide-y divide-emerald-500/10">
          {filteredConversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#79998a]">
              No matching conversations. Add a lead or load sample data on the Dashboard.
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const selected = activeConversation?.id === conv.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectContact(conv.contactId)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    selected ? 'bg-emerald-500/12' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#eefbf4] truncate">
                      {conv.contactName}
                    </span>
                    {conv.unreadCount > 0 && (
                      <span className="font-mono text-[11px] font-semibold text-[#02120b] bg-[#00e887] rounded-md px-1.5 py-0.5 omni-tabular">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#79998a] font-mono omni-tabular">
                    {channelIcon(conv.lastChannel)}
                    <span className="truncate">{conv.normalizedPhone}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans truncate">{conv.leadStatus}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#98b4a6] line-clamp-2">{conv.lastMessage}</p>
                  <div className="mt-1.5 text-[11px] text-[#617d70] truncate">
                    Assigned: {conv.assignedName}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* CENTER: Single Unified Conversation Timeline */}
      <div className="lg:col-span-6 omni-surface rounded-2xl flex flex-col overflow-hidden">
        {!activeConversation || !activeContact ? (
          <div className="flex-1 flex items-center justify-center p-10 text-center text-sm text-[#98b4a6]">
            Select a conversation to view its unified SMS, MMS, call, transcript, and AI timeline.
          </div>
        ) : (
          <>
            <div className="px-5 py-3.5 border-b border-emerald-500/15 flex flex-wrap items-center justify-between gap-3 bg-[#09120e]/80">
              <div className="min-w-0">
                <div className="text-base font-semibold text-[#eefbf4] truncate">
                  {activeContact.fullName}
                </div>
                <div className="text-xs text-[#98b4a6] font-mono omni-tabular">
                  {activeContact.displayPhone} · {activeContact.pipelineStage}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onStartCallWithContact(activeContact)}
                  className="omni-btn-primary rounded-xl px-3.5 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <PhoneCall className="h-3.5 w-3.5" />
                  <span>Call</span>
                </button>
                <button
                  type="button"
                  onClick={handleRunAiSummary}
                  disabled={aiBusy}
                  className="omni-btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#00e887]" />
                  <span>{aiBusy ? 'Analyzing...' : 'AI Summary'}</span>
                </button>
              </div>
            </div>

            {activeContact.suppressed && (
              <div className="px-5 py-2.5 bg-red-500/10 border-b border-red-500/25 flex items-center gap-2 text-xs text-red-300">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  Opted out / DNC suppressed ({activeContact.suppressionReason || 'Compliance gate'}). Outbound marketing and dialing are blocked.
                </span>
              </div>
            )}

            <div className="flex-1 overflow-y-auto omni-scrollbar p-5 space-y-3.5">
              {timeline.map((ev) => {
                const isOutbound = ev.direction === 'outbound';
                const isInternal = ev.direction === 'internal';
                return (
                  <div
                    key={ev.id}
                    className={`flex ${isOutbound ? 'justify-end' : isInternal ? 'justify-center' : 'justify-start'}`}
                  >
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm max-w-[85%] border ${
                        isOutbound
                          ? 'bg-emerald-950/70 border-emerald-500/35 text-[#eefbf4]'
                          : isInternal
                            ? 'bg-[#0c1612] border-emerald-500/20 text-[#98b4a6] w-full max-w-full'
                            : 'bg-[#101916] border-white/10 text-[#eefbf4]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[11px] text-[#79998a] mb-1">
                        <span className="flex items-center gap-1.5 font-medium text-[#b5d6c5]">
                          {channelIcon(ev.channel)}
                          {ev.actorName}
                          <span aria-hidden="true">·</span>
                          <span className="capitalize">{ev.channel.replace('_', ' ')}</span>
                        </span>
                        {ev.classification && (
                          <span className="text-[#00e887] font-medium">{ev.classification}</span>
                        )}
                      </div>
                      <p className="leading-relaxed whitespace-pre-wrap">{ev.body}</p>
                      {ev.mediaUrl && (
                        <div className="mt-2 text-xs text-emerald-300 underline break-all">
                          MMS Attachment: {ev.mediaUrl}
                        </div>
                      )}
                      {ev.transcript && (
                        <details className="mt-2 rounded-lg bg-black/35 border border-emerald-500/15 p-2.5 text-xs text-[#98b4a6]">
                          <summary className="cursor-pointer font-medium text-[#00e887]">
                            View call transcript
                          </summary>
                          <p className="mt-2 leading-relaxed whitespace-pre-wrap">{ev.transcript}</p>
                        </details>
                      )}
                    </div>
                  </div>
                );
              })}

              {aiSummary && (
                <div className="omni-surface-3d rounded-2xl p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#00e887] flex items-center gap-1.5">
                      <Bot className="h-4 w-4" />
                      Gemini AI Opportunity Brief
                    </span>
                    <span className="text-[#98b4a6]">
                      Priority: {aiSummary.followUpPriority} · Sentiment: {aiSummary.sentiment}
                    </span>
                  </div>
                  <p className="text-[#eefbf4] leading-relaxed">{aiSummary.summary}</p>
                  <ul className="list-disc list-inside space-y-1 text-[#98b4a6]">
                    {aiSummary.keyDetails.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                  <div className="pt-2 border-t border-emerald-500/15 text-[#b5d6c5]">
                    Suggested disposition: <strong className="text-[#eefbf4]">{aiSummary.suggestedDisposition}</strong> · Next step: {aiSummary.suggestedNextStep}
                  </div>
                </div>
              )}
            </div>

            {/* Composer */}
            <div className="p-4 border-t border-emerald-500/15 bg-[#08100c] space-y-3">
              {aiSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {aiSuggestions.map((s, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setComposerMode('sms');
                        setComposerText(s.text);
                      }}
                      className="text-left rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs text-[#dcfce7] transition-colors cursor-pointer"
                    >
                      <span className="font-semibold text-[#00e887] mr-1.5">{s.label}:</span>
                      {s.text.slice(0, 72)}...
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 rounded-xl bg-black/50 p-1 border border-emerald-500/15">
                  <button
                    type="button"
                    onClick={() => setComposerMode('sms')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      composerMode === 'sms' ? 'bg-emerald-500/20 text-[#00e887]' : 'text-[#79998a]'
                    }`}
                  >
                    Outbound SMS
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode('note')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      composerMode === 'note' ? 'bg-emerald-500/20 text-[#00e887]' : 'text-[#79998a]'
                    }`}
                  >
                    Internal Note
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode('simulate_inbound')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      composerMode === 'simulate_inbound' ? 'bg-sky-500/20 text-sky-300' : 'text-[#79998a]'
                    }`}
                  >
                    Simulate Reply
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleSuggestReplies}
                  disabled={aiBusy}
                  className="text-xs text-[#00e887] hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Suggest AI Replies
                </button>
              </div>

              {composerMode === 'sms' && (
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value=""
                    onChange={(e) => {
                      const found = smsTemplates.find((t) => t.id === e.target.value);
                      if (found && activeContact) {
                        setComposerText(interpolateTemplate(found.body, activeContact, tenant.name, userName));
                      }
                    }}
                    className="omni-input sm:w-56 rounded-xl px-3 py-1.5 text-xs"
                    aria-label="Insert SMS template"
                  >
                    <option value="">Insert template...</option>
                    {smsTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.category})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={mmsUrl}
                    onChange={(e) => setMmsUrl(e.target.value)}
                    placeholder="Optional MMS attachment URL (https://...)"
                    className="omni-input flex-1 rounded-xl px-3 py-1.5 text-xs"
                  />
                </div>
              )}

              <div className="flex items-end gap-2">
                <textarea
                  rows={2}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  placeholder={
                    composerMode === 'sms'
                      ? 'Write an SMS reply synchronized to this customer record...'
                      : composerMode === 'note'
                        ? 'Add an internal team handoff note...'
                        : 'Simulate an incoming customer text (try "STOP" to test deterministic opt-out)...'
                  }
                  className="omni-input flex-1 rounded-xl px-3.5 py-2.5 text-sm resize-none"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={isSending || !composerText.trim()}
                  className="omni-btn-primary rounded-xl px-4 py-3 text-sm flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  <span>{composerMode === 'note' ? 'Save' : 'Send'}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* RIGHT: Customer Identity, Consent & Intelligence */}
      <div className="lg:col-span-3 omni-surface rounded-2xl p-5 flex flex-col gap-5 overflow-y-auto omni-scrollbar">
        {!activeContact ? (
          <div className="text-xs text-[#79998a]">No customer selected.</div>
        ) : (
          <>
            <div>
              <h3 className="text-lg font-semibold text-[#eefbf4]">{activeContact.fullName}</h3>
              <p className="text-xs text-[#98b4a6] mt-0.5">{activeContact.companyOrProperty || 'No property/company note'}</p>
              <div className="mt-3 space-y-2 text-xs text-[#98b4a6]">
                <div className="flex justify-between gap-2">
                  <span>Phone</span>
                  <span className="font-mono text-[#eefbf4] omni-tabular">{activeContact.displayPhone}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Email</span>
                  <span className="text-[#eefbf4] truncate">{activeContact.email || '—'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Location</span>
                  <span className="text-[#eefbf4]">{activeContact.location}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Source</span>
                  <span className="text-[#eefbf4]">{activeContact.leadSource}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Assigned</span>
                  <span className="text-[#eefbf4] flex items-center gap-1">
                    <UserCheck className="h-3.5 w-3.5 text-[#00e887]" />
                    {activeContact.assignedName}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Pipeline</span>
                  <span className="text-[#00e887]">{activeContact.pipelineStage}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Deal value</span>
                  <span className="font-mono text-[#eefbf4] omni-tabular">
                    ${(activeContact.dealValue || 0).toLocaleString()}
                  </span>
                </div>
              </div>
            </div>

            <div className="border-t border-emerald-500/15 pt-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#eefbf4]">AI Lead Score</span>
                <button
                  type="button"
                  onClick={handleScoreLead}
                  disabled={aiBusy}
                  className="text-xs text-[#00e887] hover:underline cursor-pointer"
                >
                  Recalculate
                </button>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-2xl font-semibold text-[#00e887] omni-tabular">
                  {activeContact.leadScore}
                  <span className="text-sm text-[#79998a]">/100</span>
                </span>
                <span className="text-xs font-medium text-[#eefbf4]">{activeContact.leadTier} priority</span>
              </div>
              {activeContact.aiSummary && (
                <p className="text-xs leading-relaxed text-[#98b4a6] pt-1">{activeContact.aiSummary}</p>
              )}
            </div>

            <div className="border-t border-emerald-500/15 pt-4 space-y-2 text-xs">
              <div className="font-semibold text-[#eefbf4]">Channel consent</div>
              <div className="flex justify-between text-[#98b4a6]">
                <span>SMS / MMS</span>
                <span className={activeContact.smsConsent && !activeContact.suppressed ? 'text-[#00e887]' : 'text-red-400'}>
                  {activeContact.smsConsent && !activeContact.suppressed ? 'Opted in' : 'Suppressed'}
                </span>
              </div>
              <div className="flex justify-between text-[#98b4a6]">
                <span>Voice calling</span>
                <span className={activeContact.voiceConsent && !activeContact.suppressed ? 'text-[#00e887]' : 'text-red-400'}>
                  {activeContact.voiceConsent && !activeContact.suppressed ? 'Permitted' : 'Blocked'}
                </span>
              </div>
              {activeContact.tags && activeContact.tags.length > 0 && (
                <div className="pt-2 text-[#79998a]">
                  Tags: {activeContact.tags.join(' · ')}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
