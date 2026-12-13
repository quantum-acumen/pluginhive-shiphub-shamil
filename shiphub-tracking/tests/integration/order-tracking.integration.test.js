// Cross-service contract test (offline, no Docker needed): a message built by
// the Order service (shiphub-api) must be accepted by the Tracking service.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import '../helpers/test-env.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiContract = path.resolve(here, '../../../shiphub-api/contracts/tracking-event.contract.js');

const SID = '3f2b7c1e-8a44-4d8e-9a55-1c2d3e4f5a6b';
const skip = existsSync(apiContract) ? false : 'shiphub-api not present next to shiphub-tracking';

test('API-built message is accepted by the tracking validator', { skip }, async () => {
    const { buildTrackingMessage, parseTrackingMessage } = await import(pathToFileURL(apiContract));
    const { validateTrackingEventV1 } = await import('../../src/contracts/tracking-event.v1.js');

    const sent = buildTrackingMessage({
        carrierCode: 'MOCK_EXPRESS',
        correlationId: 'corr-contract-1',
        event: {
            eventId: 'evt-contract-1',
            reference: 'SHP-9',
            shipmentId: SID,
            itemId: '3',
            trackingNumber: 'TRK9',
            status: 'OUT_FOR_DELIVERY',
            occurredAt: '2026-12-13T09:00:00.000Z',
        },
    });

    // The Order service must be able to read its own message...
    assert.equal(parseTrackingMessage(sent).correlationId, 'corr-contract-1');

    // ...and the Tracking service must accept the same wire format.
    const received = validateTrackingEventV1(JSON.parse(JSON.stringify(sent)));
    assert.equal(received.correlationId, 'corr-contract-1');
    assert.equal(received.data.shipmentId, SID);
    assert.equal(received.data.status, 'OUT_FOR_DELIVERY');
});
