import type { IndustryType } from '../types/crm';

export interface IndustryPreset {
  industry: IndustryType;
  stages: string[];
  leadStatuses: string[];
  leadSources: string[];
  sampleSmsTemplates: { name: string; body: string }[];
  customFieldLabel: string;
  sampleDealUnit: number;
}

export const INDUSTRY_PRESETS: Record<IndustryType, IndustryPreset> = {
  'Roofing & Solar': {
    industry: 'Roofing & Solar',
    stages: ['New Lead', 'Contacted', 'Inspection Pending', 'Proposal Sent', 'Closed Won'],
    leadStatuses: ['New lead', 'Contacted', 'Interested', 'Inspection booked', 'Follow-up', 'Opted out'],
    leadSources: ['Facebook', 'Google LSA', 'Storm Canvass', 'Referral', 'Website Form'],
    sampleSmsTemplates: [
      {
        name: 'Pre-Season Roof Inspection',
        body: 'Hi {{firstName}}, this is {{repName}} with {{company}}. We are scheduling complimentary roof inspections in {{location}} before storm season. Reply YES for times or STOP to opt out.',
      },
      {
        name: 'Solar Savings Check',
        body: 'Hey {{firstName}}, homeowners near {{companyOrProperty}} are cutting summer utility bills with battery backup. Open to a 10-min estimate this week? Reply STOP to unsubscribe.',
      },
    ],
    customFieldLabel: 'Property / Roof Notes',
    sampleDealUnit: 14500,
  },
  Insurance: {
    industry: 'Insurance',
    stages: ['New Lead', 'Quote Requested', 'Review Call', 'Underwriting', 'Bound Policy'],
    leadStatuses: ['New lead', 'Contacted', 'Interested', 'Quote sent', 'Follow-up', 'Opted out'],
    leadSources: ['Web Quote', 'Facebook', 'Direct Mail', 'Partner Referral', 'Inbound Call'],
    sampleSmsTemplates: [
      {
        name: 'Policy Renewal Review',
        body: 'Hi {{firstName}}, {{repName}} from {{company}} checking in ahead of your renewal window. Want us to compare updated carrier rates? Reply YES or STOP to opt out.',
      },
    ],
    customFieldLabel: 'Policy Type / Renewal',
    sampleDealUnit: 2400,
  },
  'Real Estate & Mortgage': {
    industry: 'Real Estate & Mortgage',
    stages: ['New Inquiry', 'Pre-Qualified', 'Showing Booked', 'Offer Out', 'Under Contract'],
    leadStatuses: ['New lead', 'Contacted', 'Active buyer', 'Tour scheduled', 'Follow-up', 'Opted out'],
    leadSources: ['Zillow', 'Facebook', 'Open House', 'Referral', 'Google Ads'],
    sampleSmsTemplates: [
      {
        name: 'Listing Tour Follow-Up',
        body: 'Hi {{firstName}}, new homes matching your criteria just hit the market in {{location}}. Want me to send the private link? Reply STOP to opt out.',
      },
    ],
    customFieldLabel: 'Target Property / Budget',
    sampleDealUnit: 11200,
  },
  Automotive: {
    industry: 'Automotive',
    stages: ['Internet Lead', 'Contacted', 'VIP Appointment', 'Test Drive', 'Sold'],
    leadStatuses: ['New lead', 'Contacted', 'Interested', 'Appointment set', 'Follow-up', 'Opted out'],
    leadSources: ['AutoTrader', 'Dealer Site', 'Walk-In', 'Phone Up', 'Trade-In Tool'],
    sampleSmsTemplates: [
      {
        name: 'Inventory Arrival',
        body: 'Hi {{firstName}}, the trim you asked about just arrived on our lot. Want to hold a VIP test drive slot today? Reply STOP to unsubscribe.',
      },
    ],
    customFieldLabel: 'Vehicle / Trade-In',
    sampleDealUnit: 4200,
  },
  'Home Improvement': {
    industry: 'Home Improvement',
    stages: ['New Lead', 'Discovery Call', 'Site Measure', 'Estimate Sent', 'Scheduled'],
    leadStatuses: ['New lead', 'Contacted', 'Interested', 'Measure booked', 'Follow-up', 'Opted out'],
    leadSources: ['Angi', 'Google Ads', 'Home Show', 'Referral', 'Facebook'],
    sampleSmsTemplates: [
      {
        name: 'Remodel Estimate Slot',
        body: 'Hi {{firstName}}, we have two project estimate slots open in {{location}} this Thursday. Would morning or afternoon work better? Reply STOP to opt out.',
      },
    ],
    customFieldLabel: 'Project Scope',
    sampleDealUnit: 9800,
  },
  'Call Center': {
    industry: 'Call Center',
    stages: ['Queued', 'Reached', 'Qualified', 'Transferred', 'Closed'],
    leadStatuses: ['New lead', 'In queue', 'Callback', 'Qualified', 'Not interested', 'Opted out'],
    leadSources: ['Inbound DID', 'Outbound List', 'API Feed', 'Partner Campaign'],
    sampleSmsTemplates: [
      {
        name: 'Missed Call Follow-Up',
        body: 'Hi {{firstName}}, we just tried reaching you from {{company}}. Reply with a convenient time for a quick callback or STOP to opt out.',
      },
    ],
    customFieldLabel: 'Campaign List ID',
    sampleDealUnit: 1800,
  },
  'Appointment Setting': {
    industry: 'Appointment Setting',
    stages: ['Cold Lead', 'Engaged', 'Booked', 'Confirmed', 'Completed'],
    leadStatuses: ['New lead', 'Dialing', 'Interested', 'Booked', 'No show', 'Opted out'],
    leadSources: ['Outbound List', 'LinkedIn', 'Paid Social', 'Referral'],
    sampleSmsTemplates: [
      {
        name: 'Calendar Confirmation',
        body: 'Hi {{firstName}}, confirming your consultation with {{company}}. Reply 1 to confirm or 2 to reschedule. Reply STOP to opt out.',
      },
    ],
    customFieldLabel: 'Target Account Notes',
    sampleDealUnit: 3500,
  },
  'Medical & Professional': {
    industry: 'Medical & Professional',
    stages: ['Inquiry', 'Intake Sent', 'Consultation', 'Plan Active', 'Completed'],
    leadStatuses: ['New lead', 'Contacted', 'Scheduled', 'Follow-up', 'Opted out'],
    leadSources: ['Website', 'Google Maps', 'Referral', 'Inbound Phone'],
    sampleSmsTemplates: [
      {
        name: 'Appointment Reminder',
        body: 'Hello {{firstName}}, this is a scheduling reminder from {{company}}. Please reply YES to confirm or call our front desk to adjust. Reply STOP to opt out.',
      },
    ],
    customFieldLabel: 'Office / Visit Note',
    sampleDealUnit: 1200,
  },
  'General Sales': {
    industry: 'General Sales',
    stages: ['New Lead', 'Qualified', 'Demo / Meeting', 'Proposal', 'Closed Won'],
    leadStatuses: ['New lead', 'Contacted', 'Interested', 'Qualified', 'Follow-up', 'Opted out'],
    leadSources: ['Website', 'Outbound', 'Referral', 'Social Media', 'Event'],
    sampleSmsTemplates: [
      {
        name: 'Quick Intro',
        body: 'Hi {{firstName}}, {{repName}} from {{company}} here. Quick question—are you still exploring solutions for {{companyOrProperty}}? Reply STOP to opt out.',
      },
    ],
    customFieldLabel: 'Company / Account Note',
    sampleDealUnit: 6500,
  },
};

export const ALL_INDUSTRIES: IndustryType[] = Object.keys(INDUSTRY_PRESETS) as IndustryType[];

export const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  owner: 'Company Owner',
  admin: 'Company Admin',
  manager: 'Manager',
  salesperson: 'Salesperson',
  setter: 'Appointment Setter',
  read_only: 'Read Only',
};

export const SUPER_ADMIN_EMAIL = 'floridaroofconsultants@gmail.com';
