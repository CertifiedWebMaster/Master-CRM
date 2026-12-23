import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { INDUSTRY_PRESETS } from './presets';
import {
  checkDeterministicComplianceKeyword,
  createIdempotencyEventId,
  formatDisplayPhone,
  normalizePhone,
  phoneKeyFromNormalized,
} from './telecom';
import type {
  Appointment,
  CallDisposition,
  CommunicationChannel,
  Contact,
  IndustryType,
  TaskItem,
  Tenant,
  TenantMember,
  UserProfile,
} from '../types/crm';

export async function ensureUserAndWorkspace(params: {
  uid: string;
  displayName: string;
  email: string;
  photoUrl: string;
}): Promise<{ profile: UserProfile; tenant: Tenant; member: TenantMember }> {
  const userPath = `users/${params.uid}`;
  try {
    const userSnap = await getDoc(doc(db, 'users', params.uid));
    if (userSnap.exists()) {
      const profile = userSnap.data() as UserProfile;
      const tenantSnap = await getDoc(doc(db, 'tenants', profile.activeTenantId));
      const memberSnap = await getDoc(doc(db, 'tenants', profile.activeTenantId, 'members', params.uid));
      if (tenantSnap.exists() && memberSnap.exists()) {
        return {
          profile,
          tenant: { id: tenantSnap.id, ...(tenantSnap.data() as Omit<Tenant, 'id'>) },
          member: memberSnap.data() as TenantMember,
        };
      }
    }

    // First-time user onboarding: atomically create profile, isolated tenant, owner member & starter phone number
    const tenantId = `tn_${params.uid.slice(0, 12)}_${Date.now().toString(36)}`;
    const now = serverTimestamp();
    const companyName = params.email.includes('floridaroof')
      ? 'Florida Roof Consultants'
      : `${params.displayName.split(' ')[0] || 'Apex'} Sales Workspace`;

    const profileData = {
      uid: params.uid,
      displayName: (params.displayName || 'Workspace Owner').slice(0, 120),
      email: params.email.slice(0, 200),
      photoUrl: (params.photoUrl || '').slice(0, 500),
      activeTenantId: tenantId,
      createdAt: now,
      updatedAt: now,
    };

    const tenantData = {
      name: companyName.slice(0, 120),
      industry: 'Roofing & Solar' as IndustryType,
      timezone: 'America/New_York',
      ownerUid: params.uid,
      plan: 'Professional' as const,
      status: 'active' as const,
      primaryColor: '#00e887',
      sendingHoursStart: '08:00',
      sendingHoursEnd: '20:00',
      rateLimitPerMinute: 60,
      smsUsageCount: 0,
      callMinutesCount: 0,
      aiActionsCount: 0,
      demoSeeded: false,
      createdAt: now,
      updatedAt: now,
    };

    const memberData = {
      uid: params.uid,
      displayName: (params.displayName || 'Workspace Owner').slice(0, 120),
      role: 'owner' as const,
      teamName: 'Executive Sales',
      availability: 'available' as const,
      title: 'Company Owner',
      createdAt: now,
      updatedAt: now,
    };

    const phoneData = {
      displayNumber: '(813) 555-0190',
      normalizedNumber: '+18135550190',
      label: 'Primary Local Line (Tampa Bay)',
      provider: 'Simulator' as const,
      smsRegistered: true,
      voiceEnabled: true,
      createdAt: now,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'tenants', tenantId), tenantData);
    batch.set(doc(db, 'tenants', tenantId, 'members', params.uid), memberData);
    batch.set(doc(db, 'tenants', tenantId, 'phoneNumbers', 'num_primary_01'), phoneData);
    batch.set(doc(db, 'users', params.uid), profileData);
    batch.set(doc(db, 'tenants', tenantId, 'auditLogs', createIdempotencyEventId('log', `init_${tenantId}`)), {
      action: 'workspace.created',
      details: `Created isolated workspace "${companyName}" (${tenantData.industry}).`,
      actorUid: params.uid,
      actorName: profileData.displayName,
      createdAt: now,
    });

    await batch.commit();

    return {
      profile: profileData,
      tenant: { id: tenantId, ...tenantData },
      member: memberData,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function recordUnifiedCommunicationEvent(params: {
  tenantId: string;
  contact: Pick<Contact, 'id' | 'fullName' | 'normalizedPhone' | 'assignedUid' | 'assignedName' | 'leadStatus'>;
  channel: CommunicationChannel;
  direction: 'inbound' | 'outbound' | 'internal';
  body: string;
  actorUid: string;
  actorName: string;
  eventId?: string;
  durationSec?: number;
  disposition?: string;
  classification?: string;
  mediaUrl?: string;
  transcript?: string;
  incrementUnread?: boolean;
  incrementSms?: boolean;
  incrementCallMinutes?: number;
}): Promise<{ eventId: string; duplicateSkipped: boolean; optOutTriggered: boolean }> {
  const eventId = params.eventId || createIdempotencyEventId(params.channel);
  const convId = `conv_${params.contact.id}`;
  const eventRef = doc(db, 'tenants', params.tenantId, 'conversations', convId, 'timeline', eventId);
  const path = `tenants/${params.tenantId}/conversations/${convId}/timeline/${eventId}`;

  try {
    // Idempotency guard: never create duplicate timeline records when retried
    const existingSnap = await getDoc(eventRef);
    if (existingSnap.exists()) {
      return { eventId, duplicateSkipped: true, optOutTriggered: false };
    }

    const now = serverTimestamp();
    const bodyTrimmed = params.body.trim().slice(0, 4000);
    const control =
      params.direction === 'inbound' && (params.channel === 'sms' || params.channel === 'mms')
        ? checkDeterministicComplianceKeyword(bodyTrimmed)
        : { isOptOut: false, isHelp: false, keyword: null };

    const batch = writeBatch(db);
    const timelinePayload: Record<string, unknown> = {
      eventId,
      channel: params.channel,
      direction: params.direction,
      body: bodyTrimmed,
      actorUid: params.actorUid,
      actorName: params.actorName.slice(0, 120),
      createdAt: now,
    };
    if (typeof params.durationSec === 'number') timelinePayload.durationSec = params.durationSec;
    if (params.disposition) timelinePayload.disposition = params.disposition.slice(0, 60);
    if (control.isOptOut) {
      timelinePayload.classification = 'Stop/opt-out';
    } else if (params.classification) {
      timelinePayload.classification = params.classification.slice(0, 80);
    }
    if (params.mediaUrl) timelinePayload.mediaUrl = params.mediaUrl.slice(0, 500);
    if (params.transcript) timelinePayload.transcript = params.transcript.slice(0, 6000);

    batch.set(eventRef, timelinePayload);

    const convRef = doc(db, 'tenants', params.tenantId, 'conversations', convId);
    const convSnap = await getDoc(convRef);
    const preview = bodyTrimmed.slice(0, 480);

    if (convSnap.exists()) {
      const convUpdate: Record<string, unknown> = {
        lastMessage: preview,
        lastChannel: params.channel === 'system' ? 'ai' : params.channel,
        lastDirection: params.direction,
        lastEventId: eventId,
        updatedAt: now,
      };
      if (params.incrementUnread) {
        convUpdate.unreadCount = increment(1);
      }
      if (control.isOptOut) {
        convUpdate.leadStatus = 'Opted out';
      }
      batch.update(convRef, convUpdate);
    } else {
      batch.set(convRef, {
        contactId: params.contact.id,
        contactName: params.contact.fullName.slice(0, 120),
        normalizedPhone: normalizePhone(params.contact.normalizedPhone),
        lastMessage: preview,
        lastChannel: params.channel === 'system' ? 'ai' : params.channel,
        lastDirection: params.direction,
        assignedUid: params.contact.assignedUid || params.actorUid,
        assignedName: params.contact.assignedName || params.actorName,
        leadStatus: control.isOptOut ? 'Opted out' : params.contact.leadStatus || 'New lead',
        unreadCount: params.incrementUnread ? 1 : 0,
        lastEventId: eventId,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Deterministic STOP/opt-out suppression across ALL campaigns & dialer queues
    if (control.isOptOut) {
      const normPhone = normalizePhone(params.contact.normalizedPhone);
      const supKey = phoneKeyFromNormalized(normPhone);
      batch.set(doc(db, 'tenants', params.tenantId, 'suppression', supKey), {
        normalizedPhone: normPhone,
        channel: 'all',
        reason: `Customer texted "${control.keyword}"`,
        source: 'Inbound SMS deterministic gate',
        createdByUid: params.actorUid,
        createdAt: now,
      });
      batch.update(doc(db, 'tenants', params.tenantId, 'contacts', params.contact.id), {
        suppressed: true,
        smsConsent: false,
        suppressionReason: `Opted out via keyword ${control.keyword}`,
        leadStatus: 'Opted out',
        updatedAt: now,
      });
      batch.set(doc(db, 'tenants', params.tenantId, 'auditLogs', createIdempotencyEventId('optout', eventId)), {
        action: 'compliance.opt_out',
        details: `Auto-suppressed ${params.contact.fullName} (${normPhone}) after "${control.keyword}".`,
        actorUid: params.actorUid,
        actorName: 'OmniReach Compliance Gate',
        createdAt: now,
      });
    }

    const tenantUpdate: Record<string, unknown> = { updatedAt: now };
    let updateTenant = false;
    if (params.incrementSms) {
      tenantUpdate.smsUsageCount = increment(1);
      updateTenant = true;
    }
    if (params.incrementCallMinutes && params.incrementCallMinutes > 0) {
      tenantUpdate.callMinutesCount = increment(params.incrementCallMinutes);
      updateTenant = true;
    }
    if (updateTenant) {
      batch.update(doc(db, 'tenants', params.tenantId), tenantUpdate);
    }

    await batch.commit();
    return { eventId, duplicateSkipped: false, optOutTriggered: control.isOptOut };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createContactAndConversation(params: {
  tenantId: string;
  actorUid: string;
  actorName: string;
  fullName: string;
  phone: string;
  email?: string;
  companyOrProperty?: string;
  location?: string;
  leadSource?: string;
  pipelineStage?: string;
  leadStatus?: string;
  dealValue?: number;
  tags?: string[];
  smsConsent?: boolean;
  voiceConsent?: boolean;
}): Promise<{ contactId: string; deduplicated: boolean }> {
  const norm = normalizePhone(params.phone);
  if (!norm || norm.length < 10) {
    throw new Error('Please enter a valid 10-digit or E.164 phone number.');
  }
  const contactsPath = `tenants/${params.tenantId}/contacts`;

  try {
    // Explicit duplicate resolution using normalized E.164 phone per tenant
    const dupQuery = query(
      collection(db, 'tenants', params.tenantId, 'contacts'),
      where('normalizedPhone', '==', norm),
      limit(1),
    );
    const dupSnap = await getDocs(dupQuery);
    if (!dupSnap.empty) {
      return { contactId: dupSnap.docs[0].id, deduplicated: true };
    }

    const contactId = `ct_${phoneKeyFromNormalized(norm)}_${Date.now().toString(36).slice(-4)}`;
    const convId = `conv_${contactId}`;
    const now = serverTimestamp();

    const batch = writeBatch(db);
    batch.set(doc(db, 'tenants', params.tenantId, 'contacts', contactId), {
      fullName: params.fullName.trim().slice(0, 120),
      normalizedPhone: norm,
      displayPhone: formatDisplayPhone(norm),
      email: (params.email || '').trim().slice(0, 200),
      companyOrProperty: (params.companyOrProperty || '').trim().slice(0, 200),
      location: (params.location || 'Florida').trim().slice(0, 120),
      leadSource: (params.leadSource || 'Website Form').slice(0, 80),
      pipelineStage: (params.pipelineStage || 'New Lead').slice(0, 80),
      leadStatus: (params.leadStatus || 'New lead').slice(0, 60),
      assignedUid: params.actorUid,
      assignedName: params.actorName.slice(0, 120),
      smsConsent: params.smsConsent !== false,
      voiceConsent: params.voiceConsent !== false,
      suppressed: false,
      suppressionReason: '',
      leadScore: 55,
      leadTier: 'Warm',
      aiSummary: '',
      followUpDate: '',
      dealValue: typeof params.dealValue === 'number' ? params.dealValue : 12000,
      tags: (params.tags || []).slice(0, 10),
      createdByUid: params.actorUid,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'tenants', params.tenantId, 'conversations', convId), {
      contactId,
      contactName: params.fullName.trim().slice(0, 120),
      normalizedPhone: norm,
      lastMessage: 'Customer record created — ready for outreach.',
      lastChannel: 'note',
      lastDirection: 'internal',
      assignedUid: params.actorUid,
      assignedName: params.actorName.slice(0, 120),
      leadStatus: (params.leadStatus || 'New lead').slice(0, 60),
      unreadCount: 0,
      lastEventId: `init_${contactId}`,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'tenants', params.tenantId, 'conversations', convId, 'timeline', `init_${contactId}`), {
      eventId: `init_${contactId}`,
      channel: 'system',
      direction: 'internal',
      body: `Unified contact identity initialized (${formatDisplayPhone(norm)} · Source: ${params.leadSource || 'Manual entry'}).`,
      actorUid: params.actorUid,
      actorName: params.actorName.slice(0, 120),
      createdAt: now,
    });

    await batch.commit();
    return { contactId, deduplicated: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, contactsPath);
  }
}

export async function applyCallDisposition(params: {
  tenantId: string;
  contact: Contact;
  disposition: CallDisposition;
  durationSec: number;
  transcript: string;
  actorUid: string;
  actorName: string;
  notes?: string;
}): Promise<string> {
  const now = serverTimestamp();
  const batch = writeBatch(db);
  const path = `tenants/${params.tenantId}/contacts/${params.contact.id}`;
  let actionSummary = '';

  try {
    const contactUpdate: Record<string, unknown> = { updatedAt: now };

    if (params.disposition === 'Do not call') {
      const supKey = phoneKeyFromNormalized(params.contact.normalizedPhone);
      contactUpdate.suppressed = true;
      contactUpdate.voiceConsent = false;
      contactUpdate.smsConsent = false;
      contactUpdate.suppressionReason = 'Marked Do Not Call during dialer disposition';
      contactUpdate.leadStatus = 'Opted out';
      batch.set(doc(db, 'tenants', params.tenantId, 'suppression', supKey), {
        normalizedPhone: params.contact.normalizedPhone,
        channel: 'all',
        reason: 'Agent disposition: Do not call',
        source: 'Power Dialer',
        createdByUid: params.actorUid,
        createdAt: now,
      });
      actionSummary = 'Added to global DNC suppression registry.';
    } else if (params.disposition === 'Interested') {
      contactUpdate.leadStatus = 'Interested';
      contactUpdate.pipelineStage = 'Contacted';
      contactUpdate.leadScore = Math.min(100, Math.max(params.contact.leadScore, 82));
      contactUpdate.leadTier = 'Hot';
      actionSummary = 'Elevated lead priority to Hot.';
    } else if (params.disposition === 'Appointment scheduled') {
      contactUpdate.leadStatus = 'Inspection booked';
      contactUpdate.pipelineStage = 'Inspection Pending';
      contactUpdate.leadScore = 95;
      contactUpdate.leadTier = 'Hot';
      const apptId = `appt_${Date.now().toString(36)}`;
      const tomorrow = new Date(Date.now() + 86400000);
      tomorrow.setHours(10, 0, 0, 0);
      batch.set(doc(db, 'tenants', params.tenantId, 'appointments', apptId), {
        contactId: params.contact.id,
        contactName: params.contact.fullName,
        title: `Consultation — ${params.contact.fullName}`,
        scheduledAt: tomorrow.toISOString(),
        assignedUid: params.actorUid,
        assignedName: params.actorName,
        location: params.contact.companyOrProperty || params.contact.location,
        status: 'scheduled',
        notes: params.notes || 'Booked directly from OmniReach 3-line dialer.',
        createdAt: now,
        updatedAt: now,
      });
      actionSummary = 'Created consultation appointment on Calendar.';
    } else if (params.disposition === 'Callback requested' || params.disposition === 'Follow-up required') {
      contactUpdate.leadStatus = 'Follow-up';
      const taskId = `task_${Date.now().toString(36)}`;
      const due = new Date(Date.now() + 4 * 3600000).toISOString();
      contactUpdate.followUpDate = due;
      batch.set(doc(db, 'tenants', params.tenantId, 'tasks', taskId), {
        contactId: params.contact.id,
        contactName: params.contact.fullName,
        title: `${params.disposition}: Call ${params.contact.fullName}`,
        dueAt: due,
        priority: 'High',
        status: 'open',
        assignedUid: params.actorUid,
        source: `Disposition: ${params.disposition}`,
        createdAt: now,
        updatedAt: now,
      });
      actionSummary = 'Created high-priority callback task in follow-up queue.';
    } else if (params.disposition === 'Already purchased') {
      contactUpdate.pipelineStage = 'Closed Won';
      contactUpdate.leadStatus = 'Closed';
      actionSummary = 'Marked opportunity Closed Won.';
    } else if (params.disposition === 'Wrong number' || params.disposition === 'Not interested') {
      contactUpdate.leadStatus = params.disposition;
      actionSummary = `Updated lead status to ${params.disposition}.`;
    }

    batch.update(doc(db, 'tenants', params.tenantId, 'contacts', params.contact.id), contactUpdate);
    await batch.commit();

    await recordUnifiedCommunicationEvent({
      tenantId: params.tenantId,
      contact: params.contact,
      channel: 'voice_out',
      direction: 'outbound',
      body: `Outbound call (${params.durationSec}s) · Disposition: ${params.disposition}${params.notes ? ` — ${params.notes}` : ''}${actionSummary ? ` · ${actionSummary}` : ''}`,
      actorUid: params.actorUid,
      actorName: params.actorName,
      durationSec: params.durationSec,
      disposition: params.disposition,
      transcript: params.transcript,
      incrementCallMinutes: Math.max(1, Math.ceil(params.durationSec / 60)),
    });

    return actionSummary || `Logged disposition: ${params.disposition}.`;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function seedSampleWorkspaceData(tenant: Tenant, actorUid: string, actorName: string): Promise<void> {
  const path = `tenants/${tenant.id}`;
  if (tenant.demoSeeded) return;
  const preset = INDUSTRY_PRESETS[tenant.industry] || INDUSTRY_PRESETS['Roofing & Solar'];
  const now = serverTimestamp();

  const sampleLeads = [
    {
      id: 'ct_sample_01',
      fullName: 'James Wilson',
      phone: '+18135550141',
      email: 'james.wilson@example.com',
      property: '4821 Bayshore Blvd · 18-yr shingle roof',
      location: 'Tampa, FL',
      source: preset.leadSources[0] || 'Facebook',
      stage: preset.stages[2] || 'Inspection Pending',
      status: 'Interested',
      score: 91,
      tier: 'Hot' as const,
      dealValue: 18500,
      tags: ['Interested', 'Hurricane Prep'],
      lastMsg: 'Yes, my roof is about 18 years old. Can we inspect before hurricane season?',
    },
    {
      id: 'ct_sample_02',
      fullName: 'Maria Thompson',
      phone: '+17275550164',
      email: 'maria.t@example.com',
      property: '1209 Gulf View Dr · Tile roof repair',
      location: 'Clearwater, FL',
      source: preset.leadSources[1] || 'Google LSA',
      stage: preset.stages[1] || 'Contacted',
      status: 'Follow-up',
      score: 76,
      tier: 'Warm' as const,
      dealValue: 12400,
      tags: ['Callback', 'Referral'],
      lastMsg: 'Please call me back after 2 PM today with inspection availability.',
    },
    {
      id: 'ct_sample_03',
      fullName: 'Robert Davis',
      phone: '+14075550188',
      email: 'r.davis@example.com',
      property: '774 Oak Ridge Ln · Full replacement',
      location: 'Orlando, FL',
      source: preset.leadSources[2] || 'Storm Canvass',
      stage: preset.stages[0] || 'New Lead',
      status: 'New lead',
      score: 68,
      tier: 'Warm' as const,
      dealValue: 22000,
      tags: ['High Value'],
      lastMsg: 'Sent campaign intro SMS — awaiting response.',
    },
    {
      id: 'ct_sample_04',
      fullName: 'Elena Rodriguez',
      phone: '+13055550192',
      email: 'elena.r@example.com',
      property: '2150 Coral Way · Solar + Roof',
      location: 'Miami, FL',
      source: preset.leadSources[3] || 'Referral',
      stage: preset.stages[3] || 'Proposal Sent',
      status: 'Inspection booked',
      score: 94,
      tier: 'Hot' as const,
      dealValue: 34000,
      tags: ['Solar', 'Priority'],
      lastMsg: 'Proposal received! Reviewing battery storage options with my husband tonight.',
    },
    {
      id: 'ct_sample_05',
      fullName: 'Marcus Vance',
      phone: '+19045550133',
      email: 'm.vance@example.com',
      property: '88 Riverside Ave · Commercial flat roof',
      location: 'Jacksonville, FL',
      source: 'Website Form',
      stage: preset.stages[0] || 'New Lead',
      status: 'New lead',
      score: 62,
      tier: 'Nurture' as const,
      dealValue: 48000,
      tags: ['Commercial'],
      lastMsg: 'Submitted roof inspection request form.',
    },
    {
      id: 'ct_sample_06',
      fullName: 'Hannah Brooks',
      phone: '+19415550175',
      email: 'hannah.b@example.com',
      property: '309 Siesta Key Ct',
      location: 'Sarasota, FL',
      source: 'Facebook',
      stage: preset.stages[1] || 'Contacted',
      status: 'Opted out',
      score: 12,
      tier: 'Low' as const,
      dealValue: 0,
      tags: ['DNC'],
      lastMsg: 'STOP',
    },
  ];

  try {
    const batch = writeBatch(db);
    for (const item of sampleLeads) {
      const isSuppressed = item.status === 'Opted out';
      batch.set(doc(db, 'tenants', tenant.id, 'contacts', item.id), {
        fullName: item.fullName,
        normalizedPhone: item.phone,
        displayPhone: formatDisplayPhone(item.phone),
        email: item.email,
        companyOrProperty: item.property,
        location: item.location,
        leadSource: item.source,
        pipelineStage: item.stage,
        leadStatus: item.status,
        assignedUid: actorUid,
        assignedName: actorName,
        smsConsent: !isSuppressed,
        voiceConsent: !isSuppressed,
        suppressed: isSuppressed,
        suppressionReason: isSuppressed ? 'Opted out via SMS keyword STOP' : '',
        leadScore: item.score,
        leadTier: item.tier,
        aiSummary: item.id === 'ct_sample_01'
          ? 'Homeowner has an 18-year-old shingle roof and requested an inspection before hurricane season. High intent—recommended next step is booking a roof inspection.'
          : '',
        followUpDate: item.id === 'ct_sample_02' ? new Date(Date.now() + 7200000).toISOString() : '',
        dealValue: item.dealValue,
        tags: item.tags,
        createdByUid: actorUid,
        createdAt: now,
        updatedAt: now,
      });

      const convId = `conv_${item.id}`;
      batch.set(doc(db, 'tenants', tenant.id, 'conversations', convId), {
        contactId: item.id,
        contactName: item.fullName,
        normalizedPhone: item.phone,
        lastMessage: item.lastMsg,
        lastChannel: item.id === 'ct_sample_03' ? 'sms' : 'sms',
        lastDirection: item.id === 'ct_sample_03' ? 'outbound' : 'inbound',
        assignedUid: actorUid,
        assignedName: actorName,
        leadStatus: item.status,
        unreadCount: item.id === 'ct_sample_01' ? 2 : item.id === 'ct_sample_02' ? 1 : 0,
        lastEventId: `ev_${item.id}_02`,
        createdAt: now,
        updatedAt: now,
      });

      batch.set(doc(db, 'tenants', tenant.id, 'conversations', convId, 'timeline', `ev_${item.id}_01`), {
        eventId: `ev_${item.id}_01`,
        channel: 'sms',
        direction: 'outbound',
        body: `Hi ${item.fullName.split(' ')[0]}, this is ${actorName} with ${tenant.name}. We have complimentary inspections open in ${item.location} this week. Reply YES for times or STOP to opt out.`,
        actorUid,
        actorName,
        createdAt: now,
      });

      batch.set(doc(db, 'tenants', tenant.id, 'conversations', convId, 'timeline', `ev_${item.id}_02`), {
        eventId: `ev_${item.id}_02`,
        channel: 'sms',
        direction: item.id === 'ct_sample_03' ? 'internal' : 'inbound',
        body: item.lastMsg,
        actorUid: item.id === 'ct_sample_03' ? actorUid : 'customer',
        actorName: item.id === 'ct_sample_03' ? actorName : item.fullName,
        classification: isSuppressed ? 'Stop/opt-out' : item.id === 'ct_sample_01' ? 'Interested' : 'Requesting a callback',
        createdAt: now,
      });

      if (isSuppressed) {
        batch.set(doc(db, 'tenants', tenant.id, 'suppression', phoneKeyFromNormalized(item.phone)), {
          normalizedPhone: item.phone,
          channel: 'all',
          reason: 'Opted out via keyword STOP',
          source: 'Campaign Reply',
          createdByUid: actorUid,
          createdAt: now,
        });
      }
    }

    // Add 1 sample campaign, 1 appointment, 1 task, and 2 core automation rules
    batch.set(doc(db, 'tenants', tenant.id, 'campaigns', 'camp_sample_01'), {
      name: 'Florida Storm-Season Inspection Outreach',
      senderNumber: '(813) 555-0190',
      templateBody: preset.sampleSmsTemplates[0].body,
      status: 'completed',
      targetFilter: 'Location: Florida · Status: New lead',
      recipientCount: 48,
      sentCount: 46,
      deliveredCount: 45,
      replyCount: 14,
      optOutCount: 1,
      scheduledFor: new Date().toISOString(),
      createdByUid: actorUid,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'tenants', tenant.id, 'appointments', 'appt_sample_01'), {
      contactId: 'ct_sample_04',
      contactName: 'Elena Rodriguez',
      title: 'Solar & Roof Site Consultation',
      scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      assignedUid: actorUid,
      assignedName: actorName,
      location: '2150 Coral Way, Miami, FL',
      status: 'confirmed',
      notes: 'Bring battery storage comparison sheet.',
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'tenants', tenant.id, 'tasks', 'task_sample_01'), {
      contactId: 'ct_sample_02',
      contactName: 'Maria Thompson',
      title: 'Callback requested — Maria Thompson',
      dueAt: new Date(Date.now() + 3 * 3600000).toISOString(),
      priority: 'High',
      status: 'open',
      assignedUid: actorUid,
      source: 'Disposition: Callback requested',
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'tenants', tenant.id, 'automations', 'auto_sample_01'), {
      name: 'Callback Requested Queue',
      trigger: 'Call disposition = Callback requested',
      condition: 'Contact not suppressed',
      action: 'Create high-priority task + notify assigned rep',
      enabled: true,
      runCount: 19,
      createdByUid: actorUid,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'tenants', tenant.id, 'automations', 'auto_sample_02'), {
      name: 'Instant TCPA Opt-Out Gate',
      trigger: 'Inbound SMS contains STOP / UNSUBSCRIBE',
      condition: 'Always (deterministic)',
      action: 'Suppress phone globally across all campaigns & dialer',
      enabled: true,
      runCount: 4,
      createdByUid: actorUid,
      createdAt: now,
      updatedAt: now,
    });

    batch.update(doc(db, 'tenants', tenant.id), {
      demoSeeded: true,
      smsUsageCount: increment(46),
      callMinutesCount: increment(112),
      aiActionsCount: increment(8),
      updatedAt: now,
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addAppointmentWithSync(params: {
  tenantId: string;
  contact: Contact;
  title: string;
  scheduledAt: string;
  location: string;
  notes: string;
  actorUid: string;
  actorName: string;
}): Promise<Appointment> {
  const apptId = `appt_${Date.now().toString(36)}`;
  const now = serverTimestamp();
  const payload = {
    contactId: params.contact.id,
    contactName: params.contact.fullName,
    title: params.title.slice(0, 160),
    scheduledAt: params.scheduledAt,
    assignedUid: params.actorUid,
    assignedName: params.actorName,
    location: params.location.slice(0, 200),
    status: 'scheduled' as const,
    notes: params.notes.slice(0, 1000),
    createdAt: now,
    updatedAt: now,
  };
  await setDoc(doc(db, 'tenants', params.tenantId, 'appointments', apptId), payload);
  await recordUnifiedCommunicationEvent({
    tenantId: params.tenantId,
    contact: params.contact,
    channel: 'appointment',
    direction: 'internal',
    body: `Appointment scheduled: ${params.title} on ${new Date(params.scheduledAt).toLocaleString()}.`,
    actorUid: params.actorUid,
    actorName: params.actorName,
  });
  return { id: apptId, ...payload };
}

export async function addTaskQuick(params: {
  tenantId: string;
  contactId: string;
  contactName: string;
  title: string;
  priority: TaskItem['priority'];
  assignedUid: string;
  source: string;
}): Promise<void> {
  const taskId = `task_${Date.now().toString(36)}`;
  const now = serverTimestamp();
  await setDoc(doc(db, 'tenants', params.tenantId, 'tasks', taskId), {
    contactId: params.contactId,
    contactName: params.contactName.slice(0, 120),
    title: params.title.slice(0, 180),
    dueAt: new Date(Date.now() + 86400000).toISOString(),
    priority: params.priority,
    status: 'open',
    assignedUid: params.assignedUid,
    source: params.source.slice(0, 80),
    createdAt: now,
    updatedAt: now,
  });
}

export async function updateContactFields(
  tenantId: string,
  contactId: string,
  updates: Partial<Contact>,
): Promise<void> {
  const path = `tenants/${tenantId}/contacts/${contactId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'contacts', contactId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchAllTenantsForSuperAdmin(): Promise<Tenant[]> {
  try {
    const q = query(collection(db, 'tenants'), orderBy('updatedAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tenant, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tenants');
  }
}

export async function toggleContactListMembership(params: {
  tenantId: string;
  contact: Contact;
  tag: string;
  enabled: boolean;
}): Promise<void> {
  const current = Array.isArray(params.contact.tags) ? params.contact.tags : [];
  const next = params.enabled
    ? Array.from(new Set([...current, params.tag])).slice(0, 10)
    : current.filter((t) => t !== params.tag);
  await updateContactFields(params.tenantId, params.contact.id, { tags: next });
}

export async function setContactCategoryTag(params: {
  tenantId: string;
  contact: Contact;
  category: string;
  prefix: string;
}): Promise<void> {
  const current = Array.isArray(params.contact.tags) ? params.contact.tags : [];
  const stripped = current.filter((t) => !t.startsWith(params.prefix));
  const next = params.category.trim()
    ? [...stripped, `${params.prefix}${params.category.trim()}`].slice(0, 10)
    : stripped;
  await updateContactFields(params.tenantId, params.contact.id, { tags: next });
}

export async function bulkUpdateContactTags(params: {
  tenantId: string;
  contacts: Contact[];
  addTag?: string;
  removeTag?: string;
  setCategory?: { prefix: string; value: string };
}): Promise<number> {
  const batch = writeBatch(db);
  const now = serverTimestamp();
  let updated = 0;
  for (const c of params.contacts.slice(0, 400)) {
    let tags = Array.isArray(c.tags) ? [...c.tags] : [];
    if (params.addTag && !tags.includes(params.addTag)) {
      tags.push(params.addTag);
    }
    if (params.removeTag) {
      tags = tags.filter((t) => t !== params.removeTag);
    }
    if (params.setCategory) {
      tags = tags.filter((t) => !t.startsWith(params.setCategory!.prefix));
      if (params.setCategory.value.trim()) {
        tags.push(`${params.setCategory.prefix}${params.setCategory.value.trim()}`);
      }
    }
    batch.update(doc(db, 'tenants', params.tenantId, 'contacts', c.id), {
      tags: Array.from(new Set(tags)).slice(0, 10),
      updatedAt: now,
    });
    updated += 1;
  }
  await batch.commit();
  return updated;
}

export async function saveMessageTemplate(params: {
  tenantId: string;
  actorUid: string;
  id?: string;
  name: string;
  channel: 'sms' | 'call_script' | 'both';
  category: string;
  body: string;
}): Promise<string> {
  const id = params.id || `tpl_${Date.now().toString(36)}`;
  const path = `tenants/${params.tenantId}/templates/${id}`;
  const now = serverTimestamp();
  try {
    if (params.id) {
      await updateDoc(doc(db, 'tenants', params.tenantId, 'templates', id), {
        name: params.name.trim().slice(0, 120),
        channel: params.channel,
        category: params.category.trim().slice(0, 60),
        body: params.body.trim().slice(0, 2000),
        updatedAt: now,
      });
    } else {
      await setDoc(doc(db, 'tenants', params.tenantId, 'templates', id), {
        name: params.name.trim().slice(0, 120),
        channel: params.channel,
        category: params.category.trim().slice(0, 60),
        body: params.body.trim().slice(0, 2000),
        createdByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, params.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteMessageTemplate(tenantId: string, templateId: string): Promise<void> {
  const path = `tenants/${tenantId}/templates/${templateId}`;
  const { deleteDoc } = await import('firebase/firestore');
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'templates', templateId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

