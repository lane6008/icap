// agent-core 运行底座入口（Qoder Agent SDK TS）。
// WP-01 阶段仅提供最小 HTTP 探针；Agent 编排/工具注册/RAG 检索随 WP-12A/12/11 接入。
import { createServer } from 'node:http';
import { AgentRunContext } from './hooks.js';
import { authorizeAction } from './guardrails.js';

const port = Number(process.env.AGENT_CORE_PORT ?? 3002);
const server = createServer((req, res) => {
  if (req.url === '/health') {
    // 自检：三态授权与审计链路可用
    const ctx = new AgentRunContext();
    const r = authorizeAction({ tool: 'noop', args: {} }, []);
    ctx.recordDecision({ tool: 'noop', args: {} }, r.decision, r.reason);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', traceId: ctx.traceId, events: ctx.drain().length }));
    return;
  }
  res.writeHead(404);
  res.end();
});

server.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`[agent-core] listening on :${port}`);
});
