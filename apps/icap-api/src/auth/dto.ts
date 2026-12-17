import { z } from 'zod';

export const loginDto = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});
export const changePwdDto = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1),
});
/** 本人自助改登录名：须校验当前口令；登录名 3–32 位，仅字母 / 数字 / 点 / 下划线 / 连字符（登录按精确匹配）。 */
export const changeUsernameDto = z.object({
  currentPassword: z.string().min(1).max(256),
  newUsername: z
    .string()
    .trim()
    .min(3, '登录名至少 3 位')
    .max(32, '登录名最多 32 位')
    .regex(/^[A-Za-z0-9._-]+$/, '登录名仅可含字母、数字、点、下划线与连字符'),
});
/** 登录页自助密码找回（免登录）：只收登录名；临时密码经飞书私聊直发本人，绝不回传明文。 */
export const forgotPwdDto = z.object({ username: z.string().trim().min(1).max(64) });
export const resetDto = z.object({ userId: z.coerce.number().int().positive() });
