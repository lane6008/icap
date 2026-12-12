import { z } from 'zod';

export const loginDto = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});
export const changePwdDto = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1),
});
export const resetDto = z.object({ userId: z.coerce.number().int().positive() });
