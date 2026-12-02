import cluster from 'cluster';
import os from 'os';
import { logger } from './utils/logger.js';

/**
 * Multi-Core Stateless Worker Load Balancer (`npm run start:cluster`)
 * Note: For Render Starter 512MB single-vCPU instances, `npm start` runs single-process
 * `src/server.js`. On multi-core hosts, start with `node src/cluster.js` and connect
 * `REDIS_URL` so rate limiters and distributed caches stay synchronized across all workers.
 */
const cpuCount = os.cpus().length || 1;
const requestedWorkers = parseInt(process.env.CLUSTER_WORKERS, 10) || Math.min(4, cpuCount);

if (cluster.isPrimary) {
  logger.info(
    `[DOERA Cluster] Primary PID ${process.pid} spawning ${requestedWorkers} worker processes (round-robin TCP load balancing)...`
  );

  for (let i = 0; i < requestedWorkers; i += 1) {
    cluster.fork();
  }

  let shuttingDown = false;

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) {
      logger.info(`[DOERA Cluster] Worker ${worker.process.pid} stopped cleanly.`);
      return;
    }
    logger.warn(
      `[DOERA Cluster] Worker ${worker.process.pid} exited (code=${code}, signal=${signal}). Respawning replacement worker in 1s...`
    );
    setTimeout(() => {
      if (!shuttingDown) cluster.fork();
    }, 1000).unref();
  });

  const shutdownAll = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`[DOERA Cluster] ${signal} received. Gracefully terminating workers...`);
    for (const worker of Object.values(cluster.workers || {})) {
      if (worker) worker.kill(signal);
    }
    setTimeout(() => process.exit(0), 10000).unref();
  };

  process.on('SIGTERM', () => shutdownAll('SIGTERM'));
  process.on('SIGINT', () => shutdownAll('SIGINT'));
} else {
  import('./server.js').catch((err) => {
    logger.error(`[DOERA Cluster] Worker ${process.pid} failed to boot:`, err);
    process.exit(1);
  });
}
