import type { Contact, SuppressionRecord } from '../types/crm';

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return `+${digits}`;
}

export function formatDisplayPhone(raw: string): string {
  const norm = normalizePhone(raw);
  const digits = norm.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return raw;
}

export function phoneKeyFromNormalized(phone: string): string {
  const digits = normalizePhone(phone).replace(/\D/g, '');
  return digits ? `p_${digits}` : 'p_unknown';
}

export function checkDeterministicComplianceKeyword(text: string): {
  isOptOut: boolean;
  isHelp: boolean;
  keyword: string | null;
} {
  const cleaned = text.trim().toLowerCase().replace(/[^a-z0-9\s]/g, '');
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const optOut = ['stop', 'unsubscribe', 'cancel', 'end', 'quit', 'stopall', 'optout'];
  const help = ['help', 'info', 'support'];
  if (tokens.length > 0 && tokens.length <= 3) {
    for (const kw of optOut) {
      if (tokens.includes(kw)) return { isOptOut: true, isHelp: false, keyword: kw.toUpperCase() };
    }
    for (const kw of help) {
      if (tokens.includes(kw)) return { isOptOut: false, isHelp: true, keyword: kw.toUpperCase() };
    }
  }
  if (cleaned.includes('do not call') || cleaned.includes('do not text') || cleaned.includes('take me off your list')) {
    return { isOptOut: true, isHelp: false, keyword: 'DO NOT CONTACT' };
  }
  return { isOptOut: false, isHelp: false, keyword: null };
}

export function interpolateTemplate(
  template: string,
  contact: Pick<Contact, 'fullName' | 'location' | 'companyOrProperty'>,
  companyName: string,
  repName: string,
): string {
  const firstName = contact.fullName.split(' ')[0] || 'there';
  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, firstName)
    .replace(/\{\{\s*fullName\s*\}\}/gi, contact.fullName)
    .replace(/\{\{\s*location\s*\}\}/gi, contact.location || 'your area')
    .replace(/\{\{\s*companyOrProperty\s*\}\}/gi, contact.companyOrProperty || 'your property')
    .replace(/\{\{\s*company\s*\}\}/gi, companyName)
    .replace(/\{\{\s*repName\s*\}\}/gi, repName);
}

export function isWithinSendingHours(startHHMM: string, endHHMM: string): boolean {
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(eh)) return true;
  const start = sh * 60 + (sm || 0);
  const end = eh * 60 + (em || 0);
  return current >= start && current <= end;
}

export function evaluateContactEligibility(
  contact: Contact,
  channel: 'sms' | 'voice',
  suppressionSet: Set<string>,
): { eligible: boolean; reason: string } {
  const norm = normalizePhone(contact.normalizedPhone || contact.displayPhone);
  if (!norm || norm.length < 10) {
    return { eligible: false, reason: 'Invalid phone number format' };
  }
  if (contact.suppressed || suppressionSet.has(norm)) {
    return { eligible: false, reason: contact.suppressionReason || 'On Do Not Call / opt-out suppression list' };
  }
  if (channel === 'sms' && !contact.smsConsent) {
    return { eligible: false, reason: 'Missing SMS channel consent' };
  }
  if (channel === 'voice' && !contact.voiceConsent) {
    return { eligible: false, reason: 'Missing voice calling consent' };
  }
  return { eligible: true, reason: 'Compliant and eligible' };
}

export function buildSuppressionSet(records: SuppressionRecord[]): Set<string> {
  return new Set(records.map((r) => normalizePhone(r.normalizedPhone)));
}

/**
 * Provider-agnostic telecom adapter interface.
 * Swap SimulatedTelecomAdapter for TelnyxAdapter or TwilioAdapter without changing CRM logic.
 */
export interface TelecomCallResult {
  providerCallId: string;
  outcome: 'answered' | 'voicemail' | 'no_answer';
  answerDelayMs: number;
  simulatedTranscript: string;
}

export interface TelecomSmsResult {
  providerMessageId: string;
  status: 'delivered' | 'queued';
  timestamp: string;
}

export interface TelecomAdapter {
  readonly providerName: 'Simulator' | 'Telnyx' | 'Twilio';
  sendSms(params: { from: string; to: string; body: string; mediaUrl?: string }): Promise<TelecomSmsResult>;
  planOutboundAttempt(params: { contact: Contact; callerId: string; slot: number }): TelecomCallResult;
  cancelOutboundAttempt(providerCallId: string): Promise<void>;
}

const SAMPLE_TRANSCRIPTS: Record<string, string[]> = {
  'Roofing & Solar': [
    'Rep: Hi, calling from Florida Roof Consultants regarding your inquiry about a roof inspection. Homeowner: Yes! My roof is about 18 years old, and I want to get it inspected before hurricane season. Rep: Happy to help—would Thursday morning at 10 AM work? Homeowner: Thursday at 10 AM sounds great.',
    'Rep: Hello, checking in about the storm-season inspection offer we texted earlier. Homeowner: Oh thanks, we noticed two lifted shingles near the ridge after last week’s rain. Can someone quote repair versus replacement? Rep: Definitely, I can schedule our inspector tomorrow afternoon.',
    'Rep: Hi there, following up on your solar backup inquiry. Homeowner: Still interested, just comparing quotes with my spouse this weekend. Call me back Monday around 2 PM please.',
  ],
  default: [
    'Rep: Hi, calling to follow up on your recent inquiry. Customer: Thanks for calling! We are actively looking to move forward this quarter and would like to schedule a walkthrough. Rep: Perfect, I will put that on the calendar and text you a confirmation.',
    'Rep: Hello, following up on our text message earlier today. Customer: I have a few quick questions about timeline and pricing. Could you send over a summary and call back Friday morning?',
  ],
};

export class SimulatedTelecomAdapter implements TelecomAdapter {
  readonly providerName = 'Simulator' as const;

  async sendSms(_params: { from: string; to: string; body: string; mediaUrl?: string }): Promise<TelecomSmsResult> {
    await new Promise((r) => setTimeout(r, 120));
    const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return {
      providerMessageId: `sim_msg_${unique}`,
      status: 'delivered',
      timestamp: new Date().toISOString(),
    };
  }

  planOutboundAttempt(params: { contact: Contact; callerId: string; slot: number }): TelecomCallResult {
    const id = `sim_call_${Date.now()}_${params.slot}_${Math.random().toString(36).slice(2, 6)}`;
    // Ensure realistic answer supervision outcomes across 3-line attempts
    const roll = Math.random();
    const outcome: 'answered' | 'voicemail' | 'no_answer' =
      roll < 0.58 ? 'answered' : roll < 0.82 ? 'voicemail' : 'no_answer';
    const answerDelayMs = outcome === 'answered' ? 1600 + params.slot * 550 + Math.floor(Math.random() * 1100) : 4200;
    const pool = SAMPLE_TRANSCRIPTS['Roofing & Solar'];
    const transcript =
      outcome === 'answered'
        ? pool[Math.floor(Math.random() * pool.length)]
        : outcome === 'voicemail'
          ? `Reached voicemail greeting for ${params.contact.fullName}. Left compliant callback message from ${params.callerId}.`
          : `No answer after 5 rings on ${params.contact.displayPhone}.`;
    return {
      providerCallId: id,
      outcome,
      answerDelayMs,
      simulatedTranscript: transcript,
    };
  }

  async cancelOutboundAttempt(_providerCallId: string): Promise<void> {
    // Immediate cancellation signal sent to unanswered carrier leg
    return Promise.resolve();
  }
}

export const activeTelecomAdapter: TelecomAdapter = new SimulatedTelecomAdapter();

export function createIdempotencyEventId(prefix: string, seed?: string): string {
  const clean = (seed || `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
  return `${prefix}_${clean}`.slice(0, 120);
}
