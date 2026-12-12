import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  // CSRF / 安全头由入口 Nginx + 后续 WP-02 中间件补全
  const port = Number(process.env.API_PORT ?? 3001);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`[icap-api] listening on :${port}`);
}

bootstrap().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('[icap-api] bootstrap failed', e);
  process.exit(1);
});
