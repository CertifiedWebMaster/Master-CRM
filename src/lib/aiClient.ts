import type { AiLeadScoreResult, AiSmsClassification, AiSummaryResult } from '../types/crm';

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function requestAiSummary(params: {
  contactName: string;
  industry: string;
  transcript: string;
}): Promise<AiSummaryResult> {
  return postJson<AiSummaryResult>('/api/ai/summarize', params);
}

export function requestAiSmsClassification(message: string): Promise<AiSmsClassification> {
  return postJson<AiSmsClassification>('/api/ai/classify-sms', { message });
}

export function requestAiReplySuggestions(params: {
  contactName: string;
  industry: string;
  recentMessages: string;
}): Promise<{ suggestions: { label: string; text: string }[] }> {
  return postJson<{ suggestions: { label: string; text: string }[] }>('/api/ai/suggest-reply', params);
}

export function requestAiLeadScore(leadContext: string): Promise<AiLeadScoreResult> {
  return postJson<AiLeadScoreResult>('/api/ai/score-lead', { leadContext });
}

export function requestAiConversationSearch(params: {
  query: string;
  context: string;
}): Promise<{ answer: string }> {
  return postJson<{ answer: string }>('/api/ai/search', params);
}
