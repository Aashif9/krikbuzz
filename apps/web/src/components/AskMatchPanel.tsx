'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/services/apiClient';
import { askMatch } from '@/services/matches';

interface AskMatchPanelProps {
  matchId: string;
}

interface QaHistoryEntry {
  question: string;
  answer: string;
  askedAt: string;
}

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current score?',
  'Who is batting right now?',
  'How many runs are needed to win?',
  'What is the current run rate?',
  'Who took the most wickets?',
  'How many runs were scored in the last over?',
  'What is the required run rate?',
  'How many wickets are remaining?',
  'What happened in the previous over?',
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [history, setHistory] = useState<QaHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setQuestion('');
    setAnswer(null);
    setHistory([]);
    setErrorMsg(null);
  }, [matchId]);

  async function submitQuestion(rawQuestion: string) {
    const trimmed = rawQuestion.trim();
    if (trimmed.length < 3 || loading) {
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      const res = await askMatch(matchId, trimmed);
      setAnswer(res.answer);
      setHistory((prev) => [
        {
          question: trimmed,
          answer: res.answer,
          askedAt: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
        ...prev.slice(0, 9),
      ]);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'Failed to get an answer from the match assistant.',
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void submitQuestion(question);
  }

  return (
    <section
      aria-label="Ask the match"
      className="space-y-4 rounded-md border border-light-outline bg-light-surface-card p-5 shadow-sm dark:border-outline dark:bg-surface-card sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline pb-4">
        <div>
          <h2 className="font-display text-lg font-bold text-light-on-surface">
            Ask the Match
          </h2>
          <p className="mt-0.5 text-xs text-light-on-surface-muted">
            Answers are grounded strictly in verified match data; unsupported questions are declined
          </p>
        </div>
        <span className="rounded-full border border-light-secondary/30 bg-light-secondary-container px-2.5 py-0.5 text-[11px] font-semibold text-light-on-secondary-container">
          Verified Match Data
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {SUGGESTED_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            disabled={loading}
            onClick={() => {
              setQuestion(sample);
              void submitQuestion(sample);
            }}
            className="rounded-full border border-light-outline bg-light-surface px-3 py-1.5 text-xs font-medium text-light-on-surface transition hover:border-light-primary disabled:opacity-50 dark:border-outline dark:bg-surface dark:text-on-surface dark:hover:border-primary"
          >
            {sample}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-1.5">
        <div className="flex gap-2">
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about this match
          </label>
          <input
            id="ask-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
            placeholder="Ask about top scorer, score, wickets, overs, run rate..."
            disabled={loading}
            className="flex-1 rounded border border-light-outline bg-light-surface px-3.5 py-2.5 text-sm text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || question.trim().length < 3}
            className="rounded bg-light-primary px-4 py-2.5 text-sm font-bold text-light-on-primary transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? 'Asking...' : 'Ask AI'}
          </button>
        </div>
        <div className="flex items-center justify-between text-[11px] text-light-on-surface-muted">
          <span>Only facts recorded in this match are used.</span>
          <span className="font-mono">{question.length}/300</span>
        </div>
      </form>

      {answer && (
        <div
          className={`rounded-r border-l-2 p-4 ${
            answer.toLowerCase().includes('not available') ||
            answer.toLowerCase().includes('cannot answer')
              ? 'border-light-warning bg-light-warning-container/40'
              : 'border-light-secondary bg-light-secondary-container/40'
          }`}
        >
          <p className="text-xs font-bold uppercase tracking-wider text-light-secondary">
            {answer.toLowerCase().includes('not available') ||
            answer.toLowerCase().includes('cannot answer')
              ? 'Data Unavailable'
              : 'Krikbuzz AI • Grounded Answer'}
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-light-on-surface">
            {answer}
          </p>
        </div>
      )}

      {errorMsg && (
        <p role="alert" className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container">
          {errorMsg}
        </p>
      )}

      {history.length > 1 && (
        <div className="space-y-2 border-t border-light-outline pt-3 dark:border-outline">
          <p className="text-[11px] font-bold uppercase tracking-wider text-light-on-surface-muted dark:text-on-surface-muted">
            Session Q&amp;A History
          </p>
          <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
            {history.slice(1).map((item, idx) => (
              <div
                key={`${item.askedAt}-${idx}`}
                className="rounded border border-light-outline bg-light-surface p-2.5 text-xs dark:border-outline dark:bg-surface"
              >
                <div className="flex items-center justify-between gap-2 font-semibold text-light-on-surface dark:text-on-surface">
                  <span>{item.question}</span>
                  <span className="font-mono text-[10px] text-light-on-surface-muted">
                    {item.askedAt}
                  </span>
                </div>
                <p className="mt-1 text-light-on-surface-muted dark:text-on-surface-muted">
                  {item.answer}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
