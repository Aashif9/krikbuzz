'use client';

import { useState, type FormEvent } from 'react';
import { ApiError } from '@/services/apiClient';
import { askMatch } from '@/services/matches';

interface AskMatchPanelProps {
  matchId: string;
}

const SUGGESTED_QUESTIONS = [
  'How many runs has the team scored?',
  'What is the current run rate?',
  'How many wickets have fallen?',
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
      <div className="border-b border-light-outline pb-4 dark:border-outline">
        <h2 className="font-display text-lg font-bold text-light-on-surface dark:text-on-surface">
          Ask the Match
        </h2>
        <p className="mt-0.5 text-xs text-light-on-surface-muted dark:text-on-surface-muted">
          Answers are grounded strictly in verified match facts stored in PostgreSQL
        </p>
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

      <form onSubmit={handleSubmit} className="flex gap-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={300}
          placeholder="Ask about score, overs, wickets, run rate..."
          disabled={loading}
          className="flex-1 rounded border border-light-outline bg-light-surface px-3.5 py-2.5 text-sm text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none dark:border-outline dark:bg-surface dark:text-on-surface dark:placeholder:text-on-surface-muted dark:focus:border-primary"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 3}
          className="rounded bg-light-primary px-4 py-2.5 text-sm font-bold text-light-on-primary transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-primary dark:text-on-primary"
        >
          {loading ? 'Asking...' : 'Ask AI'}
        </button>
      </form>

      {answer && (
        <div className="rounded-r border-l-2 border-light-secondary bg-light-secondary-container/40 p-4 dark:border-secondary dark:bg-secondary-container/40">
          <p className="text-xs font-bold uppercase tracking-wider text-light-secondary dark:text-secondary">
            Krikbuzz AI
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-light-on-surface dark:text-on-surface">
            {answer}
          </p>
        </div>
      )}

      {errorMsg && (
        <p role="alert" className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container">
          {errorMsg}
        </p>
      )}
    </section>
  );
}
