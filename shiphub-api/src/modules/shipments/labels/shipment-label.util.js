
import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { s3Client, shipmentLabelsBucket } from '../../../core/config/s3.js';

// Object keys, one prefix per kind of file. The IAM policy in
// docs/architecture/events.md grants access to these prefixes only.
export const labelKey = (shipmentId) => `labels/${shipmentId}.svg`;
export const manifestKey = (shipmentId) => `manifests/${shipmentId}.json`;

/**
 * Upload a generated SVG shipping label to labels/<shipmentId>.svg.
 *
 * @param {Object} params
 * @param {string} params.shipmentId
 * @param {string} params.svg
 */
export async function uploadShipmentLabel({
    shipmentId,
    svg,
}) {
    if (!shipmentId || !svg) {
        throw new Error('shipmentId and svg are required');
    }

    const key = labelKey(shipmentId);

    await s3Client.send(
        new PutObjectCommand({
            Bucket: shipmentLabelsBucket,
            Key: key,
            Body: Buffer.from(svg, 'utf-8'),
            ContentType: 'image/svg+xml',
            ContentDisposition: 'inline',
        })
    );

    return {
        bucket: shipmentLabelsBucket,
        key,
        contentType: 'image/svg+xml',
    };
}

/**
 * Upload the JSON manifest that accompanies a label (same private bucket).
 * Key: manifests/<shipmentId>.json
 */
export async function uploadShipmentManifest({ shipmentId, manifest }) {
    if (!shipmentId || !manifest) {
        throw new Error('shipmentId and manifest are required');
    }

    const key = manifestKey(shipmentId);

    await s3Client.send(
        new PutObjectCommand({
            Bucket: shipmentLabelsBucket,
            Key: key,
            Body: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'),
            ContentType: 'application/json',
        })
    );

    return {
        bucket: shipmentLabelsBucket,
        key,
        contentType: 'application/json',
    };
}

/**
 * Generate a temporary private S3 URL.
 */
export async function getShipmentLabelUrl({
    key,
    labelMeta,
    expiresIn = 900,
}) {

    // 1. Normalize labelMeta if it came from a TEXT column as a string
    let meta = labelMeta;
    if (typeof labelMeta === 'string') {
        try {
            meta = JSON.parse(labelMeta);
        } catch {
            // If it's not valid JSON, treat the string itself as the S3 object key
            meta = { key: labelMeta };
        }
    }

    // (Metadata first -> direct param -> .env fallback)
    const resolvedKey = meta?.key || key;
    const resolvedBucket = meta?.bucket || shipmentLabelsBucket;

    if (!resolvedKey) {
        throw new Error('Label S3 key is required');
    }
    if (!resolvedBucket) {
        throw new Error('Label S3 bucket is required');
    }

    // 3. Generate the presigned URL
    const command = new GetObjectCommand({
        Bucket: resolvedBucket,
        Key: resolvedKey,

        ResponseContentType: meta?.contentType || 'image/svg+xml',
        ResponseContentDisposition: 'attachment; filename="as.svg"',
    });

    return getSignedUrl(s3Client, command, { expiresIn });
}
