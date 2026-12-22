'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { ApiError } from '@/services/apiClient';

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrorMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg('Email and password are required.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await login({ email: trimmedEmail, password });
      router.push(user.role === 'ADMIN' ? '/admin' : '/');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to log in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen grid-cols-1 bg-light-surface text-light-on-surface dark:bg-surface dark:text-on-surface lg:grid-cols-12">
      {/* Left Visual Panel using Stitch Stadium Image */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-surface p-10 text-on-surface lg:col-span-6 lg:flex">
        <img
          src="/images/stadium-login.png"
          alt="Cricket stadium under floodlights"
          className="absolute inset-0 h-full w-full object-cover opacity-50"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-surface via-surface/60 to-transparent" />
        <Link href="/" className="relative z-10 flex items-center gap-3">
          <img
            src="/images/krikbuzz-logo.jpeg"
            alt="Krikbuzz Live logo"
            className="h-9 w-9 rounded object-cover"
          />
          <span className="font-display text-lg font-extrabold tracking-tight">
            KRIKBUZZ LIVE
          </span>
        </Link>
        <div className="relative z-10 max-w-md space-y-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-container px-2.5 py-1 text-xs font-semibold text-on-primary-container">
            MATCH CENTRE
          </span>
          <h2 className="font-display text-4xl font-extrabold leading-tight">
            Every Ball. Every Moment. Every Fan.
          </h2>
          <p className="text-sm text-on-surface-muted">
            Follow live simulated ball-by-ball updates, predict every over, and
            climb the match leaderboard.
          </p>
        </div>
      </div>

      {/* Right Form Panel */}
      <main className="flex items-center justify-center bg-light-surface-secondary p-6 dark:bg-surface-secondary sm:p-12 lg:col-span-6">
        <div className="w-full max-w-md space-y-8">
          <div className="flex items-center justify-between">
            <Link href="/" className="flex items-center gap-2 lg:hidden">
              <img
                src="/images/krikbuzz-logo.jpeg"
                alt="Krikbuzz Live logo"
                className="h-8 w-8 rounded object-cover"
              />
              <span className="font-display text-base font-extrabold">
                KRIKBUZZ LIVE
              </span>
            </Link>
          </div>

          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold">
              Sign in to your account
            </h1>
            <p className="text-sm text-light-on-surface-muted dark:text-on-surface-muted">
              Jump back into the live match centre.
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="block text-xs font-semibold">
                Email address
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface px-3.5 py-2.5 text-sm focus:border-light-primary focus:outline-none dark:border-outline dark:bg-surface dark:focus:border-primary"
                placeholder="you@example.com"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-xs font-semibold">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded border border-light-outline bg-light-surface px-3.5 py-2.5 text-sm focus:border-light-primary focus:outline-none dark:border-outline dark:bg-surface dark:focus:border-primary"
                placeholder="••••••••••••"
              />
            </div>

            {errorMsg && (
              <p
                role="alert"
                className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container dark:bg-error-container dark:text-on-error-container"
              >
                {errorMsg}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded bg-light-primary py-2.5 text-sm font-bold text-light-on-primary transition hover:opacity-95 disabled:opacity-50 dark:bg-primary dark:text-on-primary"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <p className="border-t border-light-outline pt-4 text-center text-sm text-light-on-surface-muted dark:border-outline dark:text-on-surface-muted">
            New to Krikbuzz Live?{' '}
            <Link
              href="/signup"
              className="font-semibold text-light-primary hover:underline dark:text-primary"
            >
              Create an account
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
