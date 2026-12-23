import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const OPT_OUT_KEYWORDS = ['stop', 'unsubscribe', 'cancel', 'end', 'quit', 'stopall', 'revoke', 'optout'];
const HELP_KEYWORDS = ['help', 'info', 'support'];

function detectDeterministicSmsControl(text: string): { isOptOut: boolean; isHelp: boolean; matchedKeyword: string | null } {
  const cleaned = text.trim().toLowerCase().replace(/[^a-z0-9\s]/g, '');
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { isOptOut: false, isHelp: false, matchedKeyword: null };
  if (tokens.length <= 3) {
    for (const kw of OPT_OUT_KEYWORDS) {
      if (tokens.includes(kw)) {
        return { isOptOut: true, isHelp: false, matchedKeyword: kw.toUpperCase() };
      }
    }
    for (const kw of HELP_KEYWORDS) {
      if (tokens.includes(kw)) {
        return { isOptOut: false, isHelp: true, matchedKeyword: kw.toUpperCase() };
      }
    }
  }
  if (cleaned === 'do not call' || cleaned === 'do not text' || cleaned.includes('take me off your list')) {
    return { isOptOut: true, isHelp: false, matchedKeyword: 'DO NOT CONTACT' };
  }
  return { isOptOut: false, isHelp: false, matchedKeyword: null };
}

function handleAiError(res: Response, err: unknown, context: string) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[AI ${context}]`, message);
  const status = message.includes('403') || message.includes('API_KEY')
    ? 403
    : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
      ? 429
      : message.includes('404')
        ? 404
        : 500;
  res.status(status).json({
    error: `AI ${context} failed: ${message}`,
  });
}

function ensureGeminiConfigured(res: Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'Gemini API key is not configured on the server. Check Settings > Secrets.',
    });
    return false;
  }
  return true;
}

function safeTrimText(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'omnireach-api',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  app.post('/api/ai/summarize', async (req: Request, res: Response) => {
    if (!ensureGeminiConfigured(res)) return;
    const contactName = safeTrimText(req.body?.contactName, 120) || 'Customer';
    const industry = safeTrimText(req.body?.industry, 80) || 'General Sales';
    const transcript = safeTrimText(req.body?.transcript, 12000);
    if (!transcript) {
      res.status(400).json({ error: 'Conversation transcript or timeline text is required.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are OmniReach communication intelligence. Analyze sales conversations concisely and suggest next actions only—never make autonomous insurance, financial, or regulated eligibility decisions. Output valid JSON matching the schema.',
        input: `Industry: ${industry}\nCustomer: ${contactName}\n\nConversation & Call History:\n${transcript}`,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: '2-3 sentence executive summary of the interaction.' },
              keyDetails: {
                type: 'array',
                items: { type: 'string' },
                description: '3 to 5 bullet facts extracted from the conversation (age, timing, need, objections).',
              },
              customerIntent: { type: 'string', description: 'Short phrase describing customer intent.' },
              sentiment: {
                type: 'string',
                enum: ['Positive', 'Neutral', 'Cautious', 'Negative'],
              },
              suggestedDisposition: {
                type: 'string',
                enum: [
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
                ],
              },
              suggestedNextStep: { type: 'string', description: 'Specific recommended action for the salesperson.' },
              followUpPriority: {
                type: 'string',
                enum: ['High', 'Medium', 'Low'],
              },
            },
            required: [
              'summary',
              'keyDetails',
              'customerIntent',
              'sentiment',
              'suggestedDisposition',
              'suggestedNextStep',
              'followUpPriority',
            ],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }
      res.json(JSON.parse(raw));
    } catch (err) {
      handleAiError(res, err, 'summarization');
    }
  });

  app.post('/api/ai/classify-sms', async (req: Request, res: Response) => {
    const message = safeTrimText(req.body?.message, 2000);
    if (!message) {
      res.status(400).json({ error: 'SMS message text is required.' });
      return;
    }

    // Deterministic opt-out / help compliance gate ALWAYS runs before AI.
    const control = detectDeterministicSmsControl(message);
    if (control.isOptOut) {
      res.json({
        category: 'Stop/opt-out',
        confidence: 1,
        deterministic: true,
        matchedKeyword: control.matchedKeyword,
        rationale: `Deterministic compliance match detected keyword "${control.matchedKeyword}". Immediate suppression required.`,
        recommendedAction: 'Suppress phone number across all campaigns and dialer queues immediately.',
      });
      return;
    }
    if (control.isHelp) {
      res.json({
        category: 'Requesting more information',
        confidence: 1,
        deterministic: true,
        matchedKeyword: control.matchedKeyword,
        rationale: `Deterministic HELP keyword "${control.matchedKeyword}" detected. Send automated compliance support details.`,
        recommendedAction: 'Reply with business support contact details and opt-out instructions.',
      });
      return;
    }

    if (!ensureGeminiConfigured(res)) return;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Classify an incoming customer SMS reply to an outbound sales campaign into exactly one category. Output valid JSON.',
        input: `Incoming SMS reply: "${message}"`,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: [
                  'Interested',
                  'Not interested',
                  'Requesting more information',
                  'Requesting a callback',
                  'Wrong person',
                  'Stop/opt-out',
                  'Unclear response',
                ],
              },
              confidence: { type: 'number' },
              rationale: { type: 'string' },
              recommendedAction: { type: 'string' },
            },
            required: ['category', 'confidence', 'rationale', 'recommendedAction'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini returned an empty classification.' });
        return;
      }
      res.json({ ...JSON.parse(raw), deterministic: false, matchedKeyword: null });
    } catch (err) {
      handleAiError(res, err, 'SMS classification');
    }
  });

  app.post('/api/ai/suggest-reply', async (req: Request, res: Response) => {
    if (!ensureGeminiConfigured(res)) return;
    const contactName = safeTrimText(req.body?.contactName, 120) || 'Customer';
    const industry = safeTrimText(req.body?.industry, 80) || 'General Sales';
    const recentMessages = safeTrimText(req.body?.recentMessages, 6000);
    if (!recentMessages) {
      res.status(400).json({ error: 'Recent messages are required.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Generate 3 concise, natural, TCPA-compliant SMS reply drafts for a salesperson. Each draft must be under 240 characters, helpful, never pushy, and free of placeholders.',
        input: `Industry: ${industry}\nCustomer: ${contactName}\n\nRecent conversation:\n${recentMessages}`,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              suggestions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    label: { type: 'string' },
                    text: { type: 'string' },
                  },
                  required: ['label', 'text'],
                },
              },
            },
            required: ['suggestions'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini returned empty reply suggestions.' });
        return;
      }
      res.json(JSON.parse(raw));
    } catch (err) {
      handleAiError(res, err, 'reply suggestion');
    }
  });

  app.post('/api/ai/score-lead', async (req: Request, res: Response) => {
    if (!ensureGeminiConfigured(res)) return;
    const leadContext = safeTrimText(req.body?.leadContext, 6000);
    if (!leadContext) {
      res.status(400).json({ error: 'Lead context is required.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Score sales lead readiness from 0 to 100 based on engagement, timing, channel consent, and stated intent. Do not make regulated financial or insurance eligibility determinations. Output valid JSON.',
        input: leadContext,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              score: { type: 'integer' },
              tier: { type: 'string', enum: ['Hot', 'Warm', 'Nurture', 'Low'] },
              reasons: { type: 'array', items: { type: 'string' } },
              recommendedAction: { type: 'string' },
            },
            required: ['score', 'tier', 'reasons', 'recommendedAction'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini returned an empty lead score.' });
        return;
      }
      res.json(JSON.parse(raw));
    } catch (err) {
      handleAiError(res, err, 'lead scoring');
    }
  });

  app.post('/api/ai/search', async (req: Request, res: Response) => {
    if (!ensureGeminiConfigured(res)) return;
    const queryText = safeTrimText(req.body?.query, 500);
    const context = safeTrimText(req.body?.context, 12000);
    if (!queryText || !context) {
      res.status(400).json({ error: 'Query and conversation context are required.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Answer the salesperson question strictly using the provided CRM conversation excerpts. Cite customer names when referencing details. If unknown, say it is not found in the provided records.',
        input: `Question: ${queryText}\n\nCRM Excerpts:\n${context}`,
        generation_config: { thinking_level: 'low' },
      });
      res.json({ answer: interaction.output_text?.trim() || 'No matching details found.' });
    } catch (err) {
      handleAiError(res, err, 'conversation search');
    }
  });

  // Mount Vite middleware in dev; serve built static files in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname);
    const staticDir = fs.existsSync(path.join(distDir, 'index.html'))
      ? distDir
      : path.resolve(__dirname, '..', 'dist');
    app.use(express.static(staticDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OmniReach server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start OmniReach server:', err);
  process.exit(1);
});
