import { API, PROFILE, RUNNER } from './config.js';
import { STRESS_STEPS } from './profiles.js';

export const TREND_STATS = ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'];

const ms = (v) => (v === undefined ? '-' : `${Math.round(v)} ms`);
const pct = (v) => (v === undefined ? '-' : `${(v * 100).toFixed(2)}%`);

function verdicts(metric) {
    if (!metric || !metric.thresholds) return '';
    return Object.entries(metric.thresholds)
        .map(([rule, r]) => `${rule} ${r.ok ? 'ok' : 'FAILED'}`).join(', ');
}

function row(data, name, filter) {
    const tag = filter ? `${filter}` : '';
    const d = data.metrics[`http_req_duration{name:${name}${tag}}`];
    const reqs = data.metrics[`http_reqs{name:${name}${tag}}`];
    const failed = data.metrics[`${name}_failed${filter ? `{${filter.slice(1)}}` : ''}`];
    const seconds = data.state.testRunDurationMs / 1000;
    if (!d || !reqs) return null;
    return {
        requests: reqs.values.count,
        rps: filter ? undefined : reqs.values.count / seconds,
        p50: d.values.med, p95: d.values['p(95)'], p99: d.values['p(99)'], max: d.values.max,
        failed: failed ? failed.values.rate : undefined,
        verdicts: [verdicts(d), verdicts(failed)].filter(Boolean).join(', '),
    };
}

// Prints a short summary (also the line the runner script saves as evidence)
// and the full k6 JSON when SUMMARY_DIR is set.
export function summaryFor(name) {
    return function handleSummary(data) {
        const seconds = data.state.testRunDurationMs / 1000;
        const main = row(data, name);
        const failedThresholds = Object.entries(data.metrics)
            .flatMap(([metric, m]) => Object.entries(m.thresholds || {})
                .filter(([, r]) => !r.ok).map(([rule]) => `${metric} ${rule}`));
        // No request under test means setup failed or nothing ran: never a pass.
        if (!main || !main.requests) failedThresholds.push(`no ${name} requests were made (did setup fail?)`);
        const dropped = data.metrics.dropped_iterations ? data.metrics.dropped_iterations.values.count : 0;
        const lines = [
            `k6 ${name} / ${PROFILE} against ${API} from ${RUNNER}, ${seconds.toFixed(0)} s`,
            main
                ? `  ${name}: ${main.requests} requests, ${main.rps.toFixed(2)}/s, p50 ${ms(main.p50)}, p95 ${ms(main.p95)}, p99 ${ms(main.p99)}, max ${ms(main.max)}, failed ${pct(main.failed)}`
                : `  ${name}: no requests`,
            `  dropped iterations (the runner could not start them on time): ${dropped}`,
        ];
        if (PROFILE === 'stress') {
            for (const m of STRESS_STEPS) {
                const r = row(data, name, `,step:${m}x`);
                if (r) lines.push(`  step ${m}x: ${r.requests} requests, p50 ${ms(r.p50)}, p95 ${ms(r.p95)}, p99 ${ms(r.p99)}, failed ${pct(r.failed)}`);
            }
        }
        lines.push(failedThresholds.length
            ? `  RESULT: FAIL (${failedThresholds.join('; ')})`
            : '  RESULT: PASS (every threshold held)');
        const compact = {
            test: name, profile: PROFILE, runner: RUNNER, seconds, main, dropped,
            pass: failedThresholds.length === 0, failedThresholds,
        };
        const out = { stdout: `${lines.join('\n')}\nK6_SUMMARY ${JSON.stringify(compact)}\n` };
        if (__ENV.SUMMARY_DIR) out[`${__ENV.SUMMARY_DIR}/${name}-${PROFILE}.json`] = JSON.stringify(data, null, 2);
        return out;
    };
}
