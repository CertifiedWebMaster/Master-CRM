import { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Send, ShieldCheck, Sparkles } from 'lucide-react';
import { db } from '../lib/firebase';
import { requestAiSmsClassification } from '../lib/aiClient';
import { recordUnifiedCommunicationEvent } from '../lib/crmService';
import { INDUSTRY_PRESETS } from '../lib/presets';
import {
  activeTelecomAdapter,
  buildSuppressionSet,
  evaluateContactEligibility,
  interpolateTemplate,
} from '../lib/telecom';
import {
  DEFAULT_CONTACT_CATEGORIES,
  getContactCategory,
  isOnCallingList,
  isOnTextingList,
} from '../types/crm';
import type {
  AiSmsClassification,
  Campaign,
  Contact,
  MessageTemplate,
  SuppressionRecord,
  Tenant,
} from '../types/crm';

interface CampaignsViewProps {
  tenant: Tenant;
  userUid: string;
  userName: string;
  contacts: Contact[];
  campaigns: Campaign[];
  suppression: SuppressionRecord[];
  templates: MessageTemplate[];
  onToast: (msg: string, tone?: 'success' | 'error' | 'warn') => void;
}

export function CampaignsView({
  tenant,
  userUid,
  userName,
  contacts,
  campaigns,
  suppression,
  templates,
  onToast,
}: CampaignsViewProps) {
  const preset = INDUSTRY_PRESETS[tenant.industry] || INDUSTRY_PRESETS['Roofing & Solar'];
  const [name, setName] = useState(`${tenant.industry} Outreach Wave`);
  const [locationFilter, setLocationFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [listFilter, setListFilter] = useState<'all' | 'texting' | 'calling'>('texting');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateBody, setTemplateBody] = useState(preset.sampleSmsTemplates[0].body);
  const [senderNumber] = useState('(813) 555-0190');
  const [launching, setLaunching] = useState(false);

  const [testReply, setTestReply] = useState('My roof is 18 years old—can you inspect next week?');
  const [classification, setClassification] = useState<AiSmsClassification | null>(null);
  const [classifying, setClassifying] = useState(false);

  const suppressionSet = useMemo(() => buildSuppressionSet(suppression), [suppression]);

  const smsTemplates = useMemo(
    () => templates.filter((t) => t.channel === 'sms' || t.channel === 'both'),
    [templates],
  );

  const categoryOptions = useMemo(() => {
    const custom = contacts.map((c) => getContactCategory(c)).filter(Boolean);
    return ['All', ...Array.from(new Set([...DEFAULT_CONTACT_CATEGORIES, ...custom]))];
  }, [contacts]);

  const filteredContacts = useMemo(() => {
    return contacts.filter((c) => {
      if (listFilter === 'texting' && !isOnTextingList(c)) return false;
      if (listFilter === 'calling' && !isOnCallingList(c)) return false;
      if (categoryFilter !== 'All' && getContactCategory(c) !== categoryFilter) return false;
      if (locationFilter !== 'All' && !c.location.toLowerCase().includes(locationFilter.toLowerCase())) return false;
      if (statusFilter !== 'All' && c.leadStatus !== statusFilter) return false;
      return true;
    });
  }, [contacts, listFilter, categoryFilter, locationFilter, statusFilter]);

  const eligibleRecipients = useMemo(
    () => filteredContacts.filter((c) => evaluateContactEligibility(c, 'sms', suppressionSet).eligible),
    [filteredContacts, suppressionSet],
  );
  const excludedCount = filteredContacts.length - eligibleRecipients.length;

  const uniqueLocations = useMemo(
    () => ['All', ...Array.from(new Set(contacts.map((c) => c.location).filter(Boolean)))],
    [contacts],
  );

  const handleLaunchCampaign = async () => {
    if (!name.trim() || !templateBody.trim()) return;
    if (eligibleRecipients.length === 0) {
      onToast('No eligible non-suppressed SMS recipients match these filters.', 'warn');
      return;
    }
    setLaunching(true);
    try {
      const campaignId = `camp_${Date.now().toString(36)}`;
      const now = serverTimestamp();
      let sent = 0;
      for (const contact of eligibleRecipients) {
        const rendered = interpolateTemplate(templateBody, contact, tenant.name, userName);
        const res = await activeTelecomAdapter.sendSms({
          from: senderNumber,
          to: contact.normalizedPhone,
          body: rendered,
        });
        await recordUnifiedCommunicationEvent({
          tenantId: tenant.id,
          contact,
          channel: 'sms',
          direction: 'outbound',
          body: rendered,
          actorUid: userUid,
          actorName: `${userName} (${name.trim()})`,
          eventId: res.providerMessageId,
          incrementSms: true,
        });
        sent += 1;
      }

      await setDoc(doc(db, 'tenants', tenant.id, 'campaigns', campaignId), {
        name: name.trim().slice(0, 140),
        senderNumber,
        templateBody: templateBody.trim().slice(0, 1600),
        status: 'completed',
        targetFilter: `List: ${listFilter} · Cat: ${categoryFilter} · Loc: ${locationFilter} · Status: ${statusFilter}`,
        recipientCount: filteredContacts.length,
        sentCount: sent,
        deliveredCount: sent,
        replyCount: 0,
        optOutCount: excludedCount,
        scheduledFor: new Date().toISOString(),
        createdByUid: userUid,
        createdAt: now,
        updatedAt: now,
      });

      onToast(`Campaign sent to ${sent} eligible contacts (${excludedCount} suppressed/opted-out excluded).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Campaign send failed.', 'error');
    } finally {
      setLaunching(false);
    }
  };

  const handleClassifyReply = async () => {
    if (!testReply.trim()) return;
    setClassifying(true);
    try {
      const res = await requestAiSmsClassification(testReply.trim());
      setClassification(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Reply classification failed.', 'error');
    } finally {
      setClassifying(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Campaign Builder */}
        <div className="lg:col-span-7 omni-surface-3d rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-xl font-semibold text-[#eefbf4]">Mass SMS/MMS Campaign Builder</h2>
            <p className="text-xs text-[#98b4a6] mt-1">
              Every message posts directly into the customer’s unified timeline and automatically honors global STOP/DNC suppression.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#98b4a6] mb-1">Campaign name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="omni-input w-full rounded-xl px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#98b4a6] mb-1">Registered sending number</label>
              <input
                type="text"
                readOnly
                value={senderNumber}
                className="omni-input w-full rounded-xl px-3.5 py-2 text-sm font-mono opacity-80"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-[#98b4a6] mb-1">Universal list</label>
              <select
                value={listFilter}
                onChange={(e) => setListFilter(e.target.value as 'all' | 'texting' | 'calling')}
                className="omni-input w-full rounded-xl px-3 py-2 text-sm"
              >
                <option value="texting">Texting List Only</option>
                <option value="all">All Contacts</option>
                <option value="calling">Calling List Only</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#98b4a6] mb-1">Category</label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="omni-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#98b4a6] mb-1">Location</label>
              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                className="omni-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {uniqueLocations.map((loc) => (
                  <option key={loc} value={loc}>{loc}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#98b4a6] mb-1">Lead status</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="omni-input w-full rounded-xl px-3 py-2 text-sm"
              >
                <option value="All">All statuses</option>
                {preset.leadStatuses.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs text-[#98b4a6]">Message template</label>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={selectedTemplateId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedTemplateId(id);
                    const found = smsTemplates.find((t) => t.id === id);
                    if (found) setTemplateBody(found.body);
                  }}
                  className="omni-input rounded-lg px-2.5 py-1 text-xs"
                >
                  <option value="">Load saved SMS template...</option>
                  {smsTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.category})
                    </option>
                  ))}
                </select>
                <div className="flex gap-2 text-[11px] text-[#00e887]">
                  {['{{firstName}}', '{{location}}', '{{company}}'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setTemplateBody((b) => `${b} ${v}`)}
                      className="hover:underline cursor-pointer font-mono"
                    >
                      +{v}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <textarea
              rows={4}
              value={templateBody}
              onChange={(e) => setTemplateBody(e.target.value)}
              className="omni-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-emerald-500/15 pt-4">
            <div className="flex items-center gap-2 text-xs text-[#98b4a6]">
              <ShieldCheck className="h-4 w-4 text-[#00e887]" />
              <span className="font-mono omni-tabular text-[#eefbf4]">{eligibleRecipients.length}</span> eligible
              <span aria-hidden="true">·</span>
              <span className="font-mono omni-tabular text-amber-300">{excludedCount}</span> suppressed/excluded
            </div>
            <button
              type="button"
              onClick={handleLaunchCampaign}
              disabled={launching}
              className="omni-btn-primary rounded-xl px-5 py-2.5 text-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              <span>{launching ? 'Sending Campaign...' : 'Send Synchronized Campaign'}</span>
            </button>
          </div>
        </div>

        {/* Campaign Intelligence: Deterministic STOP + Gemini Reply Classifier */}
        <div className="lg:col-span-5 omni-surface rounded-2xl p-6 flex flex-col gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#eefbf4]">Response Intelligence Tester</h3>
            <p className="text-xs text-[#98b4a6] mt-1">
              Test incoming SMS replies. Opt-out keywords (`STOP`, `UNSUBSCRIBE`, `QUIT`) trigger deterministically before Gemini AI runs.
            </p>
          </div>
          <textarea
            rows={3}
            value={testReply}
            onChange={(e) => setTestReply(e.target.value)}
            placeholder='Try "STOP" or "Interested, call me tomorrow morning"'
            className="omni-input w-full rounded-xl px-3.5 py-2.5 text-sm"
          />
          <button
            type="button"
            onClick={handleClassifyReply}
            disabled={classifying}
            className="omni-btn-secondary rounded-xl px-4 py-2.5 text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4 text-[#00e887]" />
            <span>{classifying ? 'Classifying...' : 'Classify Reply'}</span>
          </button>

          {classification && (
            <div className="rounded-xl border border-emerald-500/25 bg-black/40 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#00e887]">{classification.category}</span>
                <span className="text-[#98b4a6] font-mono">
                  {classification.deterministic ? 'DETERMINISTIC GATE' : `${Math.round(classification.confidence * 100)}% conf.`}
                </span>
              </div>
              <p className="text-[#eefbf4] leading-relaxed">{classification.rationale}</p>
              <p className="text-[#98b4a6]">Recommended action: {classification.recommendedAction}</p>
            </div>
          )}
        </div>
      </div>

      {/* Campaign History */}
      <div className="omni-surface rounded-2xl p-6">
        <h3 className="text-base font-semibold text-[#eefbf4] mb-4">Campaign history</h3>
        {campaigns.length === 0 ? (
          <p className="text-sm text-[#79998a]">No campaigns recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-emerald-500/15 text-xs text-[#79998a]">
                  <th className="py-2 pr-4">Campaign</th>
                  <th className="py-2 pr-4">Filter</th>
                  <th className="py-2 pr-4 text-right">Eligible Sent</th>
                  <th className="py-2 pr-4 text-right">Replies</th>
                  <th className="py-2 text-right">Excluded / Opt-out</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/10">
                {campaigns.map((c) => (
                  <tr key={c.id} className="hover:bg-emerald-500/[0.04]">
                    <td className="py-3 pr-4 font-medium text-[#eefbf4]">{c.name}</td>
                    <td className="py-3 pr-4 text-xs text-[#98b4a6]">{c.targetFilter}</td>
                    <td className="py-3 pr-4 text-right font-mono omni-tabular text-[#00e887]">{c.sentCount}</td>
                    <td className="py-3 pr-4 text-right font-mono omni-tabular text-[#eefbf4]">{c.replyCount}</td>
                    <td className="py-3 text-right font-mono omni-tabular text-amber-300">{c.optOutCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
