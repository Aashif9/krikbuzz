function normalizeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function resolveWsUrl(rawWsUrl: string | undefined, apiUrl: string): string {
  const candidate = rawWsUrl?.trim()
    ? normalizeUrl(rawWsUrl)
    : apiUrl.replace(/^http(s?):\/\//i, 'ws$1://');

  return candidate.replace(/^http(s?):\/\//i, 'ws$1://');
}

const apiUrl = normalizeUrl(
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
);

export const publicEnv = {
  apiUrl,
  wsUrl: resolveWsUrl(process.env.NEXT_PUBLIC_WS_URL, apiUrl),
} as const;
