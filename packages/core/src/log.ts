import pino from 'pino';
import { env } from './env.js';

export const log = pino({
  level: env.logLevel,
  base: { svc: process.env.SERVICE_NAME ?? 'inkwheel' },
  // Server logs never contain message contents or emails (Privacy spec: Logging).
  redact: { paths: ['req.headers.authorization', 'req.headers.cookie', '*.email', '*.body', '*.parentEmail', '*.password'], remove: true },
});
