import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import {
  assertPollinationsGuardrails,
  discoverPollinationsModels,
  editPollinationsImage,
  fetchPollinationsBalance,
  generatePollinationsImage,
  generatePollinationsSpeech,
  generatePollinationsText,
  generatePollinationsVideo,
  getPollinationsUserUsage,
  isPollinationsConfigured,
  PollinationsApiError,
  PollinationsChatMessage,
  recordPollinationsUserUsage,
} from '../services/pollinations';
import {
  listScopedAiGenerations,
  recordAiGeneration,
  saveOutputFileToDurableStorage,
  setActiveJobBuffer,
} from '../aiHistoryStore';
import { recordToolUsageEvent } from '../supabaseStore';

export interface PollinationsRouterDeps {
  requireUserOrAdminAuth: (req: Request, res: Response, next: NextFunction) => void;
  extractSession: (
    req: Request
  ) =>
    | { role: 'admin' | 'user'; sub: string }
    | null
    | Promise<{ role: 'admin' | 'user'; sub: string } | null>;
  rateLimiter: (req: Request, res: Response, next: NextFunction) => void;
  signOutputUrl?: (outputUrl: string | undefined, jobId: string, userId: string) => string | undefined;
}

const TEXT_TASK_SYSTEM_PROMPTS: Record<string, string> = {
  article:
    'You are an expert editorial writer. Write a clear, well-structured, engaging article with headings and concise paragraphs.',
  rewrite:
    'You are an expert copy editor. Rewrite the provided text so it is clearer, sharper, and more engaging while preserving its core meaning.',
  summarize:
    'You are a concise analyst. Summarize the provided text accurately into key takeaways and bullet points.',
  captions:
    'You are a social media strategist. Generate 5 engaging social media captions with natural hooks, light formatting, and relevant hashtags.',
  blog:
    'You are a senior blog writer. Write an SEO-friendly blog post with a compelling title, introduction, subheadings, actionable tips, and conclusion.',
  creative:
    'You are a creative writer. Craft vivid, imaginative prose matching the user prompt and tone.',
  prompt:
    'You are an AI prompt engineer. Improve and expand the user idea into a vivid, detailed prompt ready for image or video generation.',
  chat:
    'You are a helpful, accurate, and concise assistant inside the Vidoclip creative studio.',
};

function sendPollinationsError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof PollinationsApiError) {
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      retryAfterSec: err.retryAfterSec,
    });
    return;
  }
  const msg = err instanceof Error ? err.message : fallbackMessage;
  res.status(500).json({ error: msg, code: 'UPSTREAM_ERROR' });
}

async function getCallerIdentity(
  req: Request,
  deps: PollinationsRouterDeps
): Promise<{ userId: string; role: 'admin' | 'user' | 'guest' }> {
  const session = await deps.extractSession(req);
  if (session) return { userId: session.sub, role: session.role };
  return { userId: 'anonymous', role: 'guest' };
}

export function createPollinationsRouter(deps: PollinationsRouterDeps): Router {
  const router = Router();

  // Dynamic verified model discovery (public metadata only — NEVER exposes API key or balance)
  router.get('/models', async (req: Request, res: Response) => {
    try {
      const force = req.query.refresh === 'true';
      const catalog = await discoverPollinationsModels(force);
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

      if (category === 'text' || category === 'image' || category === 'imageEdit' || category === 'audio' || category === 'video') {
        res.json({
          configured: catalog.configured,
          source: catalog.source,
          fetchedAt: catalog.fetchedAt,
          category,
          models: catalog[category],
          notes: catalog.notes,
        });
        return;
      }

      res.json(catalog);
    } catch (err) {
      sendPollinationsError(res, err, 'Failed to load Pollinations model catalog.');
    }
  });

  // Safe configuration & usage status (admin callers also see live Pollen balance)
  router.get('/status', async (req: Request, res: Response) => {
    try {
      const caller = await getCallerIdentity(req, deps);
      const configured = isPollinationsConfigured();
      const usage = getPollinationsUserUsage(caller.userId);
      const payload: Record<string, unknown> = {
        configured,
        usage,
      };
      if (caller.role === 'admin' && configured) {
        const balanceInfo = await fetchPollinationsBalance();
        payload.balance = balanceInfo.ok ? balanceInfo.balance : null;
        payload.balanceStatus = balanceInfo.ok ? 'available' : balanceInfo.error;
      }
      res.json(payload);
    } catch (err) {
      sendPollinationsError(res, err, 'Failed to check Pollinations status.');
    }
  });

  // Scoped generation history (caller sees only their own records unless admin)
  router.get('/history', deps.requireUserOrAdminAuth, async (req: Request, res: Response) => {
    try {
      const caller = await getCallerIdentity(req, deps);
      const items =
        caller.role === 'admin'
          ? await listScopedAiGenerations(undefined, 60)
          : await listScopedAiGenerations(caller.userId, 40);
      const signed = items.map((g) => ({
        ...g,
        outputUrl: deps.signOutputUrl ? deps.signOutputUrl(g.outputUrl, g.id, g.userId) : g.outputUrl,
      }));
      res.json({ history: signed });
    } catch (err) {
      sendPollinationsError(res, err, 'Failed to load Pollinations generation history.');
    }
  });

  // AI Text Generation & Conversational Chatbot
  router.post('/text', deps.requireUserOrAdminAuth, deps.rateLimiter, async (req: Request, res: Response) => {
    const caller = await getCallerIdentity(req, deps);
    try {
      const {
        prompt,
        messages,
        task = 'chat',
        model,
        tone,
        temperature,
        maxTokens,
      } = req.body || {};

      const taskKey = typeof task === 'string' && TEXT_TASK_SYSTEM_PROMPTS[task] ? task : 'chat';
      const systemBase = TEXT_TASK_SYSTEM_PROMPTS[taskKey];
      const systemPrompt =
        typeof tone === 'string' && tone.trim()
          ? `${systemBase} Preferred tone: ${tone.trim().slice(0, 60)}.`
          : systemBase;

      const builtMessages: PollinationsChatMessage[] = [{ role: 'system', content: systemPrompt }];
      if (Array.isArray(messages) && messages.length > 0) {
        for (const m of messages.slice(-20)) {
          if (
            m &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim()
          ) {
            builtMessages.push({ role: m.role, content: m.content.trim().slice(0, 8000) });
          }
        }
      } else if (typeof prompt === 'string' && prompt.trim()) {
        builtMessages.push({ role: 'user', content: prompt.trim().slice(0, 8000) });
      } else {
        res.status(400).json({ error: 'Please provide a prompt or chat messages.', code: 'VALIDATION_ERROR' });
        return;
      }

      const lastUserText = builtMessages.filter((m) => m.role === 'user').pop()?.content || '';
      assertPollinationsGuardrails({
        userId: caller.userId,
        toolType: 'ai-text',
        fingerprintSource: `${taskKey}|${model || ''}|${lastUserText}`,
        cooldownMs: 1200,
      });

      const result = await generatePollinationsText({
        model: typeof model === 'string' ? model : undefined,
        messages: builtMessages,
        temperature: typeof temperature === 'number' ? temperature : undefined,
        maxTokens: typeof maxTokens === 'number' ? maxTokens : undefined,
      });

      recordPollinationsUserUsage(caller.userId, 'ai-text');
      const jobId = `pol-txt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      await recordAiGeneration({
        id: jobId,
        userId: caller.userId,
        toolType: 'ai-text',
        modelName: result.model,
        provider: 'Pollinations AI',
        license: 'Pollinations API',
        originalPrompt: lastUserText.slice(0, 500),
        enhancedPrompt: result.text.slice(0, 1500),
        status: 'completed',
        progress: 100,
        statusMessage: 'Completed',
      });
      void recordToolUsageEvent({
        toolId: 'ai-writer-audio',
        action: 'completed',
        userEmail: caller.userId !== 'anonymous' ? caller.userId : undefined,
        details: `Pollinations text (${taskKey}) via ${result.model}`,
      });

      res.json({
        jobId,
        text: result.text,
        model: result.model,
        task: taskKey,
        usage: getPollinationsUserUsage(caller.userId),
      });
    } catch (err) {
      sendPollinationsError(res, err, 'Pollinations text generation failed.');
    }
  });

  // AI Image Generation
  router.post('/image', deps.requireUserOrAdminAuth, deps.rateLimiter, async (req: Request, res: Response) => {
    const caller = await getCallerIdentity(req, deps);
    try {
      const {
        prompt,
        enhancedPrompt,
        negativePrompt,
        model,
        aspectRatio = '1:1',
        quality = 'standard',
        variations = 1,
        allowPaidProviders = false,
      } = req.body || {};

      const activePrompt = (
        typeof enhancedPrompt === 'string' && enhancedPrompt.trim() ? enhancedPrompt : prompt || ''
      ).trim();
      if (!activePrompt) {
        res.status(400).json({ error: 'Please enter a text prompt.', code: 'VALIDATION_ERROR' });
        return;
      }

      assertPollinationsGuardrails({
        userId: caller.userId,
        toolType: 'ai-image',
        fingerprintSource: `${model || ''}|${aspectRatio}|${variations}|${activePrompt}`,
        cooldownMs: 2500,
      });

      const result = await generatePollinationsImage({
        prompt: activePrompt,
        model: typeof model === 'string' ? model : undefined,
        negativePrompt: typeof negativePrompt === 'string' ? negativePrompt : undefined,
        aspectRatio: typeof aspectRatio === 'string' ? aspectRatio : '1:1',
        quality: quality === '2k' || quality === 'hd' ? '2k' : 'standard',
        variations: Number(variations) === 2 ? 2 : 1,
        allowPaidProviders: Boolean(allowPaidProviders),
      });

      recordPollinationsUserUsage(caller.userId, 'ai-image');
      const primary = result.variations[0];
      const ext = primary.mimeType.includes('jpeg') ? '.jpg' : primary.mimeType.includes('webp') ? '.webp' : '.png';
      const jobId = `pol-img-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const outputUrl = await saveOutputFileToDurableStorage(jobId, primary.buffer, ext, primary.mimeType);

      await recordAiGeneration({
        id: jobId,
        userId: caller.userId,
        toolType: 'ai-image',
        modelName: result.model,
        provider: result.provider,
        license: result.paidOnly ? 'Paid Pollen Credits' : 'Pollinations Free-Tier',
        originalPrompt: String(prompt || activePrompt).slice(0, 500),
        enhancedPrompt: activePrompt !== prompt ? activePrompt.slice(0, 500) : undefined,
        status: 'completed',
        progress: 100,
        statusMessage: 'Completed',
        outputUrl,
        mimeType: primary.mimeType,
      });
      void recordToolUsageEvent({
        toolId: 'ai-image-studio',
        action: 'completed',
        userEmail: caller.userId !== 'anonymous' ? caller.userId : undefined,
        details: `Pollinations image via ${result.model}`,
      });

      res.json({
        jobId,
        dataUrl: primary.dataUrl,
        mimeType: primary.mimeType,
        model: result.model,
        provider: result.provider,
        license: result.paidOnly ? 'Paid Pollen' : 'Pollinations Free-Tier',
        commercialUse: !result.paidOnly,
        outputUrl: deps.signOutputUrl ? deps.signOutputUrl(outputUrl, jobId, caller.userId) : outputUrl,
        variations: result.variations.map((v) => ({
          dataUrl: v.dataUrl,
          mimeType: v.mimeType,
          width: v.width,
          height: v.height,
          seed: v.seed,
        })),
        usage: getPollinationsUserUsage(caller.userId),
      });
    } catch (err) {
      sendPollinationsError(res, err, 'Pollinations image generation failed.');
    }
  });

  // AI Image Editing (Strictly verified edit-capable models only)
  router.post('/image-edit', deps.requireUserOrAdminAuth, deps.rateLimiter, async (req: Request, res: Response) => {
    const caller = await getCallerIdentity(req, deps);
    try {
      const {
        imageBase64,
        instruction,
        enhancedPrompt,
        model,
        aspectRatio,
        quality = 'standard',
        allowPaidProviders = false,
      } = req.body || {};

      const activeInstruction = (
        typeof enhancedPrompt === 'string' && enhancedPrompt.trim() ? enhancedPrompt : instruction || ''
      ).trim();

      if (typeof imageBase64 !== 'string' || !imageBase64.startsWith('data:image/')) {
        res.status(400).json({ error: 'Please upload a valid source image.', code: 'VALIDATION_ERROR' });
        return;
      }
      if (!activeInstruction) {
        res.status(400).json({ error: 'Please enter editing instructions.', code: 'VALIDATION_ERROR' });
        return;
      }

      assertPollinationsGuardrails({
        userId: caller.userId,
        toolType: 'ai-image-edit',
        fingerprintSource: `${model || ''}|${activeInstruction}|${imageBase64.length}`,
        cooldownMs: 3000,
      });

      const result = await editPollinationsImage({
        imageBase64,
        instruction: activeInstruction,
        model: typeof model === 'string' ? model : undefined,
        aspectRatio: typeof aspectRatio === 'string' ? aspectRatio : undefined,
        quality: quality === '2k' || quality === 'hd' ? '2k' : 'standard',
        allowPaidProviders: Boolean(allowPaidProviders),
      });

      recordPollinationsUserUsage(caller.userId, 'ai-image-edit');
      const ext = result.mimeType.includes('jpeg') ? '.jpg' : result.mimeType.includes('webp') ? '.webp' : '.png';
      const jobId = `pol-edit-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const outputUrl = await saveOutputFileToDurableStorage(jobId, result.buffer, ext, result.mimeType);

      await recordAiGeneration({
        id: jobId,
        userId: caller.userId,
        toolType: 'ai-image-edit',
        modelName: result.model,
        provider: result.provider,
        license: 'Pollinations Edit API',
        originalPrompt: activeInstruction.slice(0, 500),
        status: 'completed',
        progress: 100,
        statusMessage: 'Completed',
        outputUrl,
        mimeType: result.mimeType,
      });
      void recordToolUsageEvent({
        toolId: 'ai-image-editor',
        action: 'completed',
        userEmail: caller.userId !== 'anonymous' ? caller.userId : undefined,
        details: `Pollinations image edit via ${result.model}`,
      });

      res.json({
        jobId,
        dataUrl: result.dataUrl,
        mimeType: result.mimeType,
        model: result.model,
        provider: result.provider,
        license: 'Pollinations Edit API',
        outputUrl: deps.signOutputUrl ? deps.signOutputUrl(outputUrl, jobId, caller.userId) : outputUrl,
        usage: getPollinationsUserUsage(caller.userId),
      });
    } catch (err) {
      sendPollinationsError(res, err, 'Pollinations image editing failed.');
    }
  });

  // AI Audio / Text-to-Speech Generation
  router.post('/audio', deps.requireUserOrAdminAuth, deps.rateLimiter, async (req: Request, res: Response) => {
    const caller = await getCallerIdentity(req, deps);
    try {
      const { text, model, voice, format = 'mp3', allowPaidProviders = false } = req.body || {};
      const cleanText = typeof text === 'string' ? text.trim() : '';
      if (!cleanText) {
        res.status(400).json({ error: 'Please enter text to synthesize into speech.', code: 'VALIDATION_ERROR' });
        return;
      }

      assertPollinationsGuardrails({
        userId: caller.userId,
        toolType: 'ai-audio',
        fingerprintSource: `${model || ''}|${voice || ''}|${format}|${cleanText}`,
        cooldownMs: 2500,
      });

      const result = await generatePollinationsSpeech({
        text: cleanText,
        model: typeof model === 'string' ? model : undefined,
        voice: typeof voice === 'string' ? voice : undefined,
        format: ['mp3', 'wav', 'opus', 'aac', 'flac'].includes(String(format))
          ? (format as 'mp3' | 'wav' | 'opus' | 'aac' | 'flac')
          : 'mp3',
        allowPaidProviders: Boolean(allowPaidProviders),
      });

      recordPollinationsUserUsage(caller.userId, 'ai-audio');
      const jobId = `pol-aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const outputUrl = await saveOutputFileToDurableStorage(jobId, result.buffer, `.${result.format}`, result.mimeType);
      setActiveJobBuffer(jobId, result.buffer, result.mimeType, `pollinations_${jobId}.${result.format}`);

      await recordAiGeneration({
        id: jobId,
        userId: caller.userId,
        toolType: 'ai-audio',
        modelName: result.model,
        provider: 'Pollinations AI',
        license: 'Pollinations Audio API',
        originalPrompt: cleanText.slice(0, 500),
        status: 'completed',
        progress: 100,
        statusMessage: 'Completed',
        outputUrl,
        mimeType: result.mimeType,
      });
      void recordToolUsageEvent({
        toolId: 'ai-writer-audio',
        action: 'completed',
        userEmail: caller.userId !== 'anonymous' ? caller.userId : undefined,
        details: `Pollinations audio (${result.voice}) via ${result.model}`,
      });

      res.json({
        jobId,
        dataUrl: result.dataUrl,
        mimeType: result.mimeType,
        model: result.model,
        voice: result.voice,
        format: result.format,
        sizeBytes: result.buffer.length,
        outputUrl: deps.signOutputUrl ? deps.signOutputUrl(outputUrl, jobId, caller.userId) : outputUrl,
        usage: getPollinationsUserUsage(caller.userId),
      });
    } catch (err) {
      sendPollinationsError(res, err, 'Pollinations audio generation failed.');
    }
  });

  // AI Video Generation (Honest paid-model guard; never simulates fake videos!)
  router.post('/video', deps.requireUserOrAdminAuth, deps.rateLimiter, async (req: Request, res: Response) => {
    const caller = await getCallerIdentity(req, deps);
    try {
      const {
        prompt,
        model,
        aspectRatio = '16:9',
        duration = 5,
        resolution = '720p',
        imageUrl,
        allowPaidProviders = false,
      } = req.body || {};

      const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
      if (!cleanPrompt) {
        res.status(400).json({ error: 'Please enter a video prompt.', code: 'VALIDATION_ERROR' });
        return;
      }

      assertPollinationsGuardrails({
        userId: caller.userId,
        toolType: 'ai-video',
        fingerprintSource: `${model || ''}|${aspectRatio}|${duration}|${cleanPrompt}`,
        cooldownMs: 4000,
      });

      const result = await generatePollinationsVideo({
        prompt: cleanPrompt,
        model: typeof model === 'string' ? model : undefined,
        aspectRatio: typeof aspectRatio === 'string' ? aspectRatio : '16:9',
        duration: Number(duration) || 5,
        resolution: typeof resolution === 'string' ? resolution : '720p',
        imageUrl: typeof imageUrl === 'string' ? imageUrl : undefined,
        allowPaidProviders: Boolean(allowPaidProviders),
      });

      recordPollinationsUserUsage(caller.userId, 'ai-video');
      const jobId = `pol-vid-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const outputUrl = await saveOutputFileToDurableStorage(jobId, result.buffer, '.mp4', result.mimeType);
      setActiveJobBuffer(jobId, result.buffer, result.mimeType, `pollinations_${jobId}.mp4`);

      await recordAiGeneration({
        id: jobId,
        userId: caller.userId,
        toolType: 'ai-video',
        modelName: result.model,
        provider: result.provider,
        license: 'Paid Pollen Credits',
        originalPrompt: cleanPrompt.slice(0, 500),
        status: 'completed',
        progress: 100,
        statusMessage: 'Completed',
        outputUrl,
        mimeType: result.mimeType,
      });
      void recordToolUsageEvent({
        toolId: 'ai-video-creator',
        action: 'completed',
        userEmail: caller.userId !== 'anonymous' ? caller.userId : undefined,
        details: `Pollinations video via ${result.model}`,
      });

      const signedUrl = deps.signOutputUrl ? deps.signOutputUrl(outputUrl, jobId, caller.userId) : outputUrl;
      res.json({
        jobId,
        videoUrl: signedUrl,
        outputUrl: signedUrl,
        mimeType: result.mimeType,
        sizeBytes: result.buffer.length,
        duration: result.duration,
        model: result.model,
        provider: result.provider,
        usage: getPollinationsUserUsage(caller.userId),
      });
    } catch (err) {
      sendPollinationsError(res, err, 'Pollinations video generation failed.');
    }
  });

  return router;
}
