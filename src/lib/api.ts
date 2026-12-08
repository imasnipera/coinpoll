import type { AuthUser, SavedAccountSummary } from '../types/coinpoll';

let sessionTokenInMemory: string | null = null;
const inMemoryAccounts = new Map<number, { token: string; user: AuthUser }>();

export function setSessionToken(token: string | null) {
  sessionTokenInMemory = token;
}

export function getSessionToken(): string | null {
  return sessionTokenInMemory;
}

export function rememberSessionInMemory(user: AuthUser, token: string) {
  inMemoryAccounts.set(user.id, { token, user });
}

export function updateInMemoryUser(user: AuthUser) {
  const existing = inMemoryAccounts.get(user.id);
  if (existing) {
    inMemoryAccounts.set(user.id, { token: existing.token, user });
  }
}

export function removeSessionInMemory(userId?: number) {
  if (typeof userId === 'number') {
    inMemoryAccounts.delete(userId);
  } else {
    inMemoryAccounts.clear();
  }
}

export function getInMemoryTokenForUser(userId: number): string | null {
  return inMemoryAccounts.get(userId)?.token ?? null;
}

export function getInMemorySavedAccounts(activeUserId?: number): SavedAccountSummary[] {
  return Array.from(inMemoryAccounts.values()).map(({ user }) => ({
    id: user.id,
    username: user.username,
    role: user.role,
    emailVerified: user.emailVerified,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    availableBalance: user.wallet.availableBalance,
    isCurrent: user.id === activeUserId,
  }));
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'CoinPoll',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (sessionTokenInMemory && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${sessionTokenInMemory}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      data?.error || `Request failed (${res.status})`,
      res.status,
      data?.code,
    );
  }
  return data as T;
}
