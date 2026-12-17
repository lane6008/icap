// BI 数据加载 hook：queryKey=['bi',path,sinceDays]，retry:false；错误文案与 DataPanel 同源（api.ts 已中文化 403/401）。
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '../api.js';

export function useBi<T = Record<string, unknown>>(path: string, sinceDays: number) {
  return useQuery({
    queryKey: ['bi', path, sinceDays],
    queryFn: () => apiGet<T>(path, { sinceDays }),
    retry: false,
    staleTime: 30_000,
  });
}
