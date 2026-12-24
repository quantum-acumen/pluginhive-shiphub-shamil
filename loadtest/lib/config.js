// Settings come from the environment only. Passwords and webhook secrets are
// never written in this repository and never printed by the tests.
export const API = (__ENV.API_URL || 'http://localhost:3000').replace(/\/$/, '');
export const PROFILE = __ENV.PROFILE || 'smoke';
// Where the test runs, printed next to every number in the summary.
export const RUNNER = __ENV.RUNNER || 'laptop';

export function required(name) {
    const value = __ENV[name];
    if (!value) throw new Error(`${name} is not set (read from the environment, never from the code)`);
    return value;
}

// The demo seed's sellers; override with SELLER_EMAILS=a@x,b@y.
export const SELLER_EMAILS = (__ENV.SELLER_EMAILS
    || 'aronle@email.com,noohmesa@email.com,habibi@email.com,kamaal@email.com,ibnibra@email.com')
    .split(',').map((s) => s.trim()).filter(Boolean);
