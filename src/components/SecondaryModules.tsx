import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { ConfirmDialog } from './ConfirmDialog';
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  GoogleCalendarApiError,
  type GoogleCalendarEvent,
  type GoogleCalendarListItem,
  listGoogleCalendarEvents,
  listGoogleCalendars,
} from '../lib/googleCalendar';
import { requestAiConversationSearch } from '../lib/aiClient';
import {
  addAppointmentWithSync,
  addTaskQuick,
  fetchAllTenantsForSuperAdmin,
  updateContactFields,
} from '../lib/crmService';
import { ALL_INDUSTRIES, INDUSTRY_PRESETS, ROLE_LABELS } from '../lib/presets';
import type {
  Appointment,
  AuditLog,
  AutomationRule,
  Campaign,
  Contact,
  IndustryType,
  PhoneNumberRecord,
  TaskItem,
  Tenant,
  TenantMember,
} from '../types/crm';

/* 1. PIPELINES */
export function PipelinesView({
  tenant,
  contacts,
  onOpenConversation,
  onToast,
}: {
  tenant: Tenant;
  contacts: Contact[];
  onOpenConversation: (id: string) => void;
  onToast: (m: string, t?: 'success' | 'error' | 'warn') => void;
}) {
  const preset = INDUSTRY_PRESETS[tenant.industry] || INDUSTRY_PRESETS['Roofing & Solar'];
  const moveStage = async (contact: Contact, nextStage: string) => {
    try {
      await updateContactFields(tenant.id, contact.id, { pipelineStage: nextStage });
      onToast(`${contact.fullName} moved to ${nextStage}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update stage.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-semibold text-[#eefbf4]">{tenant.industry} Sales Pipeline</h2>
        <p className="text-xs text-[#98b4a6] mt-0.5">
          Configurable stage workflow synchronized with customer timelines.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-4 items-start">
        {preset.stages.map((stage, sIdx) => {
          const items = contacts.filter((c) => c.pipelineStage === stage);
          const stageValue = items.reduce((sum, c) => sum + (c.dealValue || 0), 0);
          const nextStage = preset.stages[sIdx + 1];
          return (
            <div key={stage} className="omni-surface rounded-2xl p-4 space-y-3 min-h-[300px]">
              <div className="flex items-center justify-between border-b border-emerald-500/15 pb-2.5">
                <div>
                  <div className="text-sm font-semibold text-[#eefbf4]">{stage}</div>
                  <div className="text-[11px] font-mono text-[#00e887] omni-tabular">
                    {items.length} · ${stageValue.toLocaleString()}
                  </div>
                </div>
              </div>
              <div className="space-y-2.5">
                {items.map((c) => (
                  <div key={c.id} className="rounded-xl border border-emerald-500/15 bg-[#09120e] p-3 space-y-2">
                    <button
                      type="button"
                      onClick={() => onOpenConversation(c.id)}
                      className="text-left text-sm font-medium text-[#eefbf4] hover:text-[#00e887] cursor-pointer block"
                    >
                      {c.fullName}
                    </button>
                    <div className="text-[11px] text-[#79998a]">
                      {c.location} · Score {c.leadScore}
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono text-xs text-[#b5d6c5] omni-tabular">
                        ${(c.dealValue || 0).toLocaleString()}
                      </span>
                      {nextStage && (
                        <button
                          type="button"
                          onClick={() => moveStage(c, nextStage)}
                          className="text-[11px] text-[#00e887] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          Advance
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {items.length === 0 && (
                  <div className="py-6 text-center text-xs text-[#617d70]">Empty stage</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* 2. AUTOMATIONS */
export function AutomationsView({
  tenant,
  userUid,
  automations,
  onRefresh,
  onToast,
}: {
  tenant: Tenant;
  userUid: string;
  automations: AutomationRule[];
  onRefresh: () => void;
  onToast: (m: string, t?: 'success' | 'error' | 'warn') => void;
}) {
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState('Call disposition = Callback requested');
  const [action, setAction] = useState('Create follow-up task + notify rep');
  const [saving, setSaving] = useState(false);

  const createRule = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const id = `auto_${Date.now().toString(36)}`;
      const now = serverTimestamp();
      await setDoc(doc(db, 'tenants', tenant.id, 'automations', id), {
        name: name.trim().slice(0, 140),
        trigger,
        condition: 'Contact not suppressed',
        action,
        enabled: true,
        runCount: 0,
        createdByUid: userUid,
        createdAt: now,
        updatedAt: now,
      });
      setName('');
      onRefresh();
      onToast('Automation workflow created.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create rule.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleRule = async (rule: AutomationRule) => {
    try {
      await updateDoc(doc(db, 'tenants', tenant.id, 'automations', rule.id), {
        enabled: !rule.enabled,
        updatedAt: serverTimestamp(),
      });
      onRefresh();
      onToast(`${rule.name} ${rule.enabled ? 'paused' : 'enabled'}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to toggle rule.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="omni-surface-3d rounded-2xl p-6 space-y-4">
        <h2 className="text-xl font-semibold text-[#eefbf4]">Workflow Automation Builder</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Workflow name..." className="omni-input rounded-xl px-3.5 py-2 text-sm" />
          <select value={trigger} onChange={(e) => setTrigger(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-xs">
            <option>Call disposition = Callback requested</option>
            <option>Call disposition = Appointment scheduled</option>
            <option>Inbound SMS contains STOP / UNSUBSCRIBE</option>
            <option>Missed inbound call</option>
            <option>New lead created</option>
          </select>
          <select value={action} onChange={(e) => setAction(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-xs">
            <option>Create follow-up task + notify rep</option>
            <option>Send compliant SMS follow-up</option>
            <option>Suppress phone globally across all campaigns</option>
            <option>Move pipeline stage to Contacted</option>
          </select>
          <button type="button" onClick={createRule} disabled={saving || !name.trim()} className="omni-btn-primary rounded-xl px-4 py-2 text-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50">
            <Plus className="h-4 w-4" />
            <span>Add Workflow</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {automations.length === 0 ? (
          <div className="omni-surface rounded-2xl p-8 text-sm text-[#79998a]">
            No automation workflows yet. Create your first trigger-action rule above.
          </div>
        ) : (
          automations.map((rule) => (
            <div key={rule.id} className="omni-surface rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-[#eefbf4]">{rule.name}</h3>
                  <p className="text-xs text-[#98b4a6] mt-1">
                    When: <span className="text-[#eefbf4]">{rule.trigger}</span>
                  </p>
                  <p className="text-xs text-[#98b4a6] mt-0.5">
                    Then: <span className="text-[#00e887]">{rule.action}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleRule(rule)}
                  className="text-[#00e887] cursor-pointer"
                  aria-label="Toggle workflow"
                >
                  {rule.enabled ? <ToggleRight className="h-7 w-7" /> : <ToggleLeft className="h-7 w-7 text-[#617d70]" />}
                </button>
              </div>
              <div className="text-xs text-[#79998a] font-mono border-t border-emerald-500/10 pt-2.5 flex justify-between">
                <span>{rule.enabled ? 'Active' : 'Paused'}</span>
                <span className="omni-tabular">{rule.runCount} executions</span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* 3. CALENDAR & TASKS (Synced with Google Calendar) */
export function CalendarView({
  tenant,
  userUid,
  userName,
  contacts,
  appointments,
  tasks,
  accessToken,
  onReconnectGoogle,
  onStatusReport,
  onRefresh,
  onToast,
}: {
  tenant: Tenant;
  userUid: string;
  userName: string;
  contacts: Contact[];
  appointments: Appointment[];
  tasks: TaskItem[];
  accessToken: string | null;
  onReconnectGoogle: () => void;
  onStatusReport?: (status: { state: 'ok' | 'error'; code?: number; message: string }) => void;
  onRefresh: () => void;
  onToast: (m: string, t?: 'success' | 'error' | 'warn') => void;
}) {
  const [contactId, setContactId] = useState(contacts[0]?.id || '');
  const [title, setTitle] = useState('Site Inspection Consultation');
  const [dateTime, setDateTime] = useState(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  const [syncToGoogle, setSyncToGoogle] = useState(true);
  const [busy, setBusy] = useState(false);

  const [calendars, setCalendars] = useState<GoogleCalendarListItem[]>([]);
  const [selectedCalendarId, setSelectedCalendarId] = useState('primary');
  const [gcalEvents, setGcalEvents] = useState<GoogleCalendarEvent[]>([]);
  const [loadingGcal, setLoadingGcal] = useState(false);
  const [gcalError, setGcalError] = useState<string | null>(null);
  const [gcalErrorCode, setGcalErrorCode] = useState<number | undefined>(undefined);

  const [pendingGcal, setPendingGcal] = useState<
    | { type: 'create'; summary: string; startIso: string; endIso: string; location: string; description: string; attendeeEmail?: string }
    | { type: 'delete'; event: GoogleCalendarEvent }
    | null
  >(null);

  const loadGoogleCalendar = async (calId = selectedCalendarId) => {
    if (!accessToken) return;
    setLoadingGcal(true);
    setGcalError(null);
    setGcalErrorCode(undefined);
    try {
      const [calList, evList] = await Promise.all([
        listGoogleCalendars(accessToken),
        listGoogleCalendarEvents(accessToken, calId),
      ]);
      setCalendars(calList);
      setGcalEvents(evList);
      onStatusReport?.({
        state: 'ok',
        message: `Connected — ${evList.length} Google Calendar event(s) synced.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Google Calendar.';
      const code = err instanceof GoogleCalendarApiError ? err.status : undefined;
      setGcalError(msg);
      setGcalErrorCode(code);
      onStatusReport?.({ state: 'error', code, message: msg });
    } finally {
      setLoadingGcal(false);
    }
  };

  useEffect(() => {
    if (accessToken) {
      loadGoogleCalendar(selectedCalendarId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, selectedCalendarId]);

  const book = async () => {
    const contact = contacts.find((c) => c.id === contactId) || contacts[0];
    if (!contact || !title.trim()) {
      onToast('Add at least one contact before booking an appointment.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const startIso = new Date(dateTime).toISOString();
      const endIso = new Date(new Date(dateTime).getTime() + 60 * 60 * 1000).toISOString();
      await addAppointmentWithSync({
        tenantId: tenant.id,
        contact,
        title: title.trim(),
        scheduledAt: startIso,
        location: contact.companyOrProperty || contact.location,
        notes: 'Scheduled from OmniReach Calendar.',
        actorUid: userUid,
        actorName: userName,
      });
      await addTaskQuick({
        tenantId: tenant.id,
        contactId: contact.id,
        contactName: contact.fullName,
        title: `Confirm appointment with ${contact.fullName}`,
        priority: 'Medium',
        assignedUid: userUid,
        source: 'Calendar sync',
      });
      onRefresh();
      onToast('Appointment booked and synced to customer timeline.', 'success');

      if (syncToGoogle && accessToken) {
        setPendingGcal({
          type: 'create',
          summary: `${title.trim()} — ${contact.fullName}`,
          startIso,
          endIso,
          location: contact.companyOrProperty || contact.location || '',
          description: `OmniReach appointment for ${contact.fullName} (${contact.displayPhone}).`,
          attendeeEmail: contact.email || undefined,
        });
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Booking failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const confirmGcalAction = async () => {
    if (!pendingGcal || !accessToken) return;
    setBusy(true);
    try {
      if (pendingGcal.type === 'create') {
        await createGoogleCalendarEvent(accessToken, {
          calendarId: selectedCalendarId,
          summary: pendingGcal.summary,
          startIso: pendingGcal.startIso,
          endIso: pendingGcal.endIso,
          location: pendingGcal.location,
          description: pendingGcal.description,
          attendeeEmail: pendingGcal.attendeeEmail,
        });
        onToast('Event added to your Google Calendar.', 'success');
      } else {
        await deleteGoogleCalendarEvent(accessToken, pendingGcal.event.id, selectedCalendarId);
        onToast('Event deleted from Google Calendar.', 'success');
      }
      await loadGoogleCalendar(selectedCalendarId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Google Calendar action failed.', 'error');
    } finally {
      setBusy(false);
      setPendingGcal(null);
    }
  };

  const toggleTask = async (t: TaskItem) => {
    try {
      await updateDoc(doc(db, 'tenants', tenant.id, 'tasks', t.id), {
        status: t.status === 'open' ? 'completed' : 'open',
        updatedAt: serverTimestamp(),
      });
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Task update failed.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Live Google Calendar Bar */}
      <div className="omni-surface-3d rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-[#00e887]">Google Calendar Sync</div>
          <h2 className="text-xl font-semibold text-[#eefbf4]">Calendar & Live Schedule</h2>
          <p className="text-xs text-[#98b4a6] mt-0.5">
            {accessToken
              ? `Connected to Google Calendar (${gcalEvents.length} upcoming/recent events).`
              : 'Connect your Google account to view and create real Google Calendar events.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {accessToken ? (
            <>
              {calendars.length > 0 && (
                <select
                  value={selectedCalendarId}
                  onChange={(e) => setSelectedCalendarId(e.target.value)}
                  className="omni-input rounded-xl px-3 py-2 text-xs"
                >
                  {calendars.map((cal) => (
                    <option key={cal.id} value={cal.id}>
                      {cal.summary}{cal.primary ? ' (Primary)' : ''}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => loadGoogleCalendar(selectedCalendarId)}
                disabled={loadingGcal}
                className="omni-btn-secondary rounded-xl px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingGcal ? 'animate-spin' : ''}`} />
                <span>Sync Now</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onReconnectGoogle}
              className="inline-flex items-center gap-2.5 rounded-xl bg-white px-4 py-2 text-xs font-medium text-[#1f1f1f] shadow-md hover:bg-neutral-100 cursor-pointer"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              <span>Sign in with Google</span>
            </button>
          )}
        </div>
      </div>

      {gcalError && (
        <div className="rounded-2xl border border-red-500/40 bg-red-950/50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-red-100">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <span>{gcalError}</span>
          </div>
          {gcalErrorCode === 401 && (
            <button type="button" onClick={onReconnectGoogle} className="omni-btn-secondary rounded-lg px-3 py-1.5 cursor-pointer">
              Reconnect Google
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 space-y-5">
          <div className="omni-surface rounded-2xl p-6 space-y-3">
            <h3 className="text-base font-semibold text-[#eefbf4]">Schedule Appointment</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select value={contactId} onChange={(e) => setContactId(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-xs">
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>{c.fullName}</option>
                ))}
              </select>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-sm" />
              <input type="datetime-local" value={dateTime} onChange={(e) => setDateTime(e.target.value)} className="omni-input rounded-xl px-3 py-2 text-xs font-mono" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-[#b5d6c5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncToGoogle}
                  onChange={(e) => setSyncToGoogle(e.target.checked)}
                  disabled={!accessToken}
                  className="accent-[#00e887]"
                />
                <span>Also create event on Google Calendar</span>
              </label>
              <button type="button" onClick={book} disabled={busy || contacts.length === 0} className="omni-btn-primary rounded-xl px-5 py-2 text-sm inline-flex items-center gap-2 cursor-pointer disabled:opacity-50">
                <Calendar className="h-4 w-4" />
                <span>{busy ? 'Booking...' : 'Book & Sync Timeline'}</span>
              </button>
            </div>
          </div>

          {/* Live Google Calendar Events */}
          <div className="omni-surface rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#eefbf4]">
                Google Calendar Events ({gcalEvents.length})
              </h3>
              {loadingGcal && <span className="text-xs text-[#00e887]">Loading...</span>}
            </div>
            {!accessToken ? (
              <p className="text-xs text-[#79998a]">Sign in with Google above to view your live Google Calendar events.</p>
            ) : gcalEvents.length === 0 ? (
              <p className="text-xs text-[#79998a]">No events found on this calendar for the selected window.</p>
            ) : (
              <div className="divide-y divide-emerald-500/10 max-h-80 overflow-y-auto omni-scrollbar">
                {gcalEvents.map((ev) => {
                  const when = ev.start?.dateTime || ev.start?.date;
                  return (
                    <div key={ev.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#eefbf4] truncate">
                          {ev.summary || '(Untitled event)'}
                        </div>
                        <div className="text-xs text-[#98b4a6] mt-0.5 truncate">
                          {ev.location || ev.description || 'Google Calendar'}
                        </div>
                        <div className="font-mono text-[11px] text-[#00e887] mt-0.5 omni-tabular">
                          {when ? new Date(when).toLocaleString() : '—'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {ev.htmlLink && (
                          <a
                            href={ev.htmlLink}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-lg p-1.5 text-[#98b4a6] hover:text-[#00e887]"
                            title="Open in Google Calendar"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setPendingGcal({ type: 'delete', event: ev })}
                          className="rounded-lg p-1.5 text-[#98b4a6] hover:text-red-400 cursor-pointer"
                          title="Delete Google Calendar event"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-5">
          <div className="omni-surface rounded-2xl p-6 space-y-3">
            <h3 className="text-base font-semibold text-[#eefbf4]">CRM Appointments ({appointments.length})</h3>
            {appointments.length === 0 ? (
              <p className="text-sm text-[#79998a]">No CRM appointments scheduled yet.</p>
            ) : (
              <div className="divide-y divide-emerald-500/10 max-h-60 overflow-y-auto omni-scrollbar">
                {appointments.map((a) => (
                  <div key={a.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-[#eefbf4]">{a.title}</div>
                      <div className="text-xs text-[#98b4a6]">
                        {a.contactName} · {a.location}
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#00e887] omni-tabular">
                      {new Date(a.scheduledAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="omni-surface rounded-2xl p-6 space-y-3">
            <h3 className="text-base font-semibold text-[#eefbf4]">Follow-up tasks ({tasks.length})</h3>
            {tasks.length === 0 ? (
              <p className="text-sm text-[#79998a]">No open follow-up tasks.</p>
            ) : (
              <div className="divide-y divide-emerald-500/10">
                {tasks.map((t) => (
                  <div key={t.id} className="py-3 flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleTask(t)}
                      className="flex items-start gap-2.5 text-left cursor-pointer"
                    >
                      <CheckCircle2
                        className={`h-4 w-4 mt-0.5 shrink-0 ${t.status === 'completed' ? 'text-[#00e887]' : 'text-[#617d70]'}`}
                      />
                      <div>
                        <div className={`text-sm ${t.status === 'completed' ? 'line-through text-[#617d70]' : 'text-[#eefbf4]'}`}>
                          {t.title}
                        </div>
                        <div className="text-[11px] text-[#79998a]">
                          {t.priority} priority · {t.source}
                        </div>
                      </div>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={pendingGcal !== null}
        title={pendingGcal?.type === 'create' ? 'Add event to Google Calendar?' : 'Delete event from Google Calendar?'}
        description={
          pendingGcal?.type === 'create'
            ? `Create "${pendingGcal.summary}" on ${new Date(pendingGcal.startIso).toLocaleString()} in your Google Calendar?`
            : `Permanently remove "${pendingGcal?.event.summary || 'Untitled event'}" from your Google Calendar?`
        }
        confirmLabel={pendingGcal?.type === 'create' ? 'Create Event' : 'Delete Event'}
        destructive={pendingGcal?.type === 'delete'}
        busy={busy}
        onCancel={() => setPendingGcal(null)}
        onConfirm={confirmGcalAction}
      />
    </div>
  );
}

/* 4. ANALYTICS & AI CONVERSATION SEARCH */
export function AnalyticsView({
  tenant,
  contacts,
  campaigns,
  onToast,
}: {
  tenant: Tenant;
  contacts: Contact[];
  campaigns: Campaign[];
  onToast: (m: string, t?: 'success' | 'error' | 'warn') => void;
}) {
  const [aiQuery, setAiQuery] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [searching, setSearching] = useState(false);

  const stageCounts = (INDUSTRY_PRESETS[tenant.industry]?.stages || ['New Lead', 'Contacted', 'Inspection Pending', 'Proposal Sent', 'Closed Won']).map(
    (stage) => ({
      stage,
      count: contacts.filter((c) => c.pipelineStage === stage).length,
    }),
  );

  const estSmsCost = ((tenant.smsUsageCount || 0) * 0.0085).toFixed(2);
  const estVoiceCost = ((tenant.callMinutesCount || 0) * 0.015).toFixed(2);
  const estAiCost = ((tenant.aiActionsCount || 0) * 0.004).toFixed(2);

  const runSearch = async () => {
    if (!aiQuery.trim()) return;
    setSearching(true);
    try {
      const ctx = contacts
        .map((c) => `${c.fullName} (${c.location}, ${c.pipelineStage}, Score ${c.leadScore}): ${c.companyOrProperty}. AI Note: ${c.aiSummary}`)
        .join('\n');
      const res = await requestAiConversationSearch({ query: aiQuery.trim(), context: ctx || 'No records yet.' });
      setAiAnswer(res.answer);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'AI search failed.', 'error');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="omni-surface rounded-2xl p-5">
          <div className="text-xs text-[#98b4a6]">Estimated SMS usage cost</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#eefbf4] omni-tabular">${estSmsCost}</div>
          <div className="text-xs text-[#617d70] mt-1">{tenant.smsUsageCount} segments tracked</div>
        </div>
        <div className="omni-surface rounded-2xl p-5">
          <div className="text-xs text-[#98b4a6]">Estimated calling minutes cost</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#eefbf4] omni-tabular">${estVoiceCost}</div>
          <div className="text-xs text-[#617d70] mt-1">{tenant.callMinutesCount} minutes tracked</div>
        </div>
        <div className="omni-surface rounded-2xl p-5">
          <div className="text-xs text-[#98b4a6]">Estimated AI intelligence cost</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#00e887] omni-tabular">${estAiCost}</div>
          <div className="text-xs text-[#617d70] mt-1">{tenant.aiActionsCount} analyses · {campaigns.length} campaigns</div>
        </div>
      </div>

      <div className="omni-surface rounded-2xl p-6">
        <h3 className="text-base font-semibold text-[#eefbf4] mb-4">Pipeline conversion distribution</h3>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={stageCounts}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(16,185,129,0.12)" />
              <XAxis dataKey="stage" stroke="#617d70" fontSize={12} />
              <YAxis stroke="#617d70" fontSize={12} allowDecimals={false} />
              <Tooltip contentStyle={{ backgroundColor: '#07100c', borderColor: 'rgba(0,232,135,0.35)', borderRadius: '12px', color: '#eefbf4' }} />
              <Bar dataKey="count" name="Opportunities" fill="#00e887" radius={[8, 8, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="omni-surface-3d rounded-2xl p-6 space-y-3">
        <h3 className="text-base font-semibold text-[#eefbf4]">AI Conversation & Record Search</h3>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[#617d70] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder='Ask across CRM records (e.g., "Which leads want a roof inspection before hurricane season?")'
              className="omni-input w-full rounded-xl pl-9 pr-3 py-2.5 text-sm"
            />
          </div>
          <button type="button" onClick={runSearch} disabled={searching} className="omni-btn-primary rounded-xl px-5 py-2.5 text-sm cursor-pointer disabled:opacity-50">
            {searching ? 'Searching...' : 'Search'}
          </button>
        </div>
        {aiAnswer && (
          <div className="rounded-xl border border-emerald-500/20 bg-black/40 p-4 text-sm text-[#eefbf4] leading-relaxed whitespace-pre-wrap">
            {aiAnswer}
          </div>
        )}
      </div>
    </div>
  );
}

/* 5. TEAM & RBAC */
export function TeamView({ members }: { members: TenantMember[] }) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-semibold text-[#eefbf4]">Team & Role Permissions</h2>
        <p className="text-xs text-[#98b4a6] mt-0.5">
          7-tier SaaS RBAC enforced by Firestore security rules.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {members.map((m, idx) => (
          <div key={m.uid} className="omni-surface rounded-2xl p-5 flex items-center gap-4">
            <img
              src={idx % 2 === 0 ? '/src/assets/images/avatar_rep_one_1798033640797.jpg' : '/src/assets/images/avatar_rep_two_1798033642254.jpg'}
              alt={m.displayName}
              referrerPolicy="no-referrer"
              className="h-14 w-14 rounded-xl object-cover border border-emerald-500/30 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-semibold text-[#eefbf4] truncate">{m.displayName}</div>
              <div className="text-xs text-[#00e887]">{ROLE_LABELS[m.role] || m.role}</div>
              <div className="text-xs text-[#79998a] mt-0.5 truncate">
                {m.teamName || 'Sales'} · {m.availability}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="omni-surface rounded-2xl p-6">
        <h3 className="text-base font-semibold text-[#eefbf4] mb-3">Permission tiers</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            ['Super Admin', 'Entire SaaS platform & billing'],
            ['Company Owner', 'Full isolated company workspace'],
            ['Company Admin', 'Settings, numbers & employees'],
            ['Manager', 'Team oversight & reporting'],
            ['Salesperson', 'Assigned leads & unified inbox'],
            ['Appointment Setter', 'Dialing & appointment booking'],
            ['Read Only', 'Authorized viewing only'],
          ].map(([r, desc]) => (
            <div key={r} className="rounded-xl border border-emerald-500/15 bg-[#09120e] p-3">
              <div className="font-semibold text-[#eefbf4]">{r}</div>
              <div className="text-[#79998a] mt-0.5">{desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* 6. SETTINGS & COMPLIANCE */
export function SettingsView({
  tenant,
  phoneNumbers,
  auditLogs,
  onTenantUpdated,
  onToast,
}: {
  tenant: Tenant;
  phoneNumbers: PhoneNumberRecord[];
  auditLogs: AuditLog[];
  onTenantUpdated: (next: Partial<Tenant>) => void;
  onToast: (m: string, t?: 'success' | 'error' | 'warn') => void;
}) {
  const [name, setName] = useState(tenant.name);
  const [industry, setIndustry] = useState<IndustryType>(tenant.industry);
  const [startHour, setStartHour] = useState(tenant.sendingHoursStart);
  const [endHour, setEndHour] = useState(tenant.sendingHoursEnd);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.id), {
        name: name.trim().slice(0, 120),
        industry,
        sendingHoursStart: startHour,
        sendingHoursEnd: endHour,
        updatedAt: serverTimestamp(),
      });
      onTenantUpdated({ name: name.trim(), industry, sendingHoursStart: startHour, sendingHoursEnd: endHour });
      onToast('Workspace settings saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="omni-surface-3d rounded-2xl p-6 space-y-4">
        <h2 className="text-xl font-semibold text-[#eefbf4]">Workspace & Compliance Settings</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-[#98b4a6] mb-1">Company name (white-label ready)</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="omni-input w-full rounded-xl px-3.5 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-[#98b4a6] mb-1">Industry configuration</label>
            <select value={industry} onChange={(e) => setIndustry(e.target.value as IndustryType)} className="omni-input w-full rounded-xl px-3.5 py-2 text-sm">
              {ALL_INDUSTRIES.map((ind) => (
                <option key={ind} value={ind}>{ind}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-[#98b4a6] mb-1">SMS sending hours start</label>
            <input type="time" value={startHour} onChange={(e) => setStartHour(e.target.value)} className="omni-input w-full rounded-xl px-3.5 py-2 text-sm font-mono" />
          </div>
          <div>
            <label className="block text-xs text-[#98b4a6] mb-1">SMS sending hours end</label>
            <input type="time" value={endHour} onChange={(e) => setEndHour(e.target.value)} className="omni-input w-full rounded-xl px-3.5 py-2 text-sm font-mono" />
          </div>
        </div>
        <button type="button" onClick={save} disabled={saving} className="omni-btn-primary rounded-xl px-5 py-2 text-sm cursor-pointer disabled:opacity-50">
          {saving ? 'Saving...' : 'Save Configuration'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="omni-surface rounded-2xl p-6 space-y-3">
          <h3 className="text-base font-semibold text-[#eefbf4]">Company phone numbers & telecom adapter</h3>
          {phoneNumbers.map((num) => (
            <div key={num.id} className="rounded-xl border border-emerald-500/15 bg-[#09120e] p-3.5 flex items-center justify-between text-xs">
              <div>
                <div className="font-mono text-sm text-[#eefbf4]">{num.displayNumber}</div>
                <div className="text-[#79998a]">{num.label}</div>
              </div>
              <div className="text-right text-[#00e887]">
                <div>{num.provider}</div>
                <div className="text-[#98b4a6]">{num.smsRegistered ? 'SMS Ready' : 'Pending'} · Voice On</div>
              </div>
            </div>
          ))}
        </div>

        <div className="omni-surface rounded-2xl p-6 space-y-3">
          <h3 className="text-base font-semibold text-[#eefbf4]">Compliance audit logs</h3>
          <div className="max-h-60 overflow-y-auto omni-scrollbar divide-y divide-emerald-500/10 text-xs">
            {auditLogs.length === 0 ? (
              <p className="text-[#79998a]">No audit events logged yet.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="py-2.5">
                  <div className="font-mono text-[#00e887]">{log.action}</div>
                  <div className="text-[#eefbf4] mt-0.5">{log.details}</div>
                  <div className="text-[#617d70] mt-0.5">{log.actorName}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* 7. SUPER ADMIN MASTER CONTROL */
export function SuperAdminView({
  onToast,
}: {
  onToast: (m: string, t?: 'success' | 'error' | 'warn') => void;
}) {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const list = await fetchAllTenantsForSuperAdmin();
      setTenants(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load platform tenants.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggleStatus = async (t: Tenant) => {
    try {
      const next = t.status === 'active' ? 'suspended' : 'active';
      await updateDoc(doc(db, 'tenants', t.id), {
        status: next,
        updatedAt: serverTimestamp(),
      });
      await load();
      onToast(`${t.name} is now ${next}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update tenant status.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="omni-surface-3d rounded-2xl p-6 flex items-center gap-4">
        <Shield className="h-8 w-8 text-[#00e887] shrink-0" />
        <div>
          <h2 className="text-2xl font-semibold text-[#eefbf4]">Master Control Panel</h2>
          <p className="text-xs text-[#98b4a6]">
            Platform-wide SaaS tenant governance, usage monitoring, and account controls.
          </p>
        </div>
      </div>

      <div className="omni-surface rounded-2xl overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-emerald-500/15 text-xs text-[#79998a] bg-[#08100d]">
              <th className="py-3 px-4">Company</th>
              <th className="py-3 px-4">Industry</th>
              <th className="py-3 px-4">Plan</th>
              <th className="py-3 px-4 text-right">SMS</th>
              <th className="py-3 px-4 text-right">Voice Min</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-emerald-500/10">
            {loading ? (
              <tr><td colSpan={7} className="py-8 text-center text-xs text-[#79998a]">Loading platform workspaces...</td></tr>
            ) : (
              tenants.map((t) => (
                <tr key={t.id} className="hover:bg-emerald-500/[0.04]">
                  <td className="py-3 px-4 font-medium text-[#eefbf4]">{t.name}</td>
                  <td className="py-3 px-4 text-xs text-[#98b4a6]">{t.industry}</td>
                  <td className="py-3 px-4 text-xs text-[#00e887]">{t.plan}</td>
                  <td className="py-3 px-4 text-right font-mono text-xs omni-tabular">{t.smsUsageCount}</td>
                  <td className="py-3 px-4 text-right font-mono text-xs omni-tabular">{t.callMinutesCount}</td>
                  <td className="py-3 px-4 text-xs capitalize">{t.status}</td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleStatus(t)}
                      className="omni-btn-secondary rounded-lg px-3 py-1 text-xs cursor-pointer"
                    >
                      {t.status === 'active' ? 'Suspend' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
