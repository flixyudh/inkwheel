import { useMutation, useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { ApiFail, get, post } from './api.js';
import { queryClient } from './query.js';
import { useUi } from '../stores/ui.js';

/** GET with caching; the key is the path. */
export function useApi<T>(path: string | null, opts: Partial<UseQueryOptions<T>> = {}) {
  return useQuery<T>({ queryKey: [path], queryFn: () => get<T>(path!), enabled: !!path, ...opts });
}

/** POST that refreshes the given paths afterwards and shows the error as a toast. */
export function useAction<B, R = unknown>(path: string | ((b: B) => string), refresh: string[] = [], idempotent = true) {
  return useMutation<R, unknown, B>({
    mutationFn: (b: B) => post<R>(typeof path === 'string' ? path : path(b), b ?? {}, idempotent),
    onSuccess: () => {
      for (const p of refresh) void queryClient.invalidateQueries({ queryKey: [p] });
    },
    onError: (e) => useUi.getState().toast({ text: e instanceof ApiFail ? e.message : 'Something went wrong. Try again.' }),
  });
}

export function refresh(...paths: string[]): void {
  for (const p of paths) void queryClient.invalidateQueries({ queryKey: [p] });
}
