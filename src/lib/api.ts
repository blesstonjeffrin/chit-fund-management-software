export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const devHeaders: Record<string, string> = import.meta.env.DEV ? { 'X-Dev-Preview': '1' } : {};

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
      if (import.meta.env.DEV && res.status >= 500) {
        const { getDevPreviewFallbackResponse } = await import('./devPreviewFallback');
        const fallback = getDevPreviewFallbackResponse<T>(path, method);
        if (fallback !== null) return fallback;
      }
      throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
    }
    return data as T;
  } catch (err) {
    if (import.meta.env.DEV && !(err instanceof ApiError)) {
      const { getDevPreviewFallbackResponse } = await import('./devPreviewFallback');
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
