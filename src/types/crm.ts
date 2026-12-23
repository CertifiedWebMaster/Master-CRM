export type NavModule =
  | 'dashboard'
  | 'leads'
  | 'contacts'
  | 'communications'
  | 'gmail'
  | 'team_chat'
  | 'dialer'
  | 'campaigns'
  | 'pipelines'
  | 'automations'
  | 'calendar'
  | 'analytics'
  | 'team'
  | 'settings'
  | 'super_admin';

export type IndustryType =
  | 'Roofing & Solar'
  | 'Insurance'
  | 'Real Estate & Mortgage'
  | 'Automotive'
  | 'Home Improvement'
  | 'Call Center'
  | 'Appointment Setting'
  | 'Medical & Professional'
  | 'General Sales';

export type UserRole =
  | 'owner'
  | 'admin'
  | 'manager'
  | 'salesperson'
  | 'setter'
  | 'read_only';

export type AvailabilityStatus = 'available' | 'on_call' | 'away' | 'offline';

export type CommunicationChannel =
  | 'sms'
  | 'mms'
  | 'voice_out'
  | 'voice_in'
  | 'note'
  | 'ai'
  | 'appointment'
  | 'system';

export type CallDisposition =
  | 'Interested'
  | 'Appointment scheduled'
  | 'Callback requested'
  | 'No answer'
  | 'Voicemail'
  | 'Not interested'
  | 'Wrong number'
  | 'Do not call'
  | 'Already purchased'
  | 'Follow-up required';

export const ALL_DISPOSITIONS: CallDisposition[] = [
  'Interested',
  'Appointment scheduled',
  'Callback requested',
  'No answer',
  'Voicemail',
  'Not interested',
  'Wrong number',
  'Do not call',
  'Already purchased',
  'Follow-up required',
];

export type ResponseCategory =
  | 'Interested'
  | 'Not interested'
  | 'Requesting more information'
  | 'Requesting a callback'
  | 'Wrong person'
  | 'Stop/opt-out'
  | 'Unclear response';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoUrl: string;
  activeTenantId: string;
  tenantIds?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Tenant {
  id: string;
  name: string;
  industry: IndustryType;
  timezone: string;
  ownerUid: string;
  plan: 'Starter' | 'Professional' | 'Enterprise';
  status: 'active' | 'suspended';
  primaryColor: string;
  sendingHoursStart: string;
  sendingHoursEnd: string;
  rateLimitPerMinute: number;
  smsUsageCount: number;
  callMinutesCount: number;
  aiActionsCount: number;
  demoSeeded: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantMember {
  uid: string;
  displayName: string;
  role: UserRole;
  teamName: string;
  availability: AvailabilityStatus;
  title: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PhoneNumberRecord {
  id: string;
  displayNumber: string;
  normalizedNumber: string;
  label: string;
  provider: 'Simulator' | 'Telnyx' | 'Twilio';
  smsRegistered: boolean;
  voiceEnabled: boolean;
  createdAt?: unknown;
}

export interface Contact {
  id: string;
  fullName: string;
  normalizedPhone: string;
  displayPhone: string;
  email: string;
  companyOrProperty: string;
  location: string;
  leadSource: string;
  pipelineStage: string;
  leadStatus: string;
  assignedUid: string;
  assignedName: string;
  smsConsent: boolean;
  voiceConsent: boolean;
  suppressed: boolean;
  suppressionReason: string;
  leadScore: number;
  leadTier: 'Hot' | 'Warm' | 'Nurture' | 'Low';
  aiSummary: string;
  followUpDate: string;
  dealValue: number;
  tags: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Conversation {
  id: string;
  contactId: string;
  contactName: string;
  normalizedPhone: string;
  lastMessage: string;
  lastChannel: CommunicationChannel;
  lastDirection: 'inbound' | 'outbound' | 'internal';
  assignedUid: string;
  assignedName: string;
  leadStatus: string;
  unreadCount: number;
  lastEventId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TimelineEvent {
  id: string;
  eventId: string;
  channel: CommunicationChannel;
  direction: 'inbound' | 'outbound' | 'internal';
  body: string;
  actorUid: string;
  actorName: string;
  durationSec?: number;
  disposition?: string;
  classification?: string;
  mediaUrl?: string;
  recordingUrl?: string;
  transcript?: string;
  createdAt?: unknown;
}

export type DialerLineState =
  | 'queued'
  | 'ringing'
  | 'answered'
  | 'connected'
  | 'cancelled'
  | 'no_answer'
  | 'voicemail'
  | 'completed';

export interface CallAttempt {
  id: string;
  sessionId: string;
  contactId: string;
  contactName: string;
  normalizedPhone: string;
  lineSlot: number;
  mode: 'manual' | 'single' | 'three_line';
  state: DialerLineState;
  disposition: string;
  durationSec: number;
  agentUid: string;
  agentName: string;
  callerIdNumber: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Campaign {
  id: string;
  name: string;
  senderNumber: string;
  templateBody: string;
  status: 'draft' | 'scheduled' | 'sending' | 'paused' | 'completed';
  targetFilter: string;
  recipientCount: number;
  sentCount: number;
  deliveredCount: number;
  replyCount: number;
  optOutCount: number;
  scheduledFor: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Appointment {
  id: string;
  contactId: string;
  contactName: string;
  title: string;
  scheduledAt: string;
  assignedUid: string;
  assignedName: string;
  location: string;
  status: 'scheduled' | 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskItem {
  id: string;
  contactId: string;
  contactName: string;
  title: string;
  dueAt: string;
  priority: 'High' | 'Medium' | 'Low';
  status: 'open' | 'completed';
  assignedUid: string;
  source: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AutomationRule {
  id: string;
  name: string;
  trigger: string;
  condition: string;
  action: string;
  enabled: boolean;
  runCount: number;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SuppressionRecord {
  id: string;
  normalizedPhone: string;
  channel: 'all' | 'sms' | 'voice';
  reason: string;
  source: string;
  createdByUid: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  action: string;
  details: string;
  actorUid: string;
  actorName: string;
  createdAt?: unknown;
}

export interface AiSummaryResult {
  summary: string;
  keyDetails: string[];
  customerIntent: string;
  sentiment: 'Positive' | 'Neutral' | 'Cautious' | 'Negative';
  suggestedDisposition: CallDisposition;
  suggestedNextStep: string;
  followUpPriority: 'High' | 'Medium' | 'Low';
}

export interface AiSmsClassification {
  category: ResponseCategory;
  confidence: number;
  deterministic: boolean;
  matchedKeyword: string | null;
  rationale: string;
  recommendedAction: string;
}

export interface AiLeadScoreResult {
  score: number;
  tier: 'Hot' | 'Warm' | 'Nurture' | 'Low';
  reasons: string[];
  recommendedAction: string;
}

export interface MessageTemplate {
  id: string;
  name: string;
  channel: 'sms' | 'call_script' | 'both';
  category: string;
  body: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const CALLING_LIST_TAG = 'list:calling';
export const TEXTING_LIST_TAG = 'list:texting';
export const CATEGORY_TAG_PREFIX = 'cat:';

export const DEFAULT_CONTACT_CATEGORIES = [
  'Residential',
  'Commercial',
  'Storm Damage',
  'Solar Prospect',
  'VIP Client',
  'Follow-Up',
  'Referral',
  'Cold Outreach',
];

export function isOnCallingList(contact: Pick<Contact, 'tags'>): boolean {
  return Array.isArray(contact.tags) && contact.tags.includes(CALLING_LIST_TAG);
}

export function isOnTextingList(contact: Pick<Contact, 'tags'>): boolean {
  return Array.isArray(contact.tags) && contact.tags.includes(TEXTING_LIST_TAG);
}

export function getContactCategory(contact: Pick<Contact, 'tags'>): string {
  const found = (contact.tags || []).find((t) => t.startsWith(CATEGORY_TAG_PREFIX));
  return found ? found.slice(CATEGORY_TAG_PREFIX.length) : '';
}

export const LEAD_MARK_PREFIX = 'mark:';

export interface TradeLeadMarkOption {
  id: string;
  label: string;
  sector: 'Core' | 'Roofing' | 'Construction' | 'Real Estate';
  tone: 'emerald' | 'amber' | 'red' | 'sky' | 'purple';
}

export const TRADE_LEAD_MARKS: TradeLeadMarkOption[] = [
  { id: 'for_sale', label: 'For Sale', sector: 'Real Estate', tone: 'purple' },
  { id: 'follow_up', label: 'Follow-Up', sector: 'Core', tone: 'amber' },
  { id: 'pending', label: 'Pending', sector: 'Real Estate', tone: 'sky' },
  { id: 'important', label: 'Important', sector: 'Core', tone: 'red' },
  { id: 'storm_damage', label: 'Storm Damage', sector: 'Roofing', tone: 'red' },
  { id: 'roof_replacement', label: 'Roof Replacement', sector: 'Roofing', tone: 'emerald' },
  { id: 'insurance_claim', label: 'Insurance Claim', sector: 'Roofing', tone: 'amber' },
  { id: 'inspection_booked', label: 'Inspection Booked', sector: 'Construction', tone: 'emerald' },
  { id: 'permit_open', label: 'Permit Needed', sector: 'Construction', tone: 'sky' },
  { id: 'under_contract', label: 'Under Contract', sector: 'Real Estate', tone: 'purple' },
  { id: 'pre_listing', label: 'Pre-Listing', sector: 'Real Estate', tone: 'sky' },
  { id: 'remodel_bid', label: 'Remodel Bid', sector: 'Construction', tone: 'amber' },
];

export function getContactMarks(contact: Pick<Contact, 'tags'>): string[] {
  return (contact.tags || [])
    .filter((t) => t.startsWith(LEAD_MARK_PREFIX))
    .map((t) => t.slice(LEAD_MARK_PREFIX.length));
}

export function hasContactMark(contact: Pick<Contact, 'tags'>, markLabel: string): boolean {
  return getContactMarks(contact).includes(markLabel);
}

