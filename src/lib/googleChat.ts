import { FIREBASE_PROJECT_ID } from './firebase';

export const CHAT_CONSOLE_CONFIG_URL = `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${FIREBASE_PROJECT_ID}`;
const CHAT_API_BASE = 'https://chat.googleapis.com/v1';

export interface GoogleChatSpace {
  name: string;
  displayName?: string;
  type?: string;
  spaceType?: string;
  singleUserBotDm?: boolean;
  spaceHistoryState?: string;
  createTime?: string;
  spaceDetails?: {
    description?: string;
    guidelines?: string;
  };
}

export interface GoogleChatMessage {
  name: string;
  text?: string;
  formattedText?: string;
  createTime?: string;
  sender?: {
    name?: string;
    displayName?: string;
    type?: string;
    domainId?: string;
  };
  thread?: {
    name?: string;
  };
  emojiReactionSummaries?: {
    emoji?: { unicode?: string };
    reactionCount?: number;
  }[];
}

export interface GoogleChatMembership {
  name: string;
  role?: string;
  state?: string;
  member?: {
    name?: string;
    displayName?: string;
    type?: string;
  };
}

export class GoogleChatApiError extends Error {
  status: number;
  needsReauth: boolean;
  appNotConfigured: boolean;
  requiresWorkspace: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'GoogleChatApiError';
    this.status = status;
    const lower = message.toLowerCase();
    this.needsReauth = status === 401;
    this.appNotConfigured =
      status === 404 &&
      (lower.includes('chat app not found') ||
        lower.includes('configure the app') ||
        lower.includes('hangouts-chat'));
    this.requiresWorkspace =
      status === 403 &&
      (lower.includes('workspace') ||
        lower.includes('consumer') ||
        lower.includes('not eligible') ||
        lower.includes('access'));
  }
}

async function chatRequest<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${CHAT_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let msg = `Google Chat API error (${res.status})`;
    try {
      const payload = await res.json();
      if (payload?.error?.message) {
        msg = payload.error.message;
      }
    } catch {
      // Keep default status message
    }
    throw new GoogleChatApiError(msg, res.status);
  }

  if (res.status === 204) return {} as T;
  return (await res.json()) as T;
}

export async function listChatSpaces(token: string): Promise<GoogleChatSpace[]> {
  const data = await chatRequest<{ spaces?: GoogleChatSpace[] }>(token, '/spaces?pageSize=50');
  return data.spaces ?? [];
}

export async function createChatSpace(
  token: string,
  params: { displayName: string; description?: string },
): Promise<GoogleChatSpace> {
  return chatRequest<GoogleChatSpace>(token, '/spaces', {
    method: 'POST',
    body: JSON.stringify({
      spaceType: 'SPACE',
      displayName: params.displayName.trim(),
      spaceDetails: params.description?.trim()
        ? { description: params.description.trim() }
        : undefined,
    }),
  });
}

export async function listSpaceMessages(
  token: string,
  spaceName: string,
): Promise<GoogleChatMessage[]> {
  const data = await chatRequest<{ messages?: GoogleChatMessage[] }>(
    token,
    `/${spaceName}/messages?pageSize=50&orderBy=createTime%20asc`,
  );
  return data.messages ?? [];
}

export async function sendSpaceMessage(
  token: string,
  spaceName: string,
  text: string,
): Promise<GoogleChatMessage> {
  return chatRequest<GoogleChatMessage>(token, `/${spaceName}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text: text.trim() }),
  });
}

export async function deleteSpaceMessage(token: string, messageName: string): Promise<void> {
  await chatRequest<Record<string, never>>(token, `/${messageName}`, {
    method: 'DELETE',
  });
}

export async function listSpaceMembers(
  token: string,
  spaceName: string,
): Promise<GoogleChatMembership[]> {
  const data = await chatRequest<{ memberships?: GoogleChatMembership[] }>(
    token,
    `/${spaceName}/members?pageSize=50`,
  );
  return data.memberships ?? [];
}

export async function addMessageReaction(
  token: string,
  messageName: string,
  unicode: string,
): Promise<void> {
  await chatRequest(token, `/${messageName}/reactions`, {
    method: 'POST',
    body: JSON.stringify({ emoji: { unicode } }),
  });
}
