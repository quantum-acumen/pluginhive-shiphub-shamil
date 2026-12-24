// Level 4 of the post-deploy verification (deploy/verification-levels.md):
// can we see what this run did, in all three signals?
//
//   node deploy/scripts/telemetry-check.mjs <logs|traces|metrics|all> \
//        --correlation-id <id> --since <epoch seconds> [--timeout <seconds>]
//
//   logs     a log line with this correlationId in every service's log group
//   traces   spans from every service in X-Ray traces annotated with
//            shiphub_correlation_id = <id>
//   metrics  this run's data points in CloudWatch (namespace ShipHub) since
//            --since: orders, labels, deliveries, webhooks, and `up` for
//            every service. Metrics carry no IDs (cardinality), so the
//            run is identified by its time window.
//
// Empty is a failure. Telemetry arrives late (Logs ~seconds, X-Ray ~30 s,
// EMF ~1-2 min after the 60 s scrape), so each check retries until it passes
// or --timeout runs out, then prints what is missing and exits 1.
// Uses the AWS CLI (already required by verify.sh); prints no secrets.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

export const LOG_GROUPS = ['/shiphub/api', '/shiphub/api-worker', '/shiphub/tracking-api',
    '/shiphub/tracking-worker', '/shiphub/carrier', '/shiphub/carrier-worker'];

// OTEL_SERVICE_NAME of each task = the X-Ray segment name = the metrics' `service`.
export const SERVICES = ['shiphub-api', 'shiphub-worker', 'shiphub-tracking',
    'shiphub-tracking-worker', 'shiphub-carrier', 'shiphub-carrier-worker'];

// What one journey (MOCK_EXPRESS, to DELIVERED) must leave in CloudWatch.
export const EXPECTED_METRICS = [
    { what: 'order created', name: 'shiphub_orders_created_total', stat: 'Sum', dims: { service: 'shiphub-api', outcome: 'created' } },
    { what: 'label purchased', name: 'shiphub_labels_purchased_total', stat: 'Sum', dims: { service: 'shiphub-api', carrier: 'MOCK_EXPRESS', outcome: 'purchased' } },
    { what: 'shipment delivered', name: 'shiphub_carrier_status_changes_total', stat: 'Sum', dims: { service: 'shiphub-carrier-worker', carrier: 'MOCK_EXPRESS', status: 'DELIVERED' } },
    { what: 'webhook sent by the carrier', name: 'shiphub_carrier_webhook_deliveries_total', stat: 'Sum', dims: { service: 'shiphub-carrier-worker', carrier: 'MOCK_EXPRESS', outcome: 'delivered' } },
    // A histogram reaches CloudWatch as a running total (the EMF exporter
    // turns counters into deltas, not histograms): its SampleCount stays at
    // 11 every minute after 11 webhooks. Only an increase in the window counts.
    { what: 'webhook processed by the api-worker', name: 'shiphub_webhook_processing_duration_seconds', stat: 'SampleCount', cumulative: true, dims: { service: 'shiphub-worker', carrier: 'MOCK_EXPRESS', outcome: 'success' } },
    ...SERVICES.map((service) => ({ what: `${service} reporting`, name: 'up', stat: 'Maximum', dims: { service } })),
];

// ---- pure checks (unit-tested: empty input must fail) ----------------------

/** Logs Insights rows [[{field,value}]] -> { group: lines }. @log is "<account>:<group>". */
export function linesPerLogGroup(rows = []) {
    const counts = {};
    for (const row of rows) {
        const f = Object.fromEntries(row.map((c) => [c.field, c.value]));
        const group = String(f['@log'] ?? '').split(':').pop();
        if (group) counts[group] = (counts[group] ?? 0) + Number(f.lines ?? 0);
    }
    return counts;
}

/** batch-get-traces Traces[] -> { service: segments }. */
export function segmentsPerService(traces = []) {
    const counts = {};
    for (const trace of traces) {
        for (const segment of trace.Segments ?? []) {
            let doc;
            try { doc = JSON.parse(segment.Document); } catch { continue; }
            // A worker's root segment is named after its operation
            // ("webhook.deliver", "shiphub-queue process"); the service that
            // sent it is in the resource metadata the awsxray exporter adds.
            const name = doc.metadata?.default?.['otel.resource.service.name'] ?? doc.name;
            if (name) counts[name] = (counts[name] ?? 0) + 1;
        }
    }
    return counts;
}

/**
 * get-metric-data MetricDataResults[] (Id m<i>) -> { what: total } for EXPECTED_METRICS.
 * Only points at or after `since` (epoch s) count; without Timestamps, all do.
 * Counters (deltas) are summed, `up` takes the maximum, and a running total
 * (cumulative) counts only its increases since the last point before `since`
 * (a drop is a restarted task: counting starts again from 0).
 */
export function totalsPerMetric(results = [], expected = EXPECTED_METRICS, since = -Infinity) {
    const totals = Object.fromEntries(expected.map((m) => [m.what, 0]));
    for (const r of results) {
        const m = expected[Number(String(r.Id).slice(1))];
        if (!m) continue;
        const points = (r.Values ?? []).map((v, i) => ({ v, t: r.Timestamps?.[i] ? Date.parse(r.Timestamps[i]) / 1000 : Infinity }))
            .sort((a, b) => a.t - b.t);
        const inWindow = points.filter((p) => p.t >= since);
        if (m.cumulative) {
            let previous = points.filter((p) => p.t < since).at(-1)?.v ?? 0;
            let increase = 0;
            for (const { v } of inWindow) { increase += v >= previous ? v - previous : v; previous = v; }
            totals[m.what] = increase;
        } else {
            totals[m.what] = inWindow.reduce((a, { v }) => (m.stat === 'Maximum' ? Math.max(a, v) : a + v), 0);
        }
    }
    return totals;
}

/** Names whose count is missing or 0. */
export const missing = (counts, names) => names.filter((n) => !(counts[n] > 0));

// ---- AWS calls -------------------------------------------------------------

function aws(...args) {
    try {
        return JSON.parse(execFileSync('aws', [...args, '--output', 'json'],
            { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }) || '{}');
    } catch (e) {
        // Only AWS's own message (e.g. "Log group '/shiphub/api' does not exist").
        const message = String(e.stderr ?? e.message).split('\n').find((l) => l.includes('error occurred')) ?? String(e.stderr ?? e.message).trim();
        throw new Error(`aws ${args.slice(0, 2).join(' ')}: ${message.replace(/^aws: \[ERROR\]: /, '').replace(/ \(Service: .*$/, '')}`);
    }
}

async function queryLogs(id, since) {
    const query = `filter correlationId = "${id}" | stats count(*) as lines by @log`;
    const { queryId } = aws('logs', 'start-query', '--log-group-names', ...LOG_GROUPS,
        '--start-time', String(since - 60), '--end-time', String(Math.floor(Date.now() / 1000) + 60), '--query-string', query);
    for (;;) {
        await sleep(2000);
        const r = aws('logs', 'get-query-results', '--query-id', queryId);
        if (!['Running', 'Scheduled'].includes(r.status)) return linesPerLogGroup(r.results);
    }
}

function queryTraces(id, since) {
    const { TraceSummaries = [] } = aws('xray', 'get-trace-summaries',
        '--start-time', String(since - 60), '--end-time', String(Math.floor(Date.now() / 1000) + 60),
        '--filter-expression', `annotation.shiphub_correlation_id = "${id}"`);
    const ids = [...new Set(TraceSummaries.map((t) => t.Id))];
    const traces = [];
    for (let i = 0; i < ids.length; i += 5) traces.push(...(aws('xray', 'batch-get-traces', '--trace-ids', ...ids.slice(i, i + 5)).Traces ?? []));
    return { traceCount: ids.length, perService: segmentsPerService(traces), firstTraceId: ids[0] };
}

function queryMetrics(since) {
    const queries = EXPECTED_METRICS.map((m, i) => ({
        Id: `m${i}`,
        MetricStat: {
            Metric: { Namespace: 'ShipHub', MetricName: m.name, Dimensions: Object.entries(m.dims).map(([Name, Value]) => ({ Name, Value })) },
            Period: 60,
            Stat: m.stat,
        },
    }));
    const iso = (s) => new Date(s * 1000).toISOString();
    // From 10 min before: a running total needs its last value before the window.
    const r = aws('cloudwatch', 'get-metric-data', '--metric-data-queries', JSON.stringify(queries),
        '--start-time', iso(since - 600), '--end-time', iso(Math.floor(Date.now() / 1000) + 60));
    // Points are per minute: the minute the run started in counts.
    return totalsPerMetric(r.MetricDataResults, EXPECTED_METRICS, since - 60);
}

// ---- checks with retries ------------------------------------------------------

async function untilComplete(label, timeoutSeconds, attempt) {
    const deadline = Date.now() + timeoutSeconds * 1000;
    for (let n = 1; ; n++) {
        const result = await attempt();
        if (!result.missing.length) return result;
        if (Date.now() > deadline) return result;
        console.log(`  ${label}: still missing ${result.missing.join(', ')} (try ${n}); waiting 15 s`);
        await sleep(15_000);
    }
}

const table = (counts, names, unit) => names.map((n) => `  ${n.padEnd(40)} ${String(counts[n] ?? 0).padStart(4)} ${unit}${counts[n] > 0 ? '' : '   <- missing'}`).join('\n');

export async function checkLogs(id, since, timeout) {
    const r = await untilComplete('logs', timeout, async () => {
        const counts = await queryLogs(id, since);
        return { counts, missing: missing(counts, LOG_GROUPS) };
    });
    console.log(`Log lines with correlationId ${id}, per log group:\n${table(r.counts, LOG_GROUPS, 'lines')}`);
    return r.missing.length ? `no log line for ${id} in ${r.missing.join(', ')}` : null;
}

export async function checkTraces(id, since, timeout) {
    let info = {};
    const r = await untilComplete('traces', timeout, async () => {
        info = queryTraces(id, since);
        return { counts: info.perService, missing: missing(info.perService, SERVICES) };
    });
    console.log(`X-Ray: ${info.traceCount} trace(s) with annotation.shiphub_correlation_id = "${id}"`
        + `${info.firstTraceId ? ` (e.g. ${info.firstTraceId})` : ''}; segments per service:\n${table(r.counts, SERVICES, 'segments')}`);
    return r.missing.length ? `no X-Ray segment from ${r.missing.join(', ')} for ${id}` : null;
}

export async function checkMetrics(since, timeout) {
    const names = EXPECTED_METRICS.map((m) => m.what);
    const r = await untilComplete('metrics', timeout, async () => {
        const counts = queryMetrics(since);
        return { counts, missing: missing(counts, names) };
    });
    console.log(`CloudWatch (namespace ShipHub) since ${new Date(since * 1000).toISOString()}:\n${table(r.counts, names, '')}`);
    return r.missing.length ? `no CloudWatch data point since ${new Date(since * 1000).toISOString()} for: ${r.missing.join(', ')}` : null;
}

// ---- CLI ------------------------------------------------------------------------

async function main(argv) {
    const [what = 'all', ...rest] = argv;
    const opt = (name, fallback) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : fallback; };
    const id = opt('correlation-id');
    const since = Number(opt('since'));
    const timeout = Number(opt('timeout', 240));
    if (!['logs', 'traces', 'metrics', 'all'].includes(what)) throw new Error(`unknown check ${what}`);
    if (what !== 'metrics' && !id) throw new Error('--correlation-id is required');
    if (!Number.isFinite(since) || since <= 0) throw new Error('--since <epoch seconds> is required');

    const checks = {
        logs: () => checkLogs(id, since, timeout),
        traces: () => checkTraces(id, since, timeout),
        metrics: () => checkMetrics(since, timeout),
    };
    for (const name of what === 'all' ? ['logs', 'traces', 'metrics'] : [what]) {
        console.log(`\n== telemetry: ${name}`);
        const failure = await checks[name]();
        if (failure) {
            console.log(`FAIL  ${name}: ${failure}`);
            process.exitCode = 1;
            return;
        }
        console.log(`PASS  ${name}`);
    }
}

if (import.meta.url === `file://${process.argv[1]}`) {
    main(process.argv.slice(2)).catch((e) => {
        console.log(`FAIL  ${e.message.split('\n')[0]}`);
        process.exitCode = 1;
    });
}
