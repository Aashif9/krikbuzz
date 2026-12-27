'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import type { ChatMessageDto } from '@krikbuzz/types';
import { useAuth } from '@/hooks/useAuth';
import { ApiError } from '@/services/apiClient';
import { sendChatMessage } from '@/services/matches';

interface FanChatPanelProps {
  matchId: string;
  messages: ChatMessageDto[];
  onMessageSent: (message: ChatMessageDto) => void;
}

const SCROLL_BOTTOM_THRESHOLD_PX = 48;

export function FanChatPanel({
  matchId,
  messages,
  onMessageSent,
}: FanChatPanelProps) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);

  useEffect(() => {
    setText('');
    setErrorMsg(null);
  }, [matchId]);

  function handleListScroll() {
    const el = listRef.current;
    if (!el) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom <= SCROLL_BOTTOM_THRESHOLD_PX;
  }

  useEffect(() => {
    const el = listRef.current;
    if (!el || !isNearBottomRef.current) {
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) {
      return;
    }

    setSending(true);
    setErrorMsg(null);

    try {
      const res = await sendChatMessage(matchId, trimmed);
      isNearBottomRef.current = true;
      onMessageSent(res.message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setErrorMsg(
            'Message blocked by content moderation. Please keep chat respectful.',
          );
        } else if (err.status === 429) {
          setErrorMsg(
            'You are sending messages too fast (max 5 per 10 seconds). Please wait a moment.',
          );
        } else {
          setErrorMsg(err.message);
        }
      } else {
        setErrorMsg('Failed to send message.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline pb-4">
        <div>
          <h2 className="font-display text-lg font-bold text-light-on-surface">
            Fan Chat
          </h2>
          <p className="mt-0.5 text-xs text-light-on-surface-muted">
            Realtime match chat • AI-moderated • Max 5 messages per 10 seconds
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-light-primary/30 bg-light-primary-container px-2.5 py-0.5 text-[11px] font-semibold text-light-on-primary-container">
            AI Moderated
          </span>
          <span className="rounded-full border border-light-outline bg-light-surface-elevated px-2.5 py-0.5 font-mono text-[11px] font-semibold text-light-on-surface-muted">
            {messages.length}
          </span>
        </div>
      </div>

      <div
        ref={listRef}
        onScroll={handleListScroll}
        className="mt-4 max-h-80 min-h-[200px] divide-y divide-light-outline overflow-y-auto rounded border border-light-outline bg-light-surface px-4 dark:divide-outline dark:border-outline dark:bg-surface"
      >
        {messages.length === 0 ? (
          <p className="py-10 text-center text-xs text-light-on-surface-muted dark:text-on-surface-muted">
            No messages yet. Start the discussion!
          </p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="py-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-light-primary dark:text-primary">
                  {msg.userName}
                </span>
                <span className="font-mono text-[10px] text-light-on-surface-muted dark:text-on-surface-muted">
                  {new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <p className="mt-1 break-words text-sm text-light-on-surface dark:text-on-surface">
                {msg.text}
              </p>
            </div>
          ))
        )}
      </div>

      {!user ? (
        <div className="mt-4 rounded border border-light-outline bg-light-surface-elevated p-3.5 text-xs text-light-on-surface-muted dark:border-outline dark:bg-surface-elevated dark:text-on-surface-muted">
          <Link
            href="/login"
            className="font-semibold text-light-primary hover:underline dark:text-primary"
          >
            Log in
          </Link>{' '}
          to join the live fan chat.
        </div>
      ) : user.role !== 'FAN' ? (
        <div className="mt-4 rounded border border-light-warning bg-light-warning-container p-3.5 text-xs font-medium text-light-on-warning-container dark:border-warning dark:bg-warning-container dark:text-on-warning-container">
          Only fan accounts can send chat messages.
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-1.5">
          <div className="flex gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="chat-input"
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={280}
              placeholder="Share your thoughts on the match..."
              disabled={sending}
              className="flex-1 rounded border border-light-outline bg-light-surface px-3.5 py-2.5 text-sm text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || text.trim().length === 0}
              className="rounded bg-light-primary px-4 py-2.5 text-sm font-bold text-light-on-primary transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sending ? 'Sending...' : 'Send'}
            </button>
          </div>
          <div className="flex items-center justify-between text-[11px] text-light-on-surface-muted">
            <span>Abusive language is automatically blocked.</span>
            <span className="font-mono">{text.length}/280</span>
          </div>
        </form>
      )}

      {errorMsg && (
        <p
          role="alert"
          className="mt-3 rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container"
        >
          {errorMsg}
        </p>
      )}
    </section>
  );
}
