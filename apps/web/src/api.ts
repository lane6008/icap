// 通用后端 API 客户端：基于 HttpOnly icap_session cookie（credentials: 'include'）。
// CSRF 中间件当前未强制（见后端 main.ts 注释），故只需携带 cookie；POST 自动带 JSON 头。
import { queryClient } from './queryClient.js';
import { clearTabAuthed } from './authFlag.js';

const API_BASE = (import.meta as unknown as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE ?? '/api';

// 401 兜底：业务调用发现会话失效/未认证时，清缓存 + 触发跳转（由 App 注册为路由级 navigate）。
// 注：/auth/me 、/auth/login 等走 session.ts 的裸 fetch，不经此处，故"未登录"的正常态不会误触发跳转。
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}
function handleUnauthorized(): void {
  clearTabAuthed();
  queryClient.clear();
  if (onUnauthorized) onUnauthorized();
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** 拼接查询串，忽略空值。 */
export function buildPath(path: string, query?: Record<string, string | number | undefined | null>): string {
  if (!query) return `${API_BASE}${path}`;
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && String(v) !== '') usp.set(k, String(v));
  }
  const qs = usp.toString();
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

/** NestJS 默认英文异常名 → 中文（后端未给 message 时兼底，避免界面直出 "Not Found"）。 */
const HTTP_ERROR_LABELS: Record<string, string> = {
  'Not Found': '请求的资源不存在',
  Unauthorized: '未登录或会话已失效',
  Forbidden: '无权访问该功能',
  Conflict: '操作冲突（状态不允许）',
  'Bad Request': '请求参数不合法',
  'Internal Server Error': '服务器内部错误',
  'Unprocessable Entity': '数据校验未通过',
};

async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (res.status === 401) handleUnauthorized();
    const d = (data ?? {}) as { message?: string | string[]; code?: string; error?: string | { message?: string } };
    // 优先级：后端中文 message > error.message > error（英文异常名转中文）> code > 通用文案
    const errNested = d.error && typeof d.error === 'object' ? d.error.message : undefined;
    const errFlat = typeof d.error === 'string' ? HTTP_ERROR_LABELS[d.error] ?? d.error : undefined;
    const msg = (Array.isArray(d.message) ? d.message.join('；') : d.message) ?? errNested ?? errFlat ?? d.code ?? `请求失败（HTTP ${res.status}）`;
    throw new ApiError(res.status, msg, d.code);
  }
  return data as T;
}

export const apiGet = <T = unknown>(path: string, query?: Record<string, string | number | undefined | null>) =>
  request<T>('GET', buildPath(path, query));

export const apiPost = <T = unknown>(path: string, body: unknown = {}) => request<T>('POST', buildPath(path), body);

export const apiPut = <T = unknown>(path: string, body: unknown = {}) => request<T>('PUT', buildPath(path), body);

export const apiPatch = <T = unknown>(path: string, body: unknown = {}) => request<T>('PATCH', buildPath(path), body);

export const apiDelete = <T = unknown>(path: string, query?: Record<string, string | number | undefined | null>) =>
  request<T>('DELETE', buildPath(path, query));
