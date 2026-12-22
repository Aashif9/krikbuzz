import type { Metadata } from 'next';
import { AppShell } from '@/components/AppShell';
import { AuthProvider } from '@/hooks/useAuth';
import './globals.css';

export const metadata: Metadata = {
  title: 'Krikbuzz Live — Cricket Match Centre',
  description:
    'Real-time cricket match centre with live ball feed, over predictions, leaderboard, moderated fan chat, and AI match insights.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="bg-light-surface font-body text-light-on-surface antialiased">
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
      </body>
    </html>
  );
}
