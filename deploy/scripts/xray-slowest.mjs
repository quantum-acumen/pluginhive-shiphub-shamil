#!/usr/bin/env node
// Day 43: where the slowest requests of a load test spend their time.
//   node deploy/scripts/xray-slowest.mjs --contains <correlation-id part> --from <epoch s> --to <epoch s> [--top 5]
// Read-only (X-Ray get-trace-summaries, batch-get-traces). For the slowest
// traces whose shiphub_correlation_id contains the text, it prints every
// span's own time (its duration minus its children's), largest first, and the
// self time summed over those traces per span name: the span that owns the
// time is the place to look, not the one that merely contains it.
import { execFileSync } from 'node:child_process';

const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
};
const contains = arg('contains');
const from = Number(arg('from'));
const to = Number(arg('to'));
const top = Number(arg('top', 5));
if (!contains || !from || !to) {
    console.error('usage: xray-slowest.mjs --contains <text> --from <epoch s> --to <epoch s> [--top 5]');
    process.exit(2);
}
const aws = (args) => JSON.parse(execFileSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 }));

// 1. Trace summaries for the run (X-Ray allows at most 6 hours per query).
const summaries = [];
let token;
do {
    const page = aws(['xray', 'get-trace-summaries', '--start-time', String(from), '--end-time', String(to),
        '--filter-expression', `annotation.shiphub_correlation_id CONTAINS "${contains}"`,
        ...(token ? ['--next-token', token] : [])]);
    summaries.push(...page.TraceSummaries);
    token = page.NextToken;
} while (token && summaries.length < 2000);
if (!summaries.length) {
    console.log(`FAIL: no X-Ray traces with shiphub_correlation_id containing "${contains}"`);
    process.exit(1);
}
const durations = summaries.map((s) => s.Duration).sort((a, b) => a - b);
const pct = (p) => durations[Math.min(durations.length - 1, Math.floor(p * durations.length))];
console.log(`${summaries.length} traces; X-Ray duration p50 ${(pct(0.5) * 1000).toFixed(0)} ms, `
    + `p95 ${(pct(0.95) * 1000).toFixed(0)} ms, p99 ${(pct(0.99) * 1000).toFixed(0)} ms, max ${(durations.at(-1) * 1000).toFixed(0)} ms`);

// 2. The slowest traces in full.
const slowest = [...summaries].sort((a, b) => b.Duration - a.Duration).slice(0, top);
const traces = aws(['xray', 'batch-get-traces', '--trace-ids', ...slowest.map((s) => s.Id)]).Traces;

// Flatten segments and subsegments into spans with parent links.
function flatten(node, service, parent, out) {
    const span = { id: node.id, parent, service, name: node.name, start: node.start_time, end: node.end_time ?? node.start_time };
    out.push(span);
    for (const child of node.subsegments ?? []) flatten(child, service, node.id, out);
}
const total = {};
for (const trace of traces) {
    const spans = [];
    for (const seg of trace.Segments) {
        const doc = JSON.parse(seg.Document);
        const service = doc.metadata?.default?.['otel.resource.service.name'] ?? doc.name;
        flatten(doc, service, doc.parent_id, spans);
    }
    const children = {};
    for (const s of spans) (children[s.parent] = children[s.parent] || []).push(s);
    // Own time: the span's duration minus the union of its children's time.
    for (const s of spans) {
        const kids = (children[s.id] ?? []).map((k) => [Math.max(k.start, s.start), Math.min(k.end, s.end)])
            .filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
        let covered = 0, cursor = s.start;
        for (const [a, b] of kids) { if (b > cursor) { covered += b - Math.max(a, cursor); cursor = b; } }
        s.self = Math.max(0, (s.end - s.start) - covered);
    }
    const root = spans.reduce((a, b) => ((b.end - b.start) > (a.end - a.start) ? b : a));
    const id = trace.Id;
    console.log(`\ntrace ${id}  ${((root.end - root.start) * 1000).toFixed(0)} ms  (${root.service} ${root.name})`);
    for (const s of [...spans].sort((a, b) => b.self - a.self).slice(0, 6)) {
        console.log(`  self ${(s.self * 1000).toFixed(0).padStart(5)} ms  total ${((s.end - s.start) * 1000).toFixed(0).padStart(5)} ms  ${s.service.padEnd(24)} ${s.name}`);
        const key = `${s.service} ${s.name}`;
        total[key] = (total[key] ?? 0) + s.self;
    }
}
console.log(`\nOwn time summed over the ${traces.length} slowest traces:`);
for (const [key, self] of Object.entries(total).sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    console.log(`  ${(self * 1000).toFixed(0).padStart(6)} ms  ${key}`);
}
