export interface GoogleCalendarListItem {
  id: string;
  summary: string;
  primary?: boolean;
  backgroundColor?: string;
}

export interface GoogleCalendarEvent {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  attendees?: { email: string; displayName?: string; responseStatus?: string }[];
  status?: string;
}

export class GoogleCalendarApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GoogleCalendarApiError';
    this.status = status;
  }
}

const BASE = 'https://www.googleapis.com/calendar/v3';

async function gcalFetch<T>(accessToken: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let message = `Google Calendar request failed (HTTP ${res.status}).`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // keep default message
    }
    if (res.status === 401) {
      message = 'Google session expired. Click Sign in with Google to reconnect Calendar.';
    }
    throw new GoogleCalendarApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function listGoogleCalendars(accessToken: string): Promise<GoogleCalendarListItem[]> {
  const data = await gcalFetch<{ items?: GoogleCalendarListItem[] }>(
    accessToken,
    '/users/me/calendarList?maxResults=25',
  );
  return data.items || [];
}

export async function listGoogleCalendarEvents(
  accessToken: string,
  calendarId = 'primary',
): Promise<GoogleCalendarEvent[]> {
  const timeMin = new Date(Date.now() - 86400000 * 7).toISOString();
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin,
    maxResults: '40',
  });
  const data = await gcalFetch<{ items?: GoogleCalendarEvent[] }>(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
  );
  return data.items || [];
}

export async function createGoogleCalendarEvent(
  accessToken: string,
  params: {
    calendarId?: string;
    summary: string;
    description?: string;
    location?: string;
    startIso: string;
    endIso: string;
    attendeeEmail?: string;
  },
): Promise<GoogleCalendarEvent> {
  const calendarId = params.calendarId || 'primary';
  const payload: Record<string, unknown> = {
    summary: params.summary,
    description: params.description || '',
    location: params.location || '',
    start: { dateTime: params.startIso },
    end: { dateTime: params.endIso },
  };
  if (params.attendeeEmail && params.attendeeEmail.includes('@')) {
    payload.attendees = [{ email: params.attendeeEmail.trim() }];
  }
  return gcalFetch<GoogleCalendarEvent>(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  eventId: string,
  calendarId = 'primary',
): Promise<void> {
  await gcalFetch<void>(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: 'DELETE' },
  );
}
