import { Counter, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';
import type { MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { routePath } from 'hono/route';

/** Buckets cover multi-minute turn handlers. Longer requests land in +Inf. */
export const HTTP_REQUEST_DURATION_BUCKETS_SECONDS = [0.01, 0.05, 0.1, 0.2, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300];

const HTTP_METRIC_LABEL_NAMES = ['method', 'status', 'ok', 'route'] as const;

export interface HttpMetrics {
  middleware: MiddlewareHandler;
  handler: MiddlewareHandler;
  registry: Registry;
}

/** Extra Prometheus text appended to `GET /metrics`. Read on each scrape. */
let metricsScrapeAppendix: (() => Promise<string>) | undefined;
let metricsScrapeOnError: ((error: unknown) => void) | undefined;

/** OpenTelemetry SDK meters (Daytona, Redis) are not @prometheus-io/client metrics, so their Prometheus text is appended here. */
export function setMetricsScrapeAppendix(options: {
  scrape: () => Promise<string>;
  onError: (error: unknown) => void;
}): void {
  metricsScrapeAppendix = options.scrape;
  metricsScrapeOnError = options.onError;
}

/** A failed SDK appendix must not hide the @prometheus-io/client series. */
async function readMetricsScrapeAppendix(): Promise<string> {
  if (metricsScrapeAppendix === undefined) {
    return '';
  }
  try {
    return await metricsScrapeAppendix();
  } catch (error) {
    metricsScrapeOnError?.(error);
    return '';
  }
}

/** Inbound HTTP series plus the registry later operation metrics share. */
export function createHttpMetrics(): HttpMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const requestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duration of HTTP requests in seconds',
    labelNames: HTTP_METRIC_LABEL_NAMES,
    buckets: HTTP_REQUEST_DURATION_BUCKETS_SECONDS,
    registers: [registry],
  });
  const requestsTotal = new Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests',
    labelNames: HTTP_METRIC_LABEL_NAMES,
    registers: [registry],
  });

  const middleware = createMiddleware(async (c, next) => {
    const endTimer = requestDuration.startTimer();
    try {
      await next();
    } finally {
      const labels = {
        method: c.req.method,
        route: routePath(c),
        status: c.res.status.toString(),
        ok: String(c.res.ok),
      };
      endTimer(labels);
      requestsTotal.inc(labels);
    }
  });

  const handler: MiddlewareHandler = async c => {
    const body = await registry.metrics();
    const extra = await readMetricsScrapeAppendix();
    return c.text(extra.length === 0 ? body : `${body}${extra}`);
  };
  return { middleware, handler, registry };
}
