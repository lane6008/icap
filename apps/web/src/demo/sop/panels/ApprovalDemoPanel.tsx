import { ApprovalCenterPanel } from '../components/ApprovalCenter.js';
import { DemoShell } from '../components/Common.js';

export function ApprovalDemoPanel({ readOnly }: { readOnly?: boolean }) {
  return (
    <DemoShell
      title="SOP 演示：跨业务审批与会签中心"
      subtitle="对应表2 第9项与执行键演示（WP-10/11/12/13/14/15）。业务页提交的演示审批单汇聚在此，与上方正式会签工作台相互隔离"
      readOnly={readOnly}
    >
      <ApprovalCenterPanel readOnly={readOnly} />
    </DemoShell>
  );
}
