'use client';

import { useEffect, useState } from 'react';
import { publicEnv } from '@/lib/env';

interface TeamFlagProps {
  teamName: string;
  logoUrl?: string | null;
  className?: string;
  fallbackClassName?: string;
}

function getTeamCode(teamName: string): string {
  const words = teamName.trim().split(/\s+/);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}${words[1]?.[1] ?? ''}`.toUpperCase();
  }
  return teamName.slice(0, 3).toUpperCase();
}

function resolveFlagUrl(teamName: string, logoUrl?: string | null): string | null {
  const trimmedLogo = logoUrl?.trim();
  if (trimmedLogo) {
    if (trimmedLogo.startsWith('/api/')) {
      return `${publicEnv.apiUrl}${trimmedLogo}`;
    }
    return trimmedLogo;
  }

  const trimmedTeam = teamName.trim();
  if (!trimmedTeam) {
    return null;
  }
  return `${publicEnv.apiUrl}/api/flags/${encodeURIComponent(trimmedTeam)}/image`;
}

export function TeamFlag({
  teamName,
  logoUrl,
  className = 'w-8 h-6 rounded',
  fallbackClassName = 'bg-light-surface-elevated text-light-on-surface-muted font-display text-[10px] font-bold',
}: TeamFlagProps) {
  const src = resolveFlagUrl(teamName, logoUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center ${className} ${fallbackClassName}`}
        aria-hidden="true"
      >
        {getTeamCode(teamName)}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={`${teamName} flag`}
      onError={() => setFailed(true)}
      className={`shrink-0 object-cover ${className}`}
    />
  );
}
