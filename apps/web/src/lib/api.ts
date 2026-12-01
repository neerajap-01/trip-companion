import type { SyncRequest, SyncResponse } from '@trek/core';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(path: string, key: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, { ...init, signal: controller.signal, headers: { Authorization: `Bearer ${key}`, ...init.headers } });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(res.status, body?.error ?? `Request failed (${res.status})`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  access: (trip: string, key: string) => call<{ ok: true }>(`/api/trips/${trip}/access`, key),
  create: (trip: string, key: string, creatorKey: string) =>
    call<{ ok: true; created: boolean }>(`/api/trips/${trip}/create`, key, { method: 'POST', headers: { 'X-Creator-Key': creatorKey } }),
  sync: (trip: string, key: string, body: SyncRequest) =>
    call<SyncResponse>(`/api/trips/${trip}/sync`, key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 45_000),
};

export const wsUrl = (trip: string) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/trips/${trip}/ws`;
