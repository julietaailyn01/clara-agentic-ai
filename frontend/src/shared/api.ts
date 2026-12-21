import { createContext, useContext } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
export type Session = {
  token: string;
  project: string;
  language: 'en' | 'es';
  setProject: (id: string) => void;
  setToken: (value: string) => void;
  setLanguage: (value: 'en' | 'es') => void;
};
export const SessionContext = createContext<Session | null>(null);
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('Session unavailable');
  return value;
}
export async function request<T>(
  token: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/' + path, {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const data: unknown = await response.json();
  if (!response.ok)
    throw new Error(
      typeof data === 'object' && data !== null && 'error' in data
        ? String(data.error)
        : `Request failed (${response.status})`,
    );
  return data as T;
}
export const scoped = (project: string, kind = '') =>
  `workspaces/${encodeURIComponent(project)}${kind ? '/' + kind : ''}`;
export function useApi<T>(path: string, enabled = true, poll?: number) {
  const { token } = useSession();
  return useQuery({
    queryKey: ['api', token, path],
    queryFn: ({ signal }) => request<T>(token, path, undefined, signal),
    enabled: enabled && !!token,
    refetchInterval: poll ?? false,
    retry: false,
  });
}
export function useWrite() {
  const { token } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      request<unknown>(token, path, body),
    onSuccess: () => client.invalidateQueries({ queryKey: ['api', token] }),
  });
}
export function useT() {
  const { language } = useSession();
  return (english: string, spanish: string) => (language === 'es' ? spanish : english);
}
