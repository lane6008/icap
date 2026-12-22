// 撞单全局查重前置拦截（WP-06 / M6-05、M6-02）。
// 归属唯一权威源为 ownership：客户/询盘已有他人私海活跃归属时，非主管不得抢占或并入他人私海（对齐三道关"禁并入他人私海"纪律）。
import type { Sea } from './rules.js';

export interface CollisionContext {
  existingOwnerPersonId: number | null; // ownership 现归属（NULL=公海/无）
  existingSea: Sea;
  requesterPersonId: number; // 拟分派/认领人
  isSupervisor: boolean; // 是否在可见范围内具改派权（上级/经理）
}

export type CollisionDecision =
  | { allowed: true; action: 'new' | 'take_public' | 'keep_self' | 'reassign_by_supervisor' }
  | { allowed: false; code: 'collision'; conflictOwnerPersonId: number; message: string };

/**
 * 撞单判定：
 * - 无归属或公海 → 可认领/新建（new / take_public）；
 * - 归属为本人 → keep_self（幂等，不报冲突）；
 * - 归属他人且私海：主管可 reassign_by_supervisor（走改派留痕），否则 collision 拒绝。
 */
export function detectCollision(ctx: CollisionContext): CollisionDecision {
  if (ctx.existingOwnerPersonId == null || ctx.existingSea === 'public') {
    return { allowed: true, action: ctx.existingOwnerPersonId == null ? 'new' : 'take_public' };
  }
  if (ctx.existingOwnerPersonId === ctx.requesterPersonId) {
    return { allowed: true, action: 'keep_self' };
  }
  if (ctx.isSupervisor) {
    return { allowed: true, action: 'reassign_by_supervisor' };
  }
  return {
    allowed: false,
    code: 'collision',
    conflictOwnerPersonId: ctx.existingOwnerPersonId,
    message: `该客户已归属他人私海（owner=${ctx.existingOwnerPersonId}），禁止撞单抢占或并入他人私海`,
  };
}
