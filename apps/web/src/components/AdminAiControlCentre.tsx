'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  AiControlStatusResponse,
  AiFeatureStatus,
  AiProviderId,
  TtsProviderId,
  UpdateAiSettingsRequest,
} from '@krikbuzz/types';
import { fetchAiControlStatus, updateAiSettings } from '@/services/admin';
import { ApiError } from '@/services/apiClient';

function formatStatusBadge(status: AiFeatureStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'ENABLED':
    case 'ACTIVE':
      return {
        label: status,
        classes:
          'bg-light-primary-container text-light-on-primary-container border-light-primary/30',
      };
    case 'WAITING_FOR_VIEWERS':
      return {
        label: 'WAITING FOR VIEWERS',
        classes:
          'bg-amber-500/15 text-amber-700 border-amber-500/30',
      };
    case 'NOT_CONFIGURED':
      return {
        label: 'NOT CONFIGURED',
        classes:
          'bg-light-surface-elevated text-light-on-surface-muted border-light-outline',
      };
    case 'PROVIDER_ERROR':
      return {
        label: 'PROVIDER ERROR',
        classes:
          'bg-light-error-container text-light-on-error-container border-light-error/40',
      };
    case 'DISABLED':
    default:
      return {
        label: 'DISABLED',
        classes:
          'bg-light-surface-elevated text-light-on-surface-muted border-light-outline',
      };
  }
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  try {
    return new Date(iso).toLocaleTimeString();
  } catch {
    return iso;
  }
}

export function AdminAiControlCentre() {
  const [data, setData] = useState<AiControlStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmMasterOff, setConfirmMasterOff] = useState(false);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    const res = await fetchAiControlStatus();
    setData(res);
    setLoadError(null);
  }, []);

  const handleRetry = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void loadStatus()
      .catch((err) => {
        setLoadError(
          err instanceof ApiError
            ? err.message
            : 'Failed to load AI Control Centre status.',
        );
      })
      .finally(() => {
        setLoading(false);
      });
  }, [loadStatus]);

  useEffect(() => {
    let active = true;
    loadStatus()
      .catch((err) => {
        if (active) {
          const message =
            err instanceof ApiError
              ? err.message
              : 'Failed to load AI Control Centre status.';
          setLoadError(message);
          setNotice({
            type: 'error',
            text: message,
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const interval = setInterval(() => {
      void loadStatus().catch(() => undefined);
    }, 5000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [loadStatus]);

  async function applyUpdate(
    patch: UpdateAiSettingsRequest,
    successMessage: string,
  ) {
    setSaving(true);
    setNotice(null);
    try {
      await updateAiSettings(patch);
      await loadStatus();
      setNotice({ type: 'success', text: successMessage });
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof ApiError ? err.message : 'Failed to update AI settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-32 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="h-64 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
          <div className="h-64 animate-pulse rounded-md border border-light-outline bg-light-surface-card" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div
        role="alert"
        className="rounded-md border border-light-error bg-light-error-container p-6 text-light-on-error-container"
      >
        <p className="text-sm font-semibold">
          {loadError ?? 'Unable to load AI Control Centre status.'}
        </p>
        <button
          type="button"
          onClick={handleRetry}
          className="mt-4 rounded bg-light-primary px-4 py-2 text-xs font-bold text-light-on-primary"
        >
          Retry
        </button>
      </div>
    );
  }

  const { settings, providers, ttsProviders, viewers, features } = data;
  const masterBadge = formatStatusBadge(features.master.status);
  const commentaryBadge = formatStatusBadge(features.commentary.status);
  const askBadge = formatStatusBadge(features.askMatch.status);
  const modBadge = formatStatusBadge(features.chatModeration.status);
  const voiceBadge = formatStatusBadge(features.voice.status);

  const commentaryProviderEntry = providers.find(
    (p) => p.id === settings.commentaryProvider,
  );
  const askProviderEntry = providers.find(
    (p) => p.id === settings.askMatchProvider,
  );
  const modProviderEntry = providers.find(
    (p) => p.id === settings.moderationProvider,
  );
  const ttsProviderEntry = ttsProviders.find(
    (p) => p.id === settings.ttsProvider,
  );

  return (
    <div className="space-y-6">
      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-4 py-3 text-xs font-semibold ${
            notice.type === 'error'
              ? 'border-light-error bg-light-error-container text-light-on-error-container'
              : 'border-light-primary/30 bg-light-primary-container text-light-on-primary-container'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* 1. Master AI Card */}
      <section className="rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="font-display text-xl font-bold text-light-on-surface">
                Master AI Control
              </h2>
              <span
                className={`rounded border px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase ${masterBadge.classes}`}
              >
                MASTER AI {masterBadge.label}
              </span>
            </div>
            <p className="mt-1 text-xs text-light-on-surface-muted">
              Global kill-switch for all LLM & TTS requests. Cricket simulation
              and live scoring always continue independently. Active viewers:{' '}
              <span className="font-mono font-bold text-light-on-surface">
                {viewers.totalActiveViewers}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-3">
            {settings.masterEnabled ? (
              confirmMasterOff ? (
                <div className="flex items-center gap-2 rounded border border-light-error bg-light-error-container px-3 py-2">
                  <span className="text-xs font-semibold text-light-on-error-container">
                    Stop all AI requests?
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setConfirmMasterOff(false);
                      void applyUpdate(
                        { masterEnabled: false },
                        'Master AI switched OFF. All LLM requests stopped.',
                      );
                    }}
                    className="rounded bg-light-error px-2.5 py-1 text-xs font-bold text-white"
                  >
                    Confirm OFF
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmMasterOff(false)}
                    className="rounded border border-light-outline bg-light-surface px-2.5 py-1 text-xs font-semibold text-light-on-surface"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmMasterOff(true)}
                  className="rounded border border-light-error bg-light-error-container px-4 py-2 text-xs font-bold text-light-on-error-container transition hover:opacity-90 disabled:opacity-50"
                >
                  Turn Master AI OFF
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  void applyUpdate(
                    { masterEnabled: true },
                    'Master AI switched ON. Enabled features are now active.',
                  )
                }
                className="rounded bg-light-primary px-4 py-2 text-xs font-bold text-light-on-primary transition hover:opacity-90 disabled:opacity-50"
              >
                Turn Master AI ON
              </button>
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 2. Live AI Commentary Card */}
        <section className="space-y-4 rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3 border-b border-light-outline pb-3">
            <div>
              <h3 className="font-display text-lg font-bold text-light-on-surface">
                Live AI Commentary
              </h3>
              <p className="text-xs text-light-on-surface-muted">
                Viewer-aware delivery commentary (runs only when viewers &gt; 0)
              </p>
            </div>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${commentaryBadge.classes}`}
            >
              {commentaryBadge.label}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-light-on-surface">
              Feature Toggle
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void applyUpdate(
                  { commentaryEnabled: !settings.commentaryEnabled },
                  `Live AI Commentary ${!settings.commentaryEnabled ? 'enabled' : 'disabled'}.`,
                )
              }
              className={`rounded px-3 py-1.5 text-xs font-bold transition ${
                settings.commentaryEnabled
                  ? 'bg-light-primary text-light-on-primary'
                  : 'border border-light-outline bg-light-surface text-light-on-surface-muted'
              }`}
            >
              {settings.commentaryEnabled ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Provider
              <select
                value={settings.commentaryProvider}
                disabled={saving}
                onChange={(e) => {
                  const provider = e.target.value as AiProviderId;
                  const entry = providers.find((p) => p.id === provider);
                  const model = entry?.models[0] ?? settings.commentaryModel;
                  void applyUpdate(
                    { commentaryProvider: provider, commentaryModel: model },
                    `Commentary provider updated to ${provider}.`,
                  );
                }}
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.configured}>
                    {p.name} {!p.configured ? '(NOT CONFIGURED)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Model
              <select
                value={settings.commentaryModel}
                disabled={saving}
                onChange={(e) =>
                  void applyUpdate(
                    { commentaryModel: e.target.value },
                    `Commentary model updated to ${e.target.value}.`,
                  )
                }
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {(commentaryProviderEntry?.models ?? [settings.commentaryModel]).map(
                  (m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded bg-light-surface p-3 text-xs">
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Active Viewers
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {viewers.totalActiveViewers}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Generated / Req
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {features.commentary.successes} / {features.commentary.requests}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Failures
              </div>
              <div className="font-mono font-bold text-light-error">
                {features.commentary.failures}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-light-on-surface-muted space-y-0.5">
            <div>
              Last success: {formatTimestamp(features.commentary.lastSuccessAt)}
            </div>
            {features.commentary.lastError && (
              <div className="text-light-error">
                Last error: {features.commentary.lastError}
              </div>
            )}
          </div>
        </section>

        {/* 3. Ask Match Q&A Card */}
        <section className="space-y-4 rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3 border-b border-light-outline pb-3">
            <div>
              <h3 className="font-display text-lg font-bold text-light-on-surface">
                Ask Match Q&amp;A
              </h3>
              <p className="text-xs text-light-on-surface-muted">
                On-demand match intelligence grounded in PostgreSQL facts
              </p>
            </div>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${askBadge.classes}`}
            >
              {askBadge.label}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-light-on-surface">
              Feature Toggle
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void applyUpdate(
                  { askMatchEnabled: !settings.askMatchEnabled },
                  `Ask Match Q&A ${!settings.askMatchEnabled ? 'enabled' : 'disabled'}.`,
                )
              }
              className={`rounded px-3 py-1.5 text-xs font-bold transition ${
                settings.askMatchEnabled
                  ? 'bg-light-primary text-light-on-primary'
                  : 'border border-light-outline bg-light-surface text-light-on-surface-muted'
              }`}
            >
              {settings.askMatchEnabled ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Provider
              <select
                value={settings.askMatchProvider}
                disabled={saving}
                onChange={(e) => {
                  const provider = e.target.value as AiProviderId;
                  const entry = providers.find((p) => p.id === provider);
                  const model = entry?.models[0] ?? settings.askMatchModel;
                  void applyUpdate(
                    { askMatchProvider: provider, askMatchModel: model },
                    `Ask Match provider updated to ${provider}.`,
                  );
                }}
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.configured}>
                    {p.name} {!p.configured ? '(NOT CONFIGURED)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Model
              <select
                value={settings.askMatchModel}
                disabled={saving}
                onChange={(e) =>
                  void applyUpdate(
                    { askMatchModel: e.target.value },
                    `Ask Match model updated to ${e.target.value}.`,
                  )
                }
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {(askProviderEntry?.models ?? [settings.askMatchModel]).map(
                  (m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded bg-light-surface p-3 text-xs">
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Requests
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {features.askMatch.requests}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Successes
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {features.askMatch.successes}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Failures
              </div>
              <div className="font-mono font-bold text-light-error">
                {features.askMatch.failures}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-light-on-surface-muted space-y-0.5">
            <div>
              Last success: {formatTimestamp(features.askMatch.lastSuccessAt)} •
              Avg latency: {features.askMatch.avgLatencyMs}ms
            </div>
            {features.askMatch.lastError && (
              <div className="text-light-error">
                Last error: {features.askMatch.lastError}
              </div>
            )}
          </div>
        </section>

        {/* 4. Chat Moderation Card */}
        <section className="space-y-4 rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3 border-b border-light-outline pb-3">
            <div>
              <h3 className="font-display text-lg font-bold text-light-on-surface">
                Chat Moderation
              </h3>
              <p className="text-xs text-light-on-surface-muted">
                Fail-closed pre-persistence moderation for fan chat
              </p>
            </div>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${modBadge.classes}`}
            >
              {modBadge.label}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-light-on-surface">
              Feature Toggle
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void applyUpdate(
                  { chatModerationEnabled: !settings.chatModerationEnabled },
                  `Chat Moderation ${!settings.chatModerationEnabled ? 'enabled' : 'disabled'}.`,
                )
              }
              className={`rounded px-3 py-1.5 text-xs font-bold transition ${
                settings.chatModerationEnabled
                  ? 'bg-light-primary text-light-on-primary'
                  : 'border border-light-outline bg-light-surface text-light-on-surface-muted'
              }`}
            >
              {settings.chatModerationEnabled ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Provider
              <select
                value={settings.moderationProvider}
                disabled={saving}
                onChange={(e) => {
                  const provider = e.target.value as AiProviderId;
                  const entry = providers.find((p) => p.id === provider);
                  const model = entry?.models[0] ?? settings.moderationModel;
                  void applyUpdate(
                    { moderationProvider: provider, moderationModel: model },
                    `Moderation provider updated to ${provider}.`,
                  );
                }}
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.configured}>
                    {p.name} {!p.configured ? '(NOT CONFIGURED)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Model
              <select
                value={settings.moderationModel}
                disabled={saving}
                onChange={(e) =>
                  void applyUpdate(
                    { moderationModel: e.target.value },
                    `Moderation model updated to ${e.target.value}.`,
                  )
                }
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {(modProviderEntry?.models ?? [settings.moderationModel]).map(
                  (m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded bg-light-surface p-3 text-xs">
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Requests
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {features.chatModeration.requests}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Accepted
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {features.chatModeration.successes}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Failures
              </div>
              <div className="font-mono font-bold text-light-error">
                {features.chatModeration.failures}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-light-on-surface-muted space-y-0.5">
            <div>
              Last success:{' '}
              {formatTimestamp(features.chatModeration.lastSuccessAt)}
            </div>
            {features.chatModeration.lastError && (
              <div className="text-light-error">
                Last error: {features.chatModeration.lastError}
              </div>
            )}
          </div>
        </section>

        {/* 5. Voice Commentary / TTS Card */}
        <section className="space-y-4 rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3 border-b border-light-outline pb-3">
            <div>
              <h3 className="font-display text-lg font-bold text-light-on-surface">
                Voice Commentary / TTS
              </h3>
              <p className="text-xs text-light-on-surface-muted">
                Requires Master AI + Live Commentary + Voice enabled
              </p>
            </div>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${voiceBadge.classes}`}
            >
              {voiceBadge.label}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-light-on-surface">
              Feature Toggle
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void applyUpdate(
                  { voiceEnabled: !settings.voiceEnabled },
                  `Voice Commentary ${!settings.voiceEnabled ? 'enabled' : 'disabled'}.`,
                )
              }
              className={`rounded px-3 py-1.5 text-xs font-bold transition ${
                settings.voiceEnabled
                  ? 'bg-light-primary text-light-on-primary'
                  : 'border border-light-outline bg-light-surface text-light-on-surface-muted'
              }`}
            >
              {settings.voiceEnabled ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block text-xs font-semibold text-light-on-surface-muted">
              TTS Provider
              <select
                value={settings.ttsProvider}
                disabled={saving}
                onChange={(e) =>
                  void applyUpdate(
                    { ttsProvider: e.target.value as TtsProviderId },
                    'TTS provider updated.',
                  )
                }
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {ttsProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {!p.configured ? '(Fallback)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-light-on-surface-muted">
              TTS Model
              <input
                type="text"
                defaultValue={settings.ttsModel}
                disabled={saving}
                onBlur={(e) => {
                  const nextModel = e.target.value.trim();
                  if (nextModel && nextModel !== settings.ttsModel) {
                    void applyUpdate(
                      { ttsModel: nextModel },
                      `TTS model updated to ${nextModel}.`,
                    );
                  }
                }}
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 font-mono text-xs text-light-on-surface"
              />
            </label>

            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Voice
              <select
                value={settings.ttsVoice}
                disabled={saving}
                onChange={(e) => {
                  const voice = ttsProviderEntry?.voices.find(
                    (v) => v.name === e.target.value,
                  );
                  void applyUpdate(
                    {
                      ttsVoice: e.target.value,
                      ttsLanguage: voice?.languageCode ?? settings.ttsLanguage,
                    },
                    `TTS voice updated to ${e.target.value}.`,
                  );
                }}
                className="mt-1 w-full rounded border border-light-outline bg-light-surface px-2.5 py-1.5 text-xs text-light-on-surface"
              >
                {(ttsProviderEntry?.voices ?? []).map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-light-on-surface-muted">
              Language
              <input
                type="text"
                readOnly
                value={settings.ttsLanguage}
                className="mt-1 w-full rounded border border-light-outline bg-light-surface-elevated px-2.5 py-1.5 font-mono text-xs text-light-on-surface-muted"
              />
            </label>
          </div>

          <div className="flex items-center justify-between border-t border-light-outline pt-3">
            <span className="text-xs font-semibold text-light-on-surface">
              Match Summaries
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void applyUpdate(
                  { summaryEnabled: !settings.summaryEnabled },
                  `Match Summaries ${!settings.summaryEnabled ? 'enabled' : 'disabled'}.`,
                )
              }
              className={`rounded px-3 py-1.5 text-xs font-bold transition ${
                settings.summaryEnabled
                  ? 'bg-light-primary text-light-on-primary'
                  : 'border border-light-outline bg-light-surface text-light-on-surface-muted'
              }`}
            >
              {settings.summaryEnabled ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded bg-light-surface p-3 text-xs">
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Audio Clips
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {features.voice.audioCount}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                Storage
              </div>
              <div className="font-mono font-bold text-light-on-surface">
                {features.voice.storageStatus}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-light-on-surface-muted">
                TTS Failures
              </div>
              <div className="font-mono font-bold text-light-error">
                {features.voice.failures}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-light-on-surface-muted space-y-0.5">
            <div>
              Last success: {formatTimestamp(features.voice.lastSuccessAt)}
            </div>
            {features.voice.lastError && (
              <div className="text-light-error">
                Last error: {features.voice.lastError}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
