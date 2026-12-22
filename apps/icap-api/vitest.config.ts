// 全部 api 套件共享同一个真实库（ICAP_pg）：文件级并行会让并发套件互踩同一批实表——
// 典型如 assign 套件对 assign_profile/assign_rule 的「快照→清空→还原」隔离窗口，
// 与 identity 套件对 assign_profile 的联表回读撞车（读写窗口交错导致断言随机失败）。
// 这里关闭文件级并行，按文件串行执行，保证结果确定（单文件内仍正常跑完全部用例）。
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fileParallelism: false,
  },
});
