import { useMemo, useState } from 'react';
import {
  CheckSquare,
  FileText,
  MessageSquare,
  Pencil,
  PhoneCall,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  bulkUpdateContactTags,
  createContactAndConversation,
  deleteMessageTemplate,
  saveMessageTemplate,
  setContactCategoryTag,
  toggleContactListMembership,
  updateContactFields,
} from '../lib/crmService';
import { INDUSTRY_PRESETS } from '../lib/presets';
import {
  CALLING_LIST_TAG,
  CATEGORY_TAG_PREFIX,
  DEFAULT_CONTACT_CATEGORIES,
  getContactCategory,
  getContactMarks,
  hasContactMark,
  isOnCallingList,
  isOnTextingList,
  LEAD_MARK_PREFIX,
  TEXTING_LIST_TAG,
  TRADE_LEAD_MARKS,
} from '../types/crm';
import type { Contact, MessageTemplate, Tenant } from '../types/crm';

interface LeadsContactsViewProps {
  mode: 'leads' | 'contacts';
  tenant: Tenant;
  userUid: string;
  userName: string;
  contacts: Contact[];
  templates: MessageTemplate[];
  onOpenConversation: (contactId: string) => void;
  onCallContact: (contact: Contact) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'warn') => void;
}

export function LeadsContactsView({
  mode,
  tenant,
  userUid,
  userName,
  contacts,
  templates,
  onOpenConversation,
  onCallContact,
  onToast,
}: LeadsContactsViewProps) {
  const preset = INDUSTRY_PRESETS[tenant.industry] || INDUSTRY_PRESETS['Roofing & Solar'];
  const [subTab, setSubTab] = useState<'universal' | 'templates'>('universal');
  const [listFilter, setListFilter] = useState<'all' | 'calling' | 'texting' | 'both' | 'suppressed'>('all');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [markFilter, setMarkFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);

  // Selection for bulk operations
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkCategory, setBulkCategory] = useState('');

  // Client contact creation form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [property, setProperty] = useState('');
  const [location, setLocation] = useState('Tampa, FL');
  const [source, setSource] = useState(preset.leadSources[0] || 'Website Form');
  const [dealValue, setDealValue] = useState(String(preset.sampleDealUnit));
  const [category, setCategory] = useState(DEFAULT_CONTACT_CATEGORIES[0]);
  const [customCategory, setCustomCategory] = useState('');
  const [addToCallingList, setAddToCallingList] = useState(true);
  const [addToTextingList, setAddToTextingList] = useState(true);
  const [csvText, setCsvText] = useState(
    'fullName,phone,location,companyOrProperty,category\nDavid Miller,8135550198,St. Petersburg FL,Shingle roof estimate,Residential\nSophia Patel,7275550122,Clearwater FL,Solar + roof inquiry,Solar Prospect',
  );
  const [csvToCalling, setCsvToCalling] = useState(true);
  const [csvToTexting, setCsvToTexting] = useState(true);
  const [busy, setBusy] = useState(false);

  // Templates state
  const [tplId, setTplId] = useState<string | undefined>(undefined);
  const [tplName, setTplName] = useState('');
  const [tplChannel, setTplChannel] = useState<'sms' | 'call_script' | 'both'>('sms');
  const [tplCategory, setTplCategory] = useState(DEFAULT_CONTACT_CATEGORIES[0]);
  const [tplBody, setTplBody] = useState(preset.sampleSmsTemplates[0]?.body || '');
  const [tplFilter, setTplFilter] = useState<'all' | 'sms' | 'call_script' | 'both'>('all');

  const allCategories = useMemo(() => {
    const dynamic = contacts.map((c) => getContactCategory(c)).filter(Boolean);
    const tplCats = templates.map((t) => t.category).filter(Boolean);
    return Array.from(new Set([...DEFAULT_CONTACT_CATEGORIES, ...dynamic, ...tplCats]));
  }, [contacts, templates]);

  const callingCount = useMemo(() => contacts.filter((c) => isOnCallingList(c)).length, [contacts]);
  const textingCount = useMemo(() => contacts.filter((c) => isOnTextingList(c)).length, [contacts]);
  const bothCount = useMemo(() => contacts.filter((c) => isOnCallingList(c) && isOnTextingList(c)).length, [contacts]);
  const suppressedCount = useMemo(() => contacts.filter((c) => c.suppressed).length, [contacts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (listFilter === 'calling' && !isOnCallingList(c)) return false;
      if (listFilter === 'texting' && !isOnTextingList(c)) return false;
      if (listFilter === 'both' && !(isOnCallingList(c) && isOnTextingList(c))) return false;
      if (listFilter === 'suppressed' && !c.suppressed) return false;
      if (categoryFilter !== 'All' && getContactCategory(c) !== categoryFilter) return false;
      if (markFilter !== 'All' && !hasContactMark(c, markFilter)) return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.normalizedPhone.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        c.leadSource.toLowerCase().includes(q) ||
        getContactCategory(c).toLowerCase().includes(q) ||
        getContactMarks(c).some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [contacts, search, listFilter, categoryFilter, markFilter]);

  const filteredTemplates = useMemo(
    () => templates.filter((t) => tplFilter === 'all' || t.channel === tplFilter),
    [templates, tplFilter],
  );

  const selectedContacts = useMemo(
    () => contacts.filter((c) => selectedIds.includes(c.id)),
    [contacts, selectedIds],
  );

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((c) => selectedIds.includes(c.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((c) => c.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async () => {
    if (!fullName.trim() || !phone.trim()) return;
    setBusy(true);
    try {
      const chosenCategory = (customCategory.trim() || category).trim();
      const initialTags: string[] = [];
      if (addToCallingList) initialTags.push(CALLING_LIST_TAG);
      if (addToTextingList) initialTags.push(TEXTING_LIST_TAG);
      if (chosenCategory) initialTags.push(`${CATEGORY_TAG_PREFIX}${chosenCategory}`);

      const res = await createContactAndConversation({
        tenantId: tenant.id,
        actorUid: userUid,
        actorName: userName,
        fullName: fullName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        companyOrProperty: property.trim(),
        location: location.trim(),
        leadSource: source,
        pipelineStage: preset.stages[0],
        dealValue: Number(dealValue) || preset.sampleDealUnit,
        tags: initialTags,
        smsConsent: addToTextingList,
        voiceConsent: addToCallingList,
      });
      if (res.deduplicated) {
        onToast('Duplicate phone detected — linked to existing customer identity instead of duplicating.', 'warn');
      } else {
        const lists = [
          addToCallingList ? 'Calling List' : null,
          addToTextingList ? 'Texting List' : null,
        ].filter(Boolean).join(' & ');
        onToast(`Created ${fullName.trim()}${lists ? ` · added to ${lists}` : ''}${chosenCategory ? ` (${chosenCategory})` : ''}.`, 'success');
      }
      setFullName('');
      setPhone('');
      setEmail('');
      setProperty('');
      setCustomCategory('');
      setShowAdd(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create client contact.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCsvImport = async () => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length <= 1) {
      onToast('Paste a CSV header followed by at least one row.', 'warn');
      return;
    }
    setBusy(true);
    let created = 0;
    let deduped = 0;
    try {
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((s) => s.trim());
        if (cols.length < 2) continue;
        const rowCat = cols[4] || DEFAULT_CONTACT_CATEGORIES[0];
        const tags: string[] = [];
        if (csvToCalling) tags.push(CALLING_LIST_TAG);
        if (csvToTexting) tags.push(TEXTING_LIST_TAG);
        if (rowCat) tags.push(`${CATEGORY_TAG_PREFIX}${rowCat}`);
        const res = await createContactAndConversation({
          tenantId: tenant.id,
          actorUid: userUid,
          actorName: userName,
          fullName: cols[0],
          phone: cols[1],
          location: cols[2] || 'Florida',
          companyOrProperty: cols[3] || '',
          leadSource: 'CSV Import',
          pipelineStage: preset.stages[0],
          tags,
          smsConsent: csvToTexting,
          voiceConsent: csvToCalling,
        });
        if (res.deduplicated) deduped++;
        else created++;
      }
      setShowImport(false);
      onToast(`CSV import done: ${created} added to Universal List, ${deduped} deduplicated.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'CSV import failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleList = async (contact: Contact, listTag: string, label: string) => {
    const enabled = !(contact.tags || []).includes(listTag);
    try {
      await toggleContactListMembership({ tenantId: tenant.id, contact, tag: listTag, enabled });
      onToast(`${contact.fullName} ${enabled ? 'added to' : 'removed from'} ${label}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update list membership.', 'error');
    }
  };

  const handleCategoryChange = async (contact: Contact, nextCat: string) => {
    try {
      await setContactCategoryTag({
        tenantId: tenant.id,
        contact,
        category: nextCat,
        prefix: CATEGORY_TAG_PREFIX,
      });
      onToast(`${contact.fullName} categorized as ${nextCat || 'Uncategorized'}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update category.', 'error');
    }
  };

  const handleToggleLeadMark = async (contact: Contact, markLabel: string) => {
    const tag = `${LEAD_MARK_PREFIX}${markLabel}`;
    const already = (contact.tags || []).includes(tag);
    try {
      await toggleContactListMembership({ tenantId: tenant.id, contact, tag, enabled: !already });
      if (!already && ['For Sale', 'Follow-Up', 'Pending', 'Important', 'Under Contract'].includes(markLabel)) {
        await updateContactFields(tenant.id, contact.id, { leadStatus: markLabel });
      }
      onToast(`${contact.fullName} ${already ? 'unmarked' : 'marked'} as ${markLabel}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update lead mark.', 'error');
    }
  };

  const handleBulkAction = async (opts: { addTag?: string; removeTag?: string; category?: string; label: string }) => {
    if (selectedContacts.length === 0) return;
    setBusy(true);
    try {
      const count = await bulkUpdateContactTags({
        tenantId: tenant.id,
        contacts: selectedContacts,
        addTag: opts.addTag,
        removeTag: opts.removeTag,
        setCategory: opts.category !== undefined ? { prefix: CATEGORY_TAG_PREFIX, value: opts.category } : undefined,
      });
      setSelectedIds([]);
      setBulkCategory('');
      onToast(`Updated ${count} contact(s): ${opts.label}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!tplName.trim() || !tplBody.trim()) return;
    setBusy(true);
    try {
      await saveMessageTemplate({
        tenantId: tenant.id,
        actorUid: userUid,
        id: tplId,
        name: tplName.trim(),
        channel: tplChannel,
        category: tplCategory,
        body: tplBody.trim(),
      });
      setTplId(undefined);
      setTplName('');
      setTplBody('');
      onToast(tplId ? 'Template updated.' : 'Template saved and available in Campaigns, Inbox & Dialer.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save template.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTemplate = async (t: MessageTemplate) => {
    try {
      await deleteMessageTemplate(tenant.id, t.id);
      onToast(`Deleted template "${t.name}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete template.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Sub-Tab Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-[#eefbf4]">
            {mode === 'leads' ? 'Leads & Universal Lists' : 'Universal Client Contacts'}
          </h2>
          <p className="text-xs text-[#98b4a6] mt-0.5">
            One master contact list — route any client to Calling List, Texting List, or both with categories and reusable templates.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-black/55 p-1 border border-emerald-500/20">
          <button
            type="button"
            onClick={() => setSubTab('universal')}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium cursor-pointer whitespace-nowrap ${
              subTab === 'universal' ? 'bg-emerald-500/20 text-[#00e887]' : 'text-[#98b4a6]'
            }`}
          >
            Universal List ({contacts.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('templates')}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
              subTab === 'templates' ? 'bg-emerald-500/20 text-[#00e887]' : 'text-[#98b4a6]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Templates & Scripts ({templates.length})</span>
          </button>
        </div>
      </div>

      {subTab === 'universal' ? (
        <>
          {/* Universal List Summary Metrics & Quick Filter Bar */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              { id: 'all', label: 'All Contacts', count: contacts.length },
              { id: 'calling', label: 'Calling List', count: callingCount },
              { id: 'texting', label: 'Texting List', count: textingCount },
              { id: 'both', label: 'Both Lists', count: bothCount },
              { id: 'suppressed', label: 'Suppressed / DNC', count: suppressedCount },
            ].map((tab) => {
              const active = listFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setListFilter(tab.id as typeof listFilter)}
                  className={`text-left rounded-2xl p-4 border transition-all cursor-pointer ${
                    active
                      ? 'border-[#00e887] bg-emerald-500/12 shadow-[0_0_20px_-10px_rgba(0,232,135,0.45)]'
                      : 'border-emerald-500/15 bg-[#09120e] hover:border-emerald-500/35'
                  }`}
                >
                  <div className="text-xs text-[#98b4a6]">{tab.label}</div>
                  <div className="mt-1 font-mono text-2xl font-semibold text-[#eefbf4] omni-tabular">
                    {tab.count}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Search, Category Filter & Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-4 w-4 text-[#617d70] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, phone, category..."
                  className="omni-input rounded-xl pl-9 pr-3 py-2 text-xs w-56"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="omni-input rounded-xl px-3 py-2 text-xs"
              >
                <option value="All">All categories</option>
                {allCategories.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
              <select
                value={markFilter}
                onChange={(e) => setMarkFilter(e.target.value)}
                className="omni-input rounded-xl px-3 py-2 text-xs"
                aria-label="Filter by lead marking"
              >
                <option value="All">All lead marks</option>
                {TRADE_LEAD_MARKS.map((m) => (
                  <option key={m.id} value={m.label}>
                    {m.label} ({m.sector})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowImport((v) => !v);
                  setShowAdd(false);
                }}
                className="omni-btn-secondary rounded-xl px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 text-[#00e887]" />
                <span>Import CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAdd((v) => !v);
                  setShowImport(false);
                }}
                className="omni-btn-primary rounded-xl px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create Client Contact</span>
              </button>
            </div>
          </div>

          {/* Client Contact Creation Form with Calling/Texting List & Category */}
          {showAdd && (
            <div className="omni-surface-3d rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-semibold text-[#eefbf4]">New universal client contact</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input type="text" placeholder="Full name *" value={fullName} onChange={(e) => setFullName(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-sm" />
                <input type="text" placeholder="Phone number *" value={phone} onChange={(e) => setPhone(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-sm font-mono" />
                <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-sm" />
                <input type="text" placeholder={preset.customFieldLabel} value={property} onChange={(e) => setProperty(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-sm" />
                <input type="text" placeholder="Location" value={location} onChange={(e) => setLocation(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-sm" />
                <div className="flex gap-2">
                  <select value={source} onChange={(e) => setSource(e.target.value)} className="omni-input flex-1 rounded-xl px-2.5 py-2 text-xs">
                    {preset.leadSources.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <input type="number" placeholder="Value" value={dealValue} onChange={(e) => setDealValue(e.target.value)} className="omni-input w-24 rounded-xl px-2.5 py-2 text-xs font-mono" />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-xs text-[#98b4a6] mb-1">Preset category</label>
                  <select value={category} onChange={(e) => setCategory(e.target.value)} className="omni-input w-full rounded-xl px-3 py-2 text-xs">
                    {allCategories.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#98b4a6] mb-1">Or custom category</label>
                  <input type="text" placeholder="e.g., HOA Board, Metal Roof" value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} className="omni-input w-full rounded-xl px-3 py-2 text-xs" />
                </div>
                <div className="flex flex-wrap items-end gap-4 pb-1.5 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[#eefbf4]">
                    <input type="checkbox" checked={addToCallingList} onChange={(e) => setAddToCallingList(e.target.checked)} className="accent-[#00e887] h-4 w-4" />
                    <span>Add to Calling List</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[#eefbf4]">
                    <input type="checkbox" checked={addToTextingList} onChange={(e) => setAddToTextingList(e.target.checked)} className="accent-[#00e887] h-4 w-4" />
                    <span>Add to Texting List</span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowAdd(false)} className="omni-btn-secondary rounded-xl px-4 py-2 text-xs cursor-pointer">Cancel</button>
                <button type="button" onClick={handleCreate} disabled={busy || !fullName.trim() || !phone.trim()} className="omni-btn-primary rounded-xl px-5 py-2 text-xs cursor-pointer disabled:opacity-50">
                  {busy ? 'Saving...' : 'Save to Universal List'}
                </button>
              </div>
            </div>
          )}

          {/* CSV Import with List Assignment */}
          {showImport && (
            <div className="omni-surface-3d rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#eefbf4]">Batch CSV import (name, phone, location, notes, category)</h3>
                <div className="flex items-center gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={csvToCalling} onChange={(e) => setCsvToCalling(e.target.checked)} className="accent-[#00e887]" />
                    Calling List
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={csvToTexting} onChange={(e) => setCsvToTexting(e.target.checked)} className="accent-[#00e887]" />
                    Texting List
                  </label>
                </div>
              </div>
              <textarea rows={4} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="omni-input w-full rounded-xl p-3 text-xs font-mono" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowImport(false)} className="omni-btn-secondary rounded-xl px-4 py-2 text-xs cursor-pointer">Cancel</button>
                <button type="button" onClick={handleCsvImport} disabled={busy} className="omni-btn-primary rounded-xl px-4 py-2 text-xs cursor-pointer disabled:opacity-50">
                  {busy ? 'Importing...' : 'Import to Universal List'}
                </button>
              </div>
            </div>
          )}

          {/* Bulk Action Bar */}
          {selectedIds.length > 0 && (
            <div className="omni-surface rounded-2xl px-4 py-3 border border-[#00e887]/40 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-[#00e887]">
                {selectedIds.length} contact(s) selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleBulkAction({ addTag: CALLING_LIST_TAG, label: 'Added to Calling List' })}
                  className="omni-btn-secondary rounded-lg px-3 py-1.5 text-xs cursor-pointer"
                >
                  + Calling List
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleBulkAction({ addTag: TEXTING_LIST_TAG, label: 'Added to Texting List' })}
                  className="omni-btn-secondary rounded-lg px-3 py-1.5 text-xs cursor-pointer"
                >
                  + Texting List
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleBulkAction({ removeTag: CALLING_LIST_TAG, label: 'Removed from Calling List' })}
                  className="omni-btn-secondary rounded-lg px-3 py-1.5 text-xs cursor-pointer"
                >
                  - Calling
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleBulkAction({ removeTag: TEXTING_LIST_TAG, label: 'Removed from Texting List' })}
                  className="omni-btn-secondary rounded-lg px-3 py-1.5 text-xs cursor-pointer"
                >
                  - Texting
                </button>
                <select
                  value={bulkCategory}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBulkCategory(val);
                    if (val) handleBulkAction({ category: val, label: `Categorized as ${val}` });
                  }}
                  className="omni-input rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <option value="">Set category...</option>
                  {allCategories.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
                <button type="button" onClick={() => setSelectedIds([])} className="text-xs text-[#98b4a6] hover:text-white px-2 cursor-pointer">
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Universal List Table */}
          <div className="omni-surface rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-emerald-500/15 text-xs text-[#79998a] bg-[#08100d]">
                    <th className="py-3 px-4 w-10">
                      <button type="button" onClick={toggleSelectAll} className="text-[#98b4a6] hover:text-[#00e887] cursor-pointer" aria-label="Select all contacts">
                        {allFilteredSelected ? <CheckSquare className="h-4 w-4 text-[#00e887]" /> : <Square className="h-4 w-4" />}
                      </button>
                    </th>
                    <th className="py-3 px-3 font-medium">Client</th>
                    <th className="py-3 px-3 font-medium">Phone</th>
                    <th className="py-3 px-3 font-medium">Category</th>
                    <th className="py-3 px-3 font-medium">Markings (Roofing / Construction / RE)</th>
                    <th className="py-3 px-3 font-medium">Lists (toggle)</th>
                    <th className="py-3 px-3 font-medium">Consent</th>
                    <th className="py-3 px-3 font-medium text-right">Value</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-500/10">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-sm text-[#79998a]">
                        No contacts match this filter. Create a client contact or switch list tabs above.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((c) => {
                      const inCall = isOnCallingList(c);
                      const inText = isOnTextingList(c);
                      const cat = getContactCategory(c);
                      const marks = getContactMarks(c);
                      const isSel = selectedIds.includes(c.id);
                      const markToneClass = (tone: string) =>
                        tone === 'red'
                          ? 'border-red-500/45 bg-red-500/15 text-red-200'
                          : tone === 'amber'
                            ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                            : tone === 'purple'
                              ? 'border-purple-500/45 bg-purple-500/15 text-purple-200'
                              : tone === 'sky'
                                ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                                : 'border-emerald-500/45 bg-emerald-500/15 text-[#a7f3d0]';
                      return (
                        <tr key={c.id} className="hover:bg-emerald-500/[0.04] transition-colors">
                          <td className="py-3 px-4">
                            <button type="button" onClick={() => toggleSelectOne(c.id)} className="text-[#98b4a6] hover:text-[#00e887] cursor-pointer" aria-label={`Select ${c.fullName}`}>
                              {isSel ? <CheckSquare className="h-4 w-4 text-[#00e887]" /> : <Square className="h-4 w-4" />}
                            </button>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-medium text-[#eefbf4]">{c.fullName}</div>
                            <div className="text-xs text-[#79998a]">{c.location} · {c.leadStatus || c.pipelineStage}</div>
                          </td>
                          <td className="py-3 px-3 font-mono text-xs text-[#b5d6c5] omni-tabular">{c.displayPhone}</td>
                          <td className="py-3 px-3">
                            <select
                              value={cat}
                              onChange={(e) => handleCategoryChange(c, e.target.value)}
                              className="omni-input rounded-lg px-2 py-1 text-xs"
                            >
                              <option value="">Uncategorized</option>
                              {allCategories.map((opt) => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap items-center gap-1 max-w-[230px]">
                              {marks.map((m) => {
                                const def = TRADE_LEAD_MARKS.find((opt) => opt.label === m);
                                return (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => handleToggleLeadMark(c, m)}
                                    title={`Click to remove "${m}"`}
                                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${markToneClass(def?.tone || 'emerald')}`}
                                  >
                                    {m} ×
                                  </button>
                                );
                              })}
                              <select
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) handleToggleLeadMark(c, e.target.value);
                                }}
                                className="omni-input rounded-md px-1.5 py-0.5 text-[10px] w-[78px]"
                                aria-label={`Mark ${c.fullName}`}
                              >
                                <option value="">+ Mark</option>
                                {TRADE_LEAD_MARKS.filter((m) => !marks.includes(m.label)).map((m) => (
                                  <option key={m.id} value={m.label}>
                                    {m.label} ({m.sector})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleToggleList(c, CALLING_LIST_TAG, 'Calling List')}
                                className={`rounded-lg px-2 py-1 text-[11px] font-medium border cursor-pointer whitespace-nowrap transition-colors ${
                                  inCall
                                    ? 'border-[#00e887]/50 bg-emerald-500/20 text-[#00e887]'
                                    : 'border-white/10 bg-black/40 text-[#79998a] hover:border-emerald-500/30'
                                }`}
                              >
                                {inCall ? '✓ Calling' : '+ Calling'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleList(c, TEXTING_LIST_TAG, 'Texting List')}
                                className={`rounded-lg px-2 py-1 text-[11px] font-medium border cursor-pointer whitespace-nowrap transition-colors ${
                                  inText
                                    ? 'border-sky-400/50 bg-sky-500/20 text-sky-300'
                                    : 'border-white/10 bg-black/40 text-[#79998a] hover:border-sky-400/30'
                                }`}
                              >
                                {inText ? '✓ Texting' : '+ Texting'}
                              </button>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-xs">
                            <span className={c.suppressed ? 'text-red-400' : 'text-[#00e887]'}>
                              {c.suppressed ? 'Suppressed' : `SMS ${c.smsConsent ? '✓' : '—'} · Call ${c.voiceConsent ? '✓' : '—'}`}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs text-[#eefbf4] omni-tabular">
                            ${(c.dealValue || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onOpenConversation(c.id)}
                                className="rounded-lg p-1.5 text-[#00e887] hover:bg-emerald-500/15 cursor-pointer"
                                title="Open unified inbox"
                              >
                                <MessageSquare className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onCallContact(c)}
                                className="rounded-lg p-1.5 text-[#98b4a6] hover:bg-emerald-500/15 hover:text-[#00e887] cursor-pointer"
                                title="Call contact"
                              >
                                <PhoneCall className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* TEMPLATES & SCRIPTS HUB */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 omni-surface-3d rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#eefbf4]">
              {tplId ? 'Edit template' : 'Create reusable template'}
            </h3>
            <input
              type="text"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="Template name (e.g., Storm Inspection Intro)"
              className="omni-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#98b4a6] mb-1">Channel</label>
                <select
                  value={tplChannel}
                  onChange={(e) => setTplChannel(e.target.value as 'sms' | 'call_script' | 'both')}
                  className="omni-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="sms">SMS / Texting</option>
                  <option value="call_script">Call Script</option>
                  <option value="both">Both SMS & Call</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#98b4a6] mb-1">Category</label>
                <select
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value)}
                  className="omni-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {allCategories.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <span className="text-xs text-[#98b4a6]">Message or script body</span>
                <div className="flex gap-2 text-[11px] text-[#00e887] font-mono">
                  {['{{firstName}}', '{{location}}', '{{company}}'].map((v) => (
                    <button key={v} type="button" onClick={() => setTplBody((b) => `${b} ${v}`)} className="hover:underline cursor-pointer">
                      +{v}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={5}
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                placeholder="Write a personalized SMS template or outbound calling script..."
                className="omni-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              {tplId && (
                <button
                  type="button"
                  onClick={() => {
                    setTplId(undefined);
                    setTplName('');
                    setTplBody('');
                  }}
                  className="omni-btn-secondary rounded-xl px-4 py-2 text-xs cursor-pointer"
                >
                  Cancel edit
                </button>
              )}
              <button
                type="button"
                disabled={busy || !tplName.trim() || !tplBody.trim()}
                onClick={handleSaveTemplate}
                className="omni-btn-primary rounded-xl px-5 py-2 text-xs cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Saving...' : tplId ? 'Update Template' : 'Save Template'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 omni-surface rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#eefbf4]">Saved templates & scripts</h3>
              <div className="flex items-center gap-1 rounded-lg bg-black/50 p-1 border border-emerald-500/15">
                {(['all', 'sms', 'call_script', 'both'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setTplFilter(f)}
                    className={`rounded-md px-2.5 py-1 text-[11px] capitalize cursor-pointer ${
                      tplFilter === f ? 'bg-emerald-500/20 text-[#00e887]' : 'text-[#79998a]'
                    }`}
                  >
                    {f.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {filteredTemplates.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#79998a]">
                No templates saved in this category yet. Create one on the left to use across Campaigns, Unified Inbox, and the 3-Line Dialer.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredTemplates.map((t) => (
                  <div key={t.id} className="rounded-xl border border-emerald-500/15 bg-[#09120e] p-4 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-[#eefbf4]">{t.name}</div>
                        <div className="text-[11px] text-[#00e887]">
                          {t.channel.replace('_', ' ').toUpperCase()} · {t.category}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setTplId(t.id);
                            setTplName(t.name);
                            setTplChannel(t.channel);
                            setTplCategory(t.category);
                            setTplBody(t.body);
                          }}
                          className="rounded-lg p-1.5 text-[#98b4a6] hover:bg-emerald-500/15 hover:text-[#00e887] cursor-pointer"
                          title="Edit template"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(t)}
                          className="rounded-lg p-1.5 text-[#98b4a6] hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                          title="Delete template"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-[#98b4a6] whitespace-pre-wrap">{t.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
