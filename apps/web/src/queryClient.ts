// 集中式 React Query 实例：单独成模块，便于非组件代码（如 api.ts 的 401 兜底）也能清缓存，
// 且避免与 main.tsx 形成循环依赖。
import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient();
