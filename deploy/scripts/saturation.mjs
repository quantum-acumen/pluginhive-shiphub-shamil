#!/usr/bin/env node
// Day 43: saturation of every part in the busiest minute of a load test.
//   node deploy/scripts/saturation.mjs --from <epoch s> --to <epoch s> --alb <LoadBalancerFullName>
// Uses the AWS CLI (already logged in): CloudWatch get-metric-data, read-only.
// The busiest minute is the one with the most ALB requests in the window.
import { execFileSync } from 'node:child_process';

const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
};
const from = Number(arg('from'));
const to = Number(arg('to'));
const alb = arg('alb');
const cluster = arg('cluster', 'shiphub');
const db = arg('db', 'shiphub');
const queues = arg('queues', 'shiphub-queue,tracking-result-queue').split(',');
const services = ['api', 'api-worker', 'tracking-api', 'tracking-worker', 'carrier', 'carrier-worker'];
if (!from || !to || !alb) {
    console.error('usage: saturation.mjs --from <epoch s> --to <epoch s> --alb <LoadBalancerFullName>');
    process.exit(2);
}

function metricData(queries, start, end) {
    const out = execFileSync('aws', ['cloudwatch', 'get-metric-data',
        '--start-time', new Date(start * 1000).toISOString(),
        '--end-time', new Date(end * 1000).toISOString(),
        '--scan-by', 'TimestampAscending',
        '--metric-data-queries', JSON.stringify(queries), '--output', 'json'], { encoding: 'utf8' });
    return Object.fromEntries(JSON.parse(out).MetricDataResults.map((r) => [r.Id,
        r.Timestamps.map((t, i) => [Date.parse(t) / 1000, r.Values[i]])]));
}

const q = (id, namespace, name, dims, stat, period = 60) => ({
    Id: id, ReturnData: true,
    MetricStat: {
        Metric: { Namespace: namespace, MetricName: name, Dimensions: Object.entries(dims).map(([Name, Value]) => ({ Name, Value })) },
        Period: period, Stat: stat,
    },
});

// 1. The busiest minute by ALB requests.
const start = Math.floor(from / 60) * 60;
const end = Math.ceil(to / 60) * 60;
const reqs = metricData([q('r', 'AWS/ApplicationELB', 'RequestCount', { LoadBalancer: alb }, 'Sum')], start, end).r ?? [];
if (!reqs.length) {
    console.log('FAIL: no ALB requests in the window (metrics arrive 1–2 minutes late: try again shortly)');
    process.exit(1);
}
const [busiest, count] = reqs.reduce((a, b) => (b[1] > a[1] ? b : a));
const minute = new Date(busiest * 1000).toISOString().slice(11, 16);

// 2. Every part in that minute.
const parts = [
    q('alb_p95', 'AWS/ApplicationELB', 'TargetResponseTime', { LoadBalancer: alb }, 'p95'),
    q('alb_p99', 'AWS/ApplicationELB', 'TargetResponseTime', { LoadBalancer: alb }, 'p99'),
    q('alb_5xx', 'AWS/ApplicationELB', 'HTTPCode_Target_5XX_Count', { LoadBalancer: alb }, 'Sum'),
    q('alb_4xx', 'AWS/ApplicationELB', 'HTTPCode_Target_4XX_Count', { LoadBalancer: alb }, 'Sum'),
    ...services.flatMap((s, i) => [
        q(`cpu${i}`, 'AWS/ECS', 'CPUUtilization', { ClusterName: cluster, ServiceName: s }, 'Maximum'),
        q(`mem${i}`, 'AWS/ECS', 'MemoryUtilization', { ClusterName: cluster, ServiceName: s }, 'Maximum'),
    ]),
    q('db_cpu', 'AWS/RDS', 'CPUUtilization', { DBInstanceIdentifier: db }, 'Maximum'),
    q('db_conn', 'AWS/RDS', 'DatabaseConnections', { DBInstanceIdentifier: db }, 'Maximum'),
    q('db_mem', 'AWS/RDS', 'FreeableMemory', { DBInstanceIdentifier: db }, 'Minimum'),
    q('db_wlat', 'AWS/RDS', 'WriteLatency', { DBInstanceIdentifier: db }, 'Maximum'),
    q('db_rlat', 'AWS/RDS', 'ReadLatency', { DBInstanceIdentifier: db }, 'Maximum'),
    q('db_credit', 'AWS/RDS', 'CPUCreditBalance', { DBInstanceIdentifier: db }, 'Minimum'),
    ...queues.flatMap((name, i) => [
        q(`qd${i}`, 'AWS/SQS', 'ApproximateNumberOfMessagesVisible', { QueueName: name }, 'Maximum'),
        q(`qa${i}`, 'AWS/SQS', 'ApproximateAgeOfOldestMessage', { QueueName: name }, 'Maximum'),
    ]),
];
const values = metricData(parts, busiest, busiest + 60);
const v = (id) => values[id]?.[0]?.[1];
const fmt = (x, unit = '', digits = 1) => (x === undefined ? 'no data' : `${x.toFixed(digits)}${unit}`);

const lines = [
    `Busiest minute ${minute}Z: ${count} ALB requests (${(count / 60).toFixed(2)}/s), window ${new Date(start * 1000).toISOString().slice(11, 16)}–${new Date(end * 1000).toISOString().slice(11, 16)}Z`,
    `  ALB (api)          target p95 ${fmt(v('alb_p95') * 1000, ' ms', 0)}, p99 ${fmt(v('alb_p99') * 1000, ' ms', 0)}, 5xx ${fmt(v('alb_5xx') ?? 0, '', 0)}, 4xx ${fmt(v('alb_4xx') ?? 0, '', 0)}`,
    ...services.map((s, i) => `  ${s.padEnd(18)} CPU ${fmt(v(`cpu${i}`), '%')} (max), memory ${fmt(v(`mem${i}`), '%')} (max)`),
    `  RDS ${db.padEnd(14)} CPU ${fmt(v('db_cpu'), '%')}, connections ${fmt(v('db_conn'), '', 0)}, free memory ${fmt(v('db_mem') / 2 ** 20, ' MiB', 0)}, `
        + `read ${fmt(v('db_rlat') * 1000, ' ms', 2)} / write ${fmt(v('db_wlat') * 1000, ' ms', 2)} latency, CPU credits ${fmt(v('db_credit'))}`,
    ...queues.map((name, i) => `  SQS ${name.padEnd(14)} depth ${fmt(v(`qd${i}`), '', 0)}, oldest message ${fmt(v(`qa${i}`), ' s', 0)}`),
    '  MongoDB Atlas (orders) is outside CloudWatch: see the Atlas metrics for the same minute.',
];
console.log(lines.join('\n'));
