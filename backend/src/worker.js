import 'dotenv/config';
import { connectDB, disconnectDB, ensureDatabaseIndexes } from './config/database.js';
import { getRedisClient, disconnectRedis } from './config/redis.js';
import proactiveEngine from './services/proactiveEngine.js';
import taskQueue from './queue/taskQueue.js';
import monitoringService from './services/monitoringService.js';
import { destroyHttpPools } from './utils/resilience.js';
import { logger, setLoggerErrorHook } from './utils/logger.js';

setLoggerErrorHook((msg) => {
  if (typeof msg === 'string' && msg.startsWith('Unhandled error at ')) return;
  monitoringService.recordError({
    source: 'worker_logger',
    statusCode: 500,
    message: msg,
  });
});

/**
 * DOERA AI Dedicated Background Worker Process
 * Executes background task queues, proactive checks (with distributed leader lock),
 * and scheduled maintenance independently from HTTP request/SSE worker threads.
 */
async function startWorker() {
  logger.info(`[DOERA Worker] Booting background worker (pid=${process.pid})...`);

  try {
    await connectDB();
    await ensureDatabaseIndexes();
  } catch (err) {
    logger.warn(`[DOERA Worker] MongoDB init warning: ${err.message}`);
  }

  try {
    getRedisClient();
  } catch (err) {
    logger.warn(`[DOERA Worker] Redis init notice: ${err.message}`);
  }

  proactiveEngine.start();
  logger.info('[DOERA Worker] Background queue & proactive engine active.');

  let isShuttingDown = false;
  const shutdown = async (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info(`[DOERA Worker] Received ${signal}. Draining background jobs...`);

    try {
      proactiveEngine.stop();
    } catch (_) {}

    try {
      await taskQueue.drain(8000);
    } catch (_) {}

    monitoringService.shutdown();
    destroyHttpPools();
    await disconnectRedis();
    await disconnectDB();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (process.env.NODE_ENV !== 'test') {
  startWorker().catch((err) => {
    logger.error('[DOERA Worker] Fatal startup failure:', err);
    process.exit(1);
  });
}

export { startWorker };
export default { startWorker };
