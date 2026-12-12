// 每标签页登录标记：sessionStorage 在同一标签页刷新时保留、标签页关闭后清空。
// 用它把"已登录"限定为"本标签页显式登录过"，从而：刷新不掉线，关闭后重开必须重新登录。
const KEY = 'icap_tab_authed';

export function isTabAuthed(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function markTabAuthed(): void {
  try {
    sessionStorage.setItem(KEY, '1');
  } catch {
    /* sessionStorage 不可用（隐私模式等）时忽略 */
  }
}

export function clearTabAuthed(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
