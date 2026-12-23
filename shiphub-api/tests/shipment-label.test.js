// Labels and manifests are stored under the prefixes the IAM policy allows
// (labels/*, manifests/*; docs/architecture/events.md).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const sent = [];
mock.module('../src/core/config/s3.js', {
    namedExports: {
        s3Client: { send: async (command) => { sent.push(command.input); return {}; } },
        shipmentLabelsBucket: 'labels-bucket',
    },
});

const { uploadShipmentLabel, uploadShipmentManifest, labelKey, manifestKey } = await import('../src/modules/shipments/labels/shipment-label.util.js');

const SHIPMENT_ID = '0b9f6c1e-4a7d-4c1b-9a3e-2f5d8e7c6b10';

test('label is uploaded to labels/<shipmentId>.svg and that key is returned', async () => {
    sent.length = 0;
    const meta = await uploadShipmentLabel({ shipmentId: SHIPMENT_ID, svg: '<svg/>' });

    assert.equal(sent[0].Key, `labels/${SHIPMENT_ID}.svg`);
    assert.equal(sent[0].Bucket, 'labels-bucket');
    assert.deepEqual(meta, { bucket: 'labels-bucket', key: `labels/${SHIPMENT_ID}.svg`, contentType: 'image/svg+xml' });
});

test('manifest is uploaded to manifests/<shipmentId>.json', async () => {
    sent.length = 0;
    await uploadShipmentManifest({ shipmentId: SHIPMENT_ID, manifest: { a: 1 } });
    assert.equal(sent[0].Key, `manifests/${SHIPMENT_ID}.json`);
});

test('every key lives under a prefix the IAM policy grants', () => {
    for (const key of [labelKey(SHIPMENT_ID), manifestKey(SHIPMENT_ID)]) {
        assert.match(key, /^(labels|manifests)\//);
    }
});
