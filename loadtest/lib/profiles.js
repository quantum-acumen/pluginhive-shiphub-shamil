import exec from 'k6/execution';
import { PROFILE } from './config.js';

// Open model: requests arrive at a set rate whether or not the system keeps
// up, as real sellers and carriers do. A slow system then shows up as growing
// latency and dropped iterations, not as a politely slower test.
//
// target: the busiest expected traffic for the endpoint, requests per second.
// RATE_SCALE (default 1) splits one profile across several runners, each with
// its own IP: two runners with RATE_SCALE=0.5 send the profile's traffic.

const SCALE = Number(__ENV.RATE_SCALE || 1);
const MAX_VUS = 30; // etiquette: at most tens of virtual users

// Stress steps, as multiples of the busiest expected traffic.
export const STRESS_STEPS = [1, 2, 3, 4, 6, 8];
const STEP_RAMP_S = 20;
const STEP_HOLD_S = 100;

const perMinute = (rps) => Math.max(1, Math.round(rps * 60 * SCALE));

function arrival(stages, peakRps) {
    return {
        executor: 'ramping-arrival-rate',
        startRate: stages[0].start,
        timeUnit: '1m',
        preAllocatedVUs: Math.min(MAX_VUS, Math.max(2, Math.ceil(peakRps * SCALE))),
        maxVUs: Math.min(MAX_VUS, Math.max(4, Math.ceil(peakRps * SCALE * 4))),
        stages: stages.map(({ target, duration }) => ({ target, duration })),
        gracefulStop: '30s',
    };
}

export function scenarioFor(target) {
    const t = (multiple) => perMinute(target * multiple);
    switch (PROFILE) {
    case 'smoke':
        return {
            executor: 'constant-arrival-rate',
            rate: t(0.5) || 1, timeUnit: '1m', duration: __ENV.DURATION || '30s',
            preAllocatedVUs: 2, maxVUs: 4,
        };
    case 'load':
        return arrival([
            { start: t(0.25), target: t(1), duration: '1m' },
            { target: t(1), duration: __ENV.DURATION || '5m' },
            { target: 0, duration: '20s' },
        ], target);
    case 'stress': {
        const stages = [];
        for (const multiple of STRESS_STEPS) {
            stages.push({ target: t(multiple), duration: `${STEP_RAMP_S}s` });
            stages.push({ target: t(multiple), duration: `${STEP_HOLD_S}s` });
        }
        stages[0].start = t(1);
        stages.push({ target: 0, duration: '20s' });
        return arrival(stages, target * STRESS_STEPS[STRESS_STEPS.length - 1]);
    }
    case 'spike':
        return arrival([
            { start: t(1), target: t(1), duration: '1m' },
            { target: t(5), duration: '10s' },
            { target: t(5), duration: '1m' },
            { target: t(1), duration: '10s' },
            { target: t(1), duration: '2m' }, // does it recover?
        ], target * 5);
    default:
        throw new Error(`PROFILE must be smoke, load, stress or spike (got ${PROFILE})`);
    }
}

// The stress step a request belongs to, as a tag ("1x", "2x", ...), so the
// summary shows latency and failures per step and the ceiling can be read off.
export function stressStep() {
    if (PROFILE !== 'stress') return 'all';
    const elapsed = (Date.now() - exec.scenario.startTime) / 1000;
    const index = Math.min(STRESS_STEPS.length - 1, Math.floor(elapsed / (STEP_RAMP_S + STEP_HOLD_S)));
    return `${STRESS_STEPS[index]}x`;
}

// Pass/fail per test: latency percentiles and the failure rate of the request
// under test, plus the functional failure rate (a 200 with a GraphQL error, or
// a 202 that was not an acceptance, is still a failure).
export function thresholdsFor(name, { p95, p99, errorRate }) {
    const thresholds = {
        [`http_req_duration{name:${name}}`]: [`p(95)<${p95}`, `p(99)<${p99}`],
        [`http_req_failed{name:${name}}`]: [`rate<${errorRate}`],
        [`${name}_failed`]: [`rate<${errorRate}`],
        [`http_reqs{name:${name}}`]: ['count>=0'], // listed so the summary can count them
    };
    if (PROFILE === 'stress') {
        // Per-step sub-metrics: these are expected to fail from the ceiling on.
        for (const multiple of STRESS_STEPS) {
            thresholds[`http_req_duration{name:${name},step:${multiple}x}`] = [`p(95)<${p95}`];
            thresholds[`${name}_failed{step:${multiple}x}`] = [`rate<${errorRate}`];
            thresholds[`http_reqs{name:${name},step:${multiple}x}`] = ['count>=0'];
        }
    }
    return thresholds;
}
