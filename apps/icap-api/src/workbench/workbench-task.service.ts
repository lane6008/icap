// 工作台任务定义服务（M9 系统设置可维护 / 供 M1 三视角工作台读取）。
// 配置驱动「哪些业务需在工作台被审批 / 操作、由哪些角色处理、处理后跳去哪做啥」，
// 避免把队列类型 / 展示名 / 处理角色硬编码在 workbench.service。写操作仅 setting:edit（system_admin）。
// handler_roles 表单以逗号/空格分隔文本录入，落库为 text[]；读取按登录角色求交集命中。
import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { appPool } from '@icap/db';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const CATEGORIES = ['approval', 'operation'];
const SOURCE_KINDS = ['approval_node', 'review_queue'];

export interface TaskInput {
  taskCode?: string;
  taskName?: string;
  category?: string;
  sourceKind?: string;
  sourceRef?: string;
  handlerRoles?: string[] | string;
  targetRoute?: string;
  actionKey?: string;
  actionLabel?: string;
  enabled?: boolean;
  sortOrder?: number;
  note?: string;
}

/** handler_roles 兼容数组与「a,b c」文本，规整为去重字符串数组。 */
function normRoles(v: string[] | string | undefined | null): string[] {
  const arr = Array.isArray(v) ? v : String(v ?? '').split(/[,，\s]+/);
  return [...new Set(arr.map((s) => s.trim()).filter(Boolean))];
}

@Injectable()
export class WorkbenchTaskService {
  /** 维护页列表：含停用项，按顺序返回。 */
  async listAll(): Promise<Record<string, unknown>[]> {
    const { rows } = await appPool.query(
      `SELECT id, task_code, task_name, category, source_kind, source_ref, handler_roles,
              target_route, action_key, action_label, enabled, sort_order, note, updated_at
         FROM workbench_task_config
        WHERE org_id=$1 AND deleted_at IS NULL
        ORDER BY sort_order, id`,
      [ORG_ID],
    );
    return rows;
  }

  /** 管理工作台读取：启用项 ∩（system_admin 兜底全取 或 handler_roles 与角色有交集）。 */
  async loadForRoles(roles: string[]): Promise<Record<string, unknown>[]> {
    const isAdmin = roles.includes('system_admin');
    const { rows } = await appPool.query(
      `SELECT task_code, task_name, category, source_kind, source_ref, handler_roles,
              target_route, action_key, action_label, sort_order
         FROM workbench_task_config
        WHERE org_id=$1 AND deleted_at IS NULL AND enabled
          AND ($2::boolean OR handler_roles && $3::text[])
        ORDER BY sort_order, id`,
      [ORG_ID, isAdmin, roles],
    );
    return rows;
  }

  private validate(input: TaskInput, _requireCode: boolean): void {
    if (!input.taskName?.trim()) throw new BadRequestException('业务名称必填');
    if (!CATEGORIES.includes(String(input.category))) throw new BadRequestException('请选择正确的业务类别（审批或操作）');
    if (!SOURCE_KINDS.includes(String(input.sourceKind))) throw new BadRequestException('请选择正确的数据来源（审批节点或人工队列）');
    if (!input.sourceRef?.trim()) throw new BadRequestException('请选择来源取值（对应的审批节点或队列事项）');
    if (input.sourceKind === 'approval_node' && !['supervisor', 'countersign'].includes(String(input.sourceRef)))
      throw new BadRequestException('审批节点的来源取值仅支持「上级审批」或「职能会签」，请重新选择');
  }

  async create(input: TaskInput): Promise<Record<string, unknown>> {
    this.validate(input, true);
    // 业务编码作为库内唯一锚点由系统自动生成，界面不再要求用户手填英文码
    const code = input.taskCode?.trim() || `wtc_${input.sourceKind === 'review_queue' ? 'q' : 'n'}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const { rows } = await appPool.query(
      `INSERT INTO workbench_task_config
         (org_id, task_code, task_name, category, source_kind, source_ref, handler_roles,
          target_route, action_key, action_label, enabled, sort_order, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8,$9,$10,$11,$12,$13)
       RETURNING id, task_code, task_name, category, source_kind, source_ref, handler_roles,
                 target_route, action_key, action_label, enabled, sort_order, note`,
      [
        ORG_ID,
        code,
        input.taskName!.trim(),
        input.category,
        input.sourceKind,
        input.sourceRef!.trim(),
        normRoles(input.handlerRoles),
        input.targetRoute?.trim() ?? null,
        input.actionKey?.trim() ?? null,
        input.actionLabel?.trim() ?? null,
        input.enabled ?? true,
        Number(input.sortOrder ?? 0),
        input.note ?? null,
      ],
    );
    return rows[0]!;
  }

  async update(id: number, input: TaskInput): Promise<Record<string, unknown>> {
    const { rows: exist } = await appPool.query(`SELECT id FROM workbench_task_config WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (!exist.length) throw new NotFoundException(`任务定义 ${id} 不存在`);
    this.validate(input, false);
    const { rows } = await appPool.query(
      `UPDATE workbench_task_config
          SET task_name=$3, category=$4, source_kind=$5, source_ref=$6, handler_roles=$7::text[],
              target_route=$8, action_key=$9, action_label=$10, enabled=$11, sort_order=$12, note=$13
        WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL
        RETURNING id, task_code, task_name, category, source_kind, source_ref, handler_roles,
                  target_route, action_key, action_label, enabled, sort_order, note`,
      [
        ORG_ID,
        id,
        input.taskName!.trim(),
        input.category,
        input.sourceKind,
        input.sourceRef!.trim(),
        normRoles(input.handlerRoles),
        input.targetRoute?.trim() ?? null,
        input.actionKey?.trim() ?? null,
        input.actionLabel?.trim() ?? null,
        input.enabled ?? true,
        Number(input.sortOrder ?? 0),
        input.note ?? null,
      ],
    );
    return rows[0]!;
  }

  /** 软删除（保留历史，维护页不再显示，管理工作台不再读取）。 */
  async remove(id: number): Promise<{ id: number; removed: boolean }> {
    const { rowCount } = await appPool.query(`UPDATE workbench_task_config SET deleted_at=now() WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [
      ORG_ID,
      id,
    ]);
    if (!rowCount) throw new NotFoundException(`任务定义 ${id} 不存在`);
    return { id, removed: true };
  }
}
