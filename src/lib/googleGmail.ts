export interface GmailProfile {
  emailAddress: string;
  messagesTotal?: number;
  threadsTotal?: number;
}

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailPart {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
}

export interface GmailMessageRaw {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    mimeType?: string;
    headers?: GmailHeader[];
    body?: { data?: string; size?: number };
    parts?: GmailPart[];
  };
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  bodyText: string;
  unread: boolean;
  starred: boolean;
  internalDateMs: number;
}

export class GmailApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GmailApiError';
    this.status = status;
  }
}

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

function decodeBase64Url(input: string): string {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function stripHtmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

function extractBodyText(payload?: GmailMessageRaw['payload']): string {
  if (!payload) return '';
  const findPart = (part: GmailPart | undefined, mime: string): string | null => {
    if (!part) return null;
    if (part.mimeType === mime && part.body?.data) {
      return decodeBase64Url(part.body.data);
    }
    if (part.parts) {
      for (const child of part.parts) {
        const res = findPart(child, mime);
        if (res) return res;
      }
    }
    return null;
  };

  if (payload.body?.data && payload.mimeType === 'text/plain') {
    return decodeBase64Url(payload.body.data);
  }
  const plain = findPart(payload, 'text/plain');
  if (plain) return plain;

  if (payload.body?.data && payload.mimeType === 'text/html') {
    return stripHtmlToPlainText(decodeBase64Url(payload.body.data));
  }
  const html = findPart(payload, 'text/html');
  if (html) return stripHtmlToPlainText(html);

  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  return '';
}

function headerValue(headers: GmailHeader[] | undefined, name: string): string {
  const found = (headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found?.value || '';
}

function parseMessage(raw: GmailMessageRaw): GmailMessageSummary {
  const headers = raw.payload?.headers;
  const labelIds = raw.labelIds || [];
  return {
    id: raw.id,
    threadId: raw.threadId,
    labelIds,
    from: headerValue(headers, 'From') || '(Unknown sender)',
    to: headerValue(headers, 'To'),
    subject: headerValue(headers, 'Subject') || '(No subject)',
    date: headerValue(headers, 'Date'),
    snippet: raw.snippet || '',
    bodyText: extractBodyText(raw.payload) || raw.snippet || '',
    unread: labelIds.includes('UNREAD'),
    starred: labelIds.includes('STARRED'),
    internalDateMs: Number(raw.internalDate || 0),
  };
}

async function gmailFetch<T>(accessToken: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let message = `Gmail API request failed (HTTP ${res.status}).`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // keep default
    }
    if (res.status === 401) {
      message = 'Your Gmail session expired. Click Sign in with Google to reconnect your inbox.';
    }
    throw new GmailApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function getGmailProfile(accessToken: string): Promise<GmailProfile> {
  return gmailFetch<GmailProfile>(accessToken, '/profile');
}

export async function listGmailMessages(
  accessToken: string,
  params: { labelId?: string; q?: string; maxResults?: number } = {},
): Promise<GmailMessageSummary[]> {
  const qs = new URLSearchParams();
  qs.set('maxResults', String(params.maxResults ?? 25));
  if (params.labelId && params.labelId !== 'ALL') {
    qs.append('labelIds', params.labelId);
  }
  if (params.q?.trim()) {
    qs.set('q', params.q.trim());
  }
  const list = await gmailFetch<{ messages?: { id: string; threadId: string }[] }>(
    accessToken,
    `/messages?${qs.toString()}`,
  );
  const ids = list.messages || [];
  if (ids.length === 0) return [];

  const details = await Promise.all(
    ids.map((m) =>
      gmailFetch<GmailMessageRaw>(
        accessToken,
        `/messages/${encodeURIComponent(m.id)}?format=full`,
      ),
    ),
  );
  return details.map(parseMessage);
}

export async function sendGmailMessage(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string; inReplyTo?: string },
): Promise<{ id: string; threadId: string }> {
  const safeTo = params.to.replace(/[\r\n]/g, '').trim();
  const safeSubject = params.subject.replace(/[\r\n]/g, '').trim();
  const headers = [
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    'Content-Type: text/plain; charset=utf-8',
    'MIME-Version: 1.0',
  ];
  if (params.inReplyTo) {
    headers.push(`In-Reply-To: ${params.inReplyTo}`);
  }
  const mime = `${headers.join('\r\n')}\r\n\r\n${params.body}`;
  const raw = encodeBase64Url(mime);
  const payload: Record<string, string> = { raw };
  if (params.threadId) payload.threadId = params.threadId;

  return gmailFetch<{ id: string; threadId: string }>(accessToken, '/messages/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function trashGmailMessage(accessToken: string, messageId: string): Promise<void> {
  await gmailFetch(accessToken, `/messages/${encodeURIComponent(messageId)}/trash`, {
    method: 'POST',
  });
}

export async function setGmailMessageReadState(
  accessToken: string,
  messageId: string,
  markAsRead: boolean,
): Promise<void> {
  await gmailFetch(accessToken, `/messages/${encodeURIComponent(messageId)}/modify`, {
    method: 'POST',
    body: JSON.stringify(
      markAsRead
        ? { removeLabelIds: ['UNREAD'] }
        : { addLabelIds: ['UNREAD'] },
    ),
  });
}
