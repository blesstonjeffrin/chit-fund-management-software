import { getDevPreviewFallbackResponse } from './devPreviewFallback';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let previewModeActive = false;

export function setApiPreviewMode(enabled: boolean): void {
  previewModeActive = enabled;
}

export function isApiPreviewMode(): boolean {
  return previewModeActive;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();

  // In production, preview mode is a strictly isolated read-only sample demo:
  // never query live backend endpoints or expose real records / writes.
  if (previewModeActive && !import.meta.env.DEV) {
    if (method !== 'GET') {
      throw new ApiError(
        'Read-only preview mode: Sign in with administrator credentials to save or modify records.',
        403,
      );
    }
    const sample = getDevPreviewFallbackResponse<T>(path, method);
    if (sample !== null) return sample;
    throw new ApiError('Preview sample data is not available for this action.', 403);
  }

  const devHeaders: Record<string, string> =
    import.meta.env.DEV && previewModeActive ? { 'X-Dev-Preview': '1' } : {};

  try {
    const res = await fetch(path, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...devHeaders,
        ...(options.headers || {}),
      },
      ...options,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (import.meta.env.DEV && previewModeActive && res.status >= 500) {
        const fallback = getDevPreviewFallbackResponse<T>(path, method);
        if (fallback !== null) return fallback;
      }
      throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
    }
    return data as T;
  } catch (err) {
    if (import.meta.env.DEV && previewModeActive && !(err instanceof ApiError)) {
      const fallback = getDevPreviewFallbackResponse<T>(path, method);
      if (fallback !== null) return fallback;
    }
    throw err;
  }
}

export const api = {
  get: <T>(path: string) => apiRequest<T>(path, { method: 'GET' }),
  post: <T>(path: string, body?: unknown) =>
    apiRequest<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    apiRequest<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    apiRequest<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => apiRequest<T>(path, { method: 'DELETE' }),
};
