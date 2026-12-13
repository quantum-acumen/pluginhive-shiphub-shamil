// Reads JSON log lines on stdin, keeps those whose correlationId matches
// CORRELATION_ID, and prints them sorted by timestamp. Non-JSON lines are skipped.
import { createInterface } from 'node:readline';

const id = process.env.CORRELATION_ID;
if (!id) {
    console.error('CORRELATION_ID is not set');
    process.exit(1);
}

const FIELDS = ['timestamp', 'service', 'level', 'event', 'outcome', 'message',
    'shipmentId', 'eventId', 'statusCode', 'durationMs'];

const matches = [];
for await (const line of createInterface({ input: process.stdin })) {
    let entry;
    try {
        entry = JSON.parse(line);
    } catch {
        continue;
    }
    if (entry?.correlationId === id) matches.push(entry);
}

matches.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));

for (const entry of matches) {
    const out = {};
    for (const key of FIELDS) if (entry[key] !== undefined) out[key] = entry[key];
    if (entry.error?.message) out.error = entry.error.message;
    console.log(JSON.stringify(out));
}

if (matches.length === 0) console.error(`No log lines with correlationId ${id}`);
