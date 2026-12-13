import { S3Client } from '@aws-sdk/client-s3';
import { config } from './config.js';
import { awsCredentials } from './aws.js';

const region = config.aws.region;
const bucket = config.aws.shipmentLabelBucketUrl;

if (!region) {
    throw new Error('AWS_REGION is required');
}

if (!bucket) {
    throw new Error('S3_SHIPMENT_LABELS_BUCKET is required');
}

export const s3Client = new S3Client({
    region,
    credentials: awsCredentials(config.aws),
});

export const shipmentLabelsBucket = bucket;
