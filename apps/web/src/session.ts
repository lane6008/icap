// 会话与鉴权辅助：基于后端 /api/auth/*（HttpOnly icap_session cookie + csrfToken）。
import { useQuery } from '@tanstack/react-query';
import { clearTabAuthed, isTabAuthed, markTabAuthed } from './authFlag.js';
import { queryClient } from './queryClient.js';
import type { MenuMatrix } from './nav/permMatrix.js';

const API_BASE = (import.meta as unknown as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE ?? '/api';

export interface SessionUser {
  userId: number;
  username: string;
  displayName: string;
  roles: string[];
  mustChangePassword: boolean;
}

export interface MeResponse {
  user: SessionUser | null;
  /** 菜单可见性在线覆盖（null=未自定义，前端回落 nav/permMatrix 的代码默认）。 */
  permMenu?: MenuMatrix | null;
  /** 角色 → 登录跳转首页（服务端已含缺省补全；null=未登录）。 */
  homeRoutes?: Record<string, string> | null;
}

export async function apiLogin(
  username: string,
  password: string,
): Promise<{ user: SessionUser; csrfToken: string; homeRoutes: Record<string, string> | null }> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ username, password }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    user?: SessionUser;
    csrfToken?: string;
    homeRoutes?: Record<string, string> | null;
    code?: string;
    message?: string;
  };
  if (!res.ok) throw new Error(data.message || `登录失败（${res.status}）`);
  const user = data.user as SessionUser;
  const homeRoutes = data.homeRoutes ?? null;
  // 登录成功：标记本标签页已认证（刷新保留、关闭清空），并立即把 ['me'] 缓存置为该用户，
  // 避免 AppLayout 读到 /login 期缓存的 null（staleTime 内不重取）而把刚登录的用户弹回 /login。
  markTabAuthed();
  queryClient.setQueryData(['me'], { user, homeRoutes });
  return { user, csrfToken: (data.csrfToken as string) ?? '', homeRoutes };
}

export async function apiLogout(): Promise<void> {
  clearTabAuthed();
  await fetch(`${API_BASE}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => undefined);
}

export async function apiChangePassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = await fetch(`${API_BASE}/auth/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message || `改密失败（${res.status}）`);
  }
}

/**
 * 登录页自助密码找回（免登录端点）：只提交登录名；临时密码由后端经飞书私聊直发本人，
 * 前端与接口响应均不接触任何明文（未绑定飞书 / 账号不存在一律回同一句提示，不泄露账号状态）。
 */
export async function apiForgotPassword(username: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ username }),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(data.message || `提交失败（${res.status}）`);
  return data.message ?? '若该账号存在且已绑定飞书，临时密码已通过飞书私聊发送给您本人。';
}

/** 当前会话用户；undefined=加载中，null=未登录。 */
export function useSession() {
  const q = useQuery<MeResponse>({
    queryKey: ['me'],
    queryFn: async () => {
      // 未在本标签页显式登录过（新开 / 关闭后重开）：即便浏览器会话 cookie 仍在也视为未登录，
      // 并顺带清理服务端会话。同标签页刷新时 sessionStorage 保留，故不会走到这里 → 保持登录。
      if (!isTabAuthed()) {
        fetch(`${API_BASE}/auth/logout`, { method: 'POST', credentials: 'include', keepalive: true }).catch(() => undefined);
        return { user: null };
      }
      const res = await fetch(`${API_BASE}/auth/me`, { credentials: 'include' });
      const data = (await res.json().catch(() => ({ user: null }))) as MeResponse;
      if (!data.user) clearTabAuthed(); // 服务端已无会话（过期 / 被顶号），同步清标记
      return data;
    },
    retry: false,
    staleTime: 30_000,
  });
  return {
    user: q.data?.user ?? null,
    permMenu: q.data?.permMenu ?? null,
    homeRoutes: q.data?.homeRoutes ?? null,
    isLoading: q.isLoading,
    refetch: q.refetch,
  };
}
