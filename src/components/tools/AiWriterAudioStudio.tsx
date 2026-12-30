import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { saveMediaBlob, triggerReliableDownload, dataUrlToBlobSync } from '../../services/mediaStorage';
import { apiFetch } from '../../config/api';

interface PollinationsModel {
  id: string;
  title: string;
  description: string;
  publisher?: string;
  paidOnly: boolean;
  voices?: string[];
  healthStatus?: string;
  supportsTextToSpeech?: boolean;
}

interface PollinationsUsage {
  date: string;
  requestsToday: number;
  dailySoftCap: number;
  remainingToday: number;
  supabaseActive?: boolean;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
}

interface AudioResult {
  id: string;
  text: string;
  model: string;
  voice: string;
  format: string;
  dataUrl: string;
  sizeBytes: number;
  timestamp: number;
}

const TEXT_TASKS = [
  { id: 'article', label: 'Article', placeholder: 'Topic, target audience, and key points to cover...' },
  { id: 'blog', label: 'Blog Post', placeholder: 'Blog post idea, main keyword, and angle...' },
  { id: 'rewrite', label: 'Rewrite', placeholder: 'Paste the paragraph or draft you want rewritten...' },
  { id: 'summarize', label: 'Summarize', placeholder: 'Paste long notes or an article to summarize...' },
  { id: 'captions', label: 'Social Captions', placeholder: 'Describe your post, video, or product promotion...' },
  { id: 'creative', label: 'Creative Writing', placeholder: 'Story idea, scene setting, characters, or mood...' },
  { id: 'prompt', label: 'AI Prompt Assist', placeholder: 'Describe a rough image or video idea to refine...' },
] as const;

const TONES = ['Professional', 'Casual', 'Persuasive', 'Educational', 'Witty', 'Storytelling'];

const AUDIO_FORMATS = ['mp3', 'wav', 'opus', 'aac'] as const;

// Audio Data URLs converted synchronously via dataUrlToBlobSync

export const AiWriterAudioStudio: React.FC = () => {
  const { addToast, addJob, authToken, navigateTo } = useApp();

  const [activeTab, setActiveTab] = useState<'writer' | 'chat' | 'audio'>('writer');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [catalogSource, setCatalogSource] = useState<'live' | 'fallback'>('live');
  const [textModels, setTextModels] = useState<PollinationsModel[]>([]);
  const [audioModels, setAudioModels] = useState<PollinationsModel[]>([]);
  const [modelCounts, setModelCounts] = useState<{ text: number; image: number; imageEdit: number; audio: number; video: number } | null>(null);
  const [usage, setUsage] = useState<PollinationsUsage | null>(null);

  // Writer state
  const [task, setTask] = useState<string>('article');
  const [tone, setTone] = useState<string>('Professional');
  const [selectedTextModel, setSelectedTextModel] = useState<string>('');
  const [writerInput, setWriterInput] = useState('');
  const [writerOutput, setWriterOutput] = useState('');
  const [writerModelUsed, setWriterModelUsed] = useState('');
  const [writerLoading, setWriterLoading] = useState(false);
  const [writerError, setWriterError] = useState<string | null>(null);
  const [writerHistory, setWriterHistory] = useState<Array<{ id: string; task: string; prompt: string; output: string; model: string; ts: number }>>([]);

  // Chatbot state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Audio (TTS) state
  const [audioText, setAudioText] = useState('');
  const [selectedAudioModel, setSelectedAudioModel] = useState<string>('');
  const [selectedVoice, setSelectedVoice] = useState<string>('alloy');
  const [audioFormat, setAudioFormat] = useState<'mp3' | 'wav' | 'opus' | 'aac'>('mp3');
  const [allowPaidAudio, setAllowPaidAudio] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentAudio, setCurrentAudio] = useState<AudioResult | null>(null);
  const [audioHistory, setAudioHistory] = useState<AudioResult[]>([]);

  useEffect(() => {
    apiFetch('/api/pollinations/models')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setConfigured(Boolean(data.configured));
        if (data.source) setCatalogSource(data.source);
        if (data.counts) setModelCounts(data.counts);
        if (Array.isArray(data.text) && data.text.length > 0) {
          setTextModels(data.text);
          setSelectedTextModel((prev) => prev || data.text[0].id);
        }
        if (Array.isArray(data.audio) && data.audio.length > 0) {
          setAudioModels(data.audio);
          const first = data.audio[0];
          setSelectedAudioModel((prev) => prev || first.id);
          if (first.voices?.length) setSelectedVoice(first.voices[0]);
        }
      })
      .catch(() => {
        // ignore network error on initial load
      });

    apiFetch('/api/pollinations/status', {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.usage) setUsage(data.usage);
        if (typeof data?.configured === 'boolean') setConfigured(data.configured);
      })
      .catch(() => {
        // ignore
      });
  }, [authToken]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages, chatLoading]);

  const currentAudioModelMeta = audioModels.find((m) => m.id === selectedAudioModel) || audioModels[0];
  const availableVoices =
    currentAudioModelMeta?.voices && currentAudioModelMeta.voices.length > 0
      ? currentAudioModelMeta.voices
      : ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];

  const handleAudioModelChange = (modelId: string) => {
    setSelectedAudioModel(modelId);
    const meta = audioModels.find((m) => m.id === modelId);
    if (meta?.voices?.length) setSelectedVoice(meta.voices[0]);
  };

  const handleRunWriter = async () => {
    const clean = writerInput.trim();
    if (!clean || writerLoading) {
      if (!clean) addToast('warning', 'Enter a topic or text first');
      return;
    }

    setWriterLoading(true);
    setWriterError(null);
    try {
      const res = await apiFetch('/api/pollinations/text', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: clean,
          task,
          tone,
          model: selectedTextModel || undefined,
          maxTokens: 1600,
        }),
      });
      const payload = await res.json();
      if (payload?.usage) setUsage(payload.usage);
      if (!res.ok || !payload?.text) {
        throw new Error(payload?.error || 'Text generation failed.');
      }

      setWriterOutput(payload.text);
      setWriterModelUsed(payload.model || selectedTextModel);
      setWriterHistory((prev) => [
        {
          id: payload.jobId || `txt-${Date.now()}`,
          task,
          prompt: clean,
          output: payload.text,
          model: payload.model || selectedTextModel,
          ts: Date.now(),
        },
        ...prev.slice(0, 14),
      ]);
      addToast('success', 'Content Generated', `Generated with ${payload.model || selectedTextModel}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate text right now.';
      setWriterError(msg);
      addToast('error', 'Text Generation Failed', msg);
    } finally {
      setWriterLoading(false);
    }
  };

  const handleSendChat = async (retryText?: string) => {
    const text = (retryText !== undefined ? retryText : chatInput).trim();
    if (!text || chatLoading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };
    const nextHistory = retryText !== undefined ? chatMessages : [...chatMessages, userMsg];
    if (retryText === undefined) {
      setChatMessages(nextHistory);
      setChatInput('');
    }

    setChatLoading(true);
    setChatError(null);
    try {
      const res = await apiFetch('/api/pollinations/text', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          task: 'chat',
          model: selectedTextModel || undefined,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          maxTokens: 1200,
        }),
      });
      const payload = await res.json();
      if (payload?.usage) setUsage(payload.usage);
      if (!res.ok || !payload?.text) {
        throw new Error(payload?.error || 'Chat request failed.');
      }

      setChatMessages((prev) => [
        ...prev,
        {
          id: payload.jobId || `a-${Date.now()}`,
          role: 'assistant',
          content: payload.text,
          model: payload.model || selectedTextModel,
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to get a reply right now.';
      setChatError(msg);
      addToast('error', 'Chat Failed', msg);
    } finally {
      setChatLoading(false);
    }
  };

  const handleGenerateAudio = async () => {
    const clean = audioText.trim();
    if (!clean || audioLoading) {
      if (!clean) addToast('warning', 'Enter text to convert into speech');
      return;
    }

    setAudioLoading(true);
    setAudioError(null);
    try {
      const res = await apiFetch('/api/pollinations/audio', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          text: clean,
          model: selectedAudioModel || undefined,
          voice: selectedVoice,
          format: audioFormat,
          allowPaidProviders: allowPaidAudio,
        }),
      });
      const payload = await res.json();
      if (payload?.usage) setUsage(payload.usage);
      if (!res.ok || !payload?.dataUrl) {
        throw new Error(payload?.error || 'Audio generation failed.');
      }

      const item: AudioResult = {
        id: payload.jobId || `aud-${Date.now()}`,
        text: clean,
        model: payload.model || selectedAudioModel,
        voice: payload.voice || selectedVoice,
        format: payload.format || audioFormat,
        dataUrl: payload.dataUrl,
        sizeBytes: payload.sizeBytes || 0,
        timestamp: Date.now(),
      };

      const blob = dataUrlToBlobSync(payload.dataUrl, payload.mimeType || 'audio/mpeg');
      const filename = `vidoclip_voice_${Date.now()}.${item.format}`;
      await saveMediaBlob(item.id, blob, {
        filename,
        mimeType: payload.mimeType || 'audio/mpeg',
        title: clean.slice(0, 60),
      });
      addJob({
        id: item.id,
        name: filename,
        type: 'ai-audio',
        originalSize: blob.size,
        processedSize: blob.size,
        mimeType: payload.mimeType || 'audio/mpeg',
        status: 'completed',
        downloadUrl: payload.dataUrl,
      });

      setCurrentAudio(item);
      setAudioHistory((prev) => [item, ...prev.slice(0, 11)]);
      addToast('success', 'Voice Audio Generated', `Synthesized with ${item.model} (${item.voice})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate speech right now.';
      setAudioError(msg);
      addToast('error', 'Audio Generation Failed', msg);
    } finally {
      setAudioLoading(false);
    }
  };

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => addToast('success', 'Copied to clipboard'),
      () => addToast('error', 'Could not copy text')
    );
  };

  const handleDownloadAudio = async (item: AudioResult) => {
    const filename = `vidoclip-tts-${item.voice}-${Date.now()}.${item.format}`;
    let blob: Blob | undefined;
    try {
      blob = dataUrlToBlobSync(item.dataUrl, `audio/${item.format === 'mp3' ? 'mpeg' : item.format}`);
    } catch {
      blob = undefined;
    }
    const ok = await triggerReliableDownload({
      blob,
      dataUrl: item.dataUrl,
      filename,
      mimeType: blob?.type,
    });
    if (ok) {
      addToast('success', `Downloaded ${item.format.toUpperCase()} audio`);
    } else {
      addToast('error', 'Download Failed', 'Unable to download TTS audio.');
    }
  };

  const activeTaskMeta = TEXT_TASKS.find((t) => t.id === task) || TEXT_TASKS[0];

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#121A2D] border border-cyan-500/30 text-xs font-semibold text-cyan-400">
              <span className={`w-2 h-2 rounded-full ${configured ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
              <span>Pollinations AI • Writing, Chat & Voice Studio</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              AI Writer, Chatbot & Voice Generator
            </h1>
            <p className="text-xs sm:text-sm text-[#A6B2C8] max-w-2xl">
              Generate articles, blog posts, rewrites, summaries, social captions, conversational replies, and realistic text-to-speech audio powered securely through the Pollinations API backend.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo('ai-image-studio')}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#121A2D] hover:bg-slate-800 border border-slate-700 text-slate-200 transition cursor-pointer"
            >
              AI Images
            </button>
            <button
              type="button"
              onClick={() => navigateTo('ai-video-creator')}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#121A2D] hover:bg-slate-800 border border-slate-700 text-slate-200 transition cursor-pointer"
            >
              AI Video
            </button>
            <button
              type="button"
              onClick={() => navigateTo('projects')}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-violet-950/80 hover:bg-violet-900 border border-violet-700/60 text-violet-300 transition cursor-pointer"
            >
              My Projects
            </button>
          </div>
        </div>

        {/* Status & Usage Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#121A2D] border border-slate-800 rounded-2xl px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-300">
            <span className={configured ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
              {configured === false
                ? 'POLLINATIONS_API_KEY not configured on server'
                : 'Pollinations Backend Ready'}
            </span>
            {modelCounts && (
              <span className="text-[11px] text-slate-400">
                Catalog ({catalogSource}): {modelCounts.text} text · {modelCounts.image} image · {modelCounts.imageEdit} edit · {modelCounts.audio} audio · {modelCounts.video} video
              </span>
            )}
          </div>
          {usage && (
            <div className="text-[11px] text-cyan-300 font-semibold">
              Daily usage: {usage.requestsToday} / {usage.dailySoftCap} requests
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-2 bg-[#121A2D] border border-slate-800 p-1.5 rounded-2xl w-fit">
          {(
            [
              { id: 'writer', label: 'AI Writer & Templates' },
              { id: 'chat', label: 'AI Chatbot' },
              { id: 'audio', label: 'Text-to-Speech Audio' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                activeTab === t.id
                  ? 'bg-gradient-to-r from-violet-600 to-cyan-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 1: AI WRITER */}
        {activeTab === 'writer' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-white block">
                  1. Writing Task
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {TEXT_TASKS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTask(t.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                        task === t.id
                          ? 'bg-cyan-950/70 border-cyan-400 text-cyan-300'
                          : 'bg-[#080B16] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-300 block">
                    Text Model
                  </label>
                  <select
                    value={selectedTextModel}
                    onChange={(e) => setSelectedTextModel(e.target.value)}
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                  >
                    {textModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} {m.paidOnly ? '(Paid Pollen)' : '(Free-Tier)'}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-300 block">
                    Tone
                  </label>
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value)}
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                  >
                    {TONES.map((tn) => (
                      <option key={tn} value={tn}>
                        {tn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-white block">
                  2. Prompt / Source Text
                </label>
                <textarea
                  value={writerInput}
                  onChange={(e) => setWriterInput(e.target.value)}
                  rows={6}
                  placeholder={activeTaskMeta.placeholder}
                  className="w-full bg-[#080B16] border border-slate-700 rounded-2xl p-3.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-y leading-relaxed"
                />
              </div>

              <button
                type="button"
                onClick={handleRunWriter}
                disabled={writerLoading}
                className="w-full py-3 rounded-2xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#06B6D4] hover:opacity-95 disabled:opacity-50 transition cursor-pointer shadow-lg shadow-[#8B5CF6]/20"
              >
                {writerLoading ? 'Generating with Pollinations AI...' : `Generate ${activeTaskMeta.label}`}
              </button>
            </div>

            <div className="lg:col-span-7 bg-[#121A2D] border border-slate-800 rounded-3xl p-5 flex flex-col justify-between gap-4 shadow-xl min-h-[380px]">
              <div className="space-y-3 flex-1 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-white">Generated Output</h2>
                    {writerModelUsed && (
                      <span className="text-[10px] text-slate-400">Model: {writerModelUsed}</span>
                    )}
                  </div>
                  {writerOutput && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText(writerOutput)}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#080B16] hover:bg-slate-800 text-cyan-300 border border-slate-700 cursor-pointer"
                      >
                        Copy Text
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAudioText(writerOutput.slice(0, 3500));
                          setActiveTab('audio');
                          addToast('info', 'Loaded into Text-to-Speech', 'Choose a voice to narrate your script.');
                        }}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-violet-950/70 hover:bg-violet-900 text-violet-300 border border-violet-700/50 cursor-pointer"
                      >
                        Convert to Speech
                      </button>
                    </div>
                  )}
                </div>

                {writerError && (
                  <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 p-3 text-xs text-rose-200 flex items-center justify-between gap-3">
                    <span>{writerError}</span>
                    <button
                      type="button"
                      onClick={handleRunWriter}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {writerLoading ? (
                  <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-400 py-12">
                    <span className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
                    <span className="text-xs">Writing with Pollinations AI...</span>
                  </div>
                ) : writerOutput ? (
                  <div className="flex-1 bg-[#080B16] border border-slate-800 rounded-2xl p-4 text-xs sm:text-sm text-slate-100 whitespace-pre-wrap leading-relaxed overflow-y-auto max-h-[500px]">
                    {writerOutput}
                  </div>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500 text-center px-6 py-12 border border-dashed border-slate-800 rounded-2xl">
                    Your generated article, rewrite, summary, captions, or refined prompt will appear here.
                  </div>
                )}
              </div>

              {writerHistory.length > 0 && (
                <div className="border-t border-slate-800 pt-3 space-y-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Recent Writing History
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {writerHistory.slice(0, 6).map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => {
                          setWriterInput(h.prompt);
                          setWriterOutput(h.output);
                          setWriterModelUsed(h.model);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#080B16] hover:bg-slate-800 border border-slate-800 text-[10px] text-slate-300 max-w-[200px] truncate cursor-pointer"
                      >
                        {h.task}: {h.prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: AI CHATBOT */}
        {activeTab === 'chat' && (
          <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-3">
                <label className="text-xs font-bold text-white uppercase">Model:</label>
                <select
                  value={selectedTextModel}
                  onChange={(e) => setSelectedTextModel(e.target.value)}
                  className="bg-[#080B16] border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                >
                  {textModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title} {m.paidOnly ? '(Paid Pollen)' : '(Free-Tier)'}
                    </option>
                  ))}
                </select>
              </div>
              {chatMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setChatMessages([]);
                    setChatError(null);
                  }}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#080B16] hover:bg-slate-800 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  Clear Chat
                </button>
              )}
            </div>

            <div className="bg-[#080B16] border border-slate-800 rounded-2xl p-4 h-[420px] overflow-y-auto space-y-3">
              {chatMessages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500 text-center px-6">
                  Start a conversation for brainstorming scripts, marketing ideas, prompts, or questions.
                </div>
              ) : (
                chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white'
                          : 'bg-[#121A2D] border border-slate-800 text-slate-100'
                      }`}
                    >
                      {msg.content}
                      {msg.role === 'assistant' && (
                        <div className="mt-2 pt-1.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                          <span>{msg.model || selectedTextModel}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyText(msg.content)}
                            className="text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer"
                          >
                            Copy
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}

              {chatLoading && (
                <div className="flex justify-start">
                  <div className="rounded-2xl px-4 py-2.5 bg-[#121A2D] border border-slate-800 text-xs text-slate-400 flex items-center gap-2">
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
                    <span>Thinking...</span>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {chatError && (
              <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 p-3 text-xs text-rose-200 flex items-center justify-between gap-3">
                <span>{chatError}</span>
                {chatMessages.some((m) => m.role === 'user') && (
                  <button
                    type="button"
                    onClick={() => {
                      const lastUser = [...chatMessages].reverse().find((m) => m.role === 'user');
                      if (lastUser) void handleSendChat(lastUser.content);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendChat();
                  }
                }}
                placeholder="Ask anything or brainstorm content..."
                className="flex-1 bg-[#080B16] border border-slate-700 rounded-xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                onClick={() => void handleSendChat()}
                disabled={chatLoading || !chatInput.trim()}
                className="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] hover:opacity-95 disabled:opacity-50 transition cursor-pointer shrink-0"
              >
                Send
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: AUDIO / TEXT-TO-SPEECH */}
        {activeTab === 'audio' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-white block">
                  1. Speech Model
                </label>
                <select
                  value={selectedAudioModel}
                  onChange={(e) => handleAudioModelChange(e.target.value)}
                  className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                >
                  {audioModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title} {m.paidOnly ? '(Paid Pollen Credits)' : '(Free-Tier)'}
                    </option>
                  ))}
                </select>
                {currentAudioModelMeta?.description && (
                  <p className="text-[11px] text-slate-400">{currentAudioModelMeta.description}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-300 block">
                    Voice
                  </label>
                  <select
                    value={selectedVoice}
                    onChange={(e) => setSelectedVoice(e.target.value)}
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                  >
                    {availableVoices.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-300 block">
                    Format
                  </label>
                  <select
                    value={audioFormat}
                    onChange={(e) => setAudioFormat(e.target.value as 'mp3' | 'wav' | 'opus' | 'aac')}
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                  >
                    {AUDIO_FORMATS.map((f) => (
                      <option key={f} value={f}>
                        {f.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {currentAudioModelMeta?.paidOnly && (
                <label className="flex items-start gap-2 rounded-xl bg-amber-950/30 border border-amber-500/40 p-3 text-[11px] text-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowPaidAudio}
                    onChange={(e) => setAllowPaidAudio(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>Authorize using paid Pollen credits for this voice model.</span>
                </label>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-white">
                    2. Script Text
                  </label>
                  <span className="text-[10px] text-slate-400">{audioText.length} / 4000</span>
                </div>
                <textarea
                  value={audioText}
                  onChange={(e) => setAudioText(e.target.value)}
                  rows={5}
                  maxLength={4000}
                  placeholder="Enter narration, voiceover, podcast intro, or script..."
                  className="w-full bg-[#080B16] border border-slate-700 rounded-2xl p-3.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-y leading-relaxed"
                />
              </div>

              <button
                type="button"
                onClick={handleGenerateAudio}
                disabled={audioLoading}
                className="w-full py-3 rounded-2xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#06B6D4] hover:opacity-95 disabled:opacity-50 transition cursor-pointer shadow-lg"
              >
                {audioLoading ? 'Synthesizing Audio...' : 'Generate Speech Audio'}
              </button>
            </div>

            <div className="lg:col-span-6 bg-[#121A2D] border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <h2 className="text-sm font-bold text-white border-b border-slate-800 pb-3">
                Audio Preview & Downloads
              </h2>

              {audioError && (
                <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 p-3 text-xs text-rose-200 flex items-center justify-between gap-3">
                  <span>{audioError}</span>
                  <button
                    type="button"
                    onClick={handleGenerateAudio}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              {audioLoading ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
                  <span className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
                  <span className="text-xs">Rendering voice with {selectedAudioModel}...</span>
                </div>
              ) : currentAudio ? (
                <div className="rounded-2xl bg-[#080B16] border border-slate-800 p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-cyan-300">
                      {currentAudio.model} • {currentAudio.voice}
                    </span>
                    <span className="text-slate-400 uppercase">
                      {currentAudio.format} • {Math.max(1, Math.round(currentAudio.sizeBytes / 1024))} KB
                    </span>
                  </div>
                  <audio controls src={currentAudio.dataUrl} className="w-full" />
                  <p className="text-[11px] text-slate-400 line-clamp-3">{currentAudio.text}</p>
                  <button
                    type="button"
                    onClick={() => handleDownloadAudio(currentAudio)}
                    className="w-full py-2.5 rounded-xl text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white transition cursor-pointer"
                  >
                    Download {currentAudio.format.toUpperCase()} Audio
                  </button>
                </div>
              ) : (
                <div className="py-16 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-2xl text-center px-6">
                  Generated voice audio preview and download controls will appear here.
                </div>
              )}

              {audioHistory.length > 0 && (
                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Recent Audio Clips
                  </span>
                  <div className="space-y-2 max-h-[200px] overflow-y-auto">
                    {audioHistory.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-[#080B16] border border-slate-800 px-3 py-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => setCurrentAudio(item)}
                          className="text-left text-slate-200 hover:text-cyan-300 truncate flex-1 cursor-pointer"
                        >
                          {item.voice}: {item.text.slice(0, 48)}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadAudio(item)}
                          className="text-[10px] font-bold text-cyan-400 hover:text-cyan-300 shrink-0 cursor-pointer"
                        >
                          Download
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
