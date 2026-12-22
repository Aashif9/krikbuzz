'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { StitchIcon, type StitchIconName } from './StitchIcon';

interface NavLinkItem {
  href: string;
  label: string;
  icon: StitchIconName;
}

const NAV_ITEMS: NavLinkItem[] = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/matches/demo', label: 'Match Centre', icon: 'live_tv' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, loading, logout } = useAuth();

  const isAuthPage = pathname === '/login' || pathname === '/signup';
  if (isAuthPage) {
    return <>{children}</>;
  }

  const isAdminPage = pathname === '/admin';

  return (
    <div className="flex min-h-screen flex-col bg-light-surface text-light-on-surface">
      <header
        className={`sticky top-0 z-30 bg-surface text-on-surface ${
          isAdminPage
            ? 'border-b-2 border-warning'
            : 'border-b border-outline'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="flex shrink-0 items-center gap-2.5">
            <img
              src="/images/krikbuzz-logo.jpeg"
              alt="Krikbuzz Live logo"
              className="h-8 w-8 rounded object-cover"
            />
            <span className="font-display text-[15px] font-extrabold tracking-tight text-on-surface">
              KRIKBUZZ LIVE
            </span>
          </Link>

          <nav
            aria-label="Primary Navigation"
            className="hidden items-center justify-center gap-6 whitespace-nowrap text-[13px] text-on-surface-muted md:flex"
          >
            {NAV_ITEMS.map((item) => {
              const isActive =
                item.href === '/'
                  ? pathname === '/'
                  : pathname.startsWith('/matches');

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  className={`transition-colors ${
                    isActive
                      ? 'font-semibold text-on-surface'
                      : 'hover:text-on-surface'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}

            {user?.role === 'ADMIN' && (
              <Link
                href="/admin"
                className={`transition-colors ${
                  isAdminPage
                    ? 'font-semibold text-warning'
                    : 'text-warning/80 hover:text-warning'
                }`}
              >
                Admin Ops
              </Link>
            )}
          </nav>

          <div className="flex items-center gap-2">
            {loading ? (
              <span className="text-xs text-on-surface-muted">...</span>
            ) : user ? (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs font-semibold text-on-surface sm:inline">
                  {user.name}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  className="rounded border border-outline px-2.5 py-1 text-[11px] font-semibold text-on-surface-muted transition hover:border-error hover:text-error"
                >
                  Logout
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <Link
                  href="/login"
                  className="rounded border border-outline px-2.5 py-1 text-[11px] font-semibold text-on-surface hover:bg-surface-elevated"
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className="rounded bg-primary px-2.5 py-1 text-[11px] font-bold text-on-primary hover:opacity-95"
                >
                  Sign up
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex-1 pb-20 md:pb-10">{children}</div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-3 border-t border-light-outline bg-light-surface-secondary md:hidden"
      >
        <Link
          href="/"
          className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            pathname === '/'
              ? 'text-light-primary'
              : 'text-light-on-surface-muted'
          }`}
        >
          <StitchIcon name="home" className="h-5 w-5" />
          <span>Home</span>
        </Link>
        <Link
          href="/matches/demo"
          className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            pathname.startsWith('/matches')
              ? 'text-light-primary'
              : 'text-light-on-surface-muted'
          }`}
        >
          <StitchIcon name="live_tv" className="h-5 w-5" />
          <span>Match Centre</span>
        </Link>
        <Link
          href={user?.role === 'ADMIN' ? '/admin' : user ? '/matches/demo' : '/login'}
          className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            isAdminPage ? 'text-light-warning' : 'text-light-on-surface-muted'
          }`}
        >
          <StitchIcon
            name={user?.role === 'ADMIN' ? 'admin_panel_settings' : 'bolt'}
            className="h-5 w-5"
          />
          <span>{user?.role === 'ADMIN' ? 'Admin' : user ? user.name : 'Sign in'}</span>
        </Link>
      </nav>
    </div>
  );
}
