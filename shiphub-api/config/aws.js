import { SQSClient } from '@aws-sdk/client-sqs';
import { config } from './config.js';

/**
 * Keys from config (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY, or their
 * *_FILE Docker secrets). The SDK's default chain only reads the plain env
 * vars, so without this the Docker secrets were never used. With no keys
 * configured, fall back to the default chain (e.g. an IAM role in AWS).
 */
export function awsCredentials({ awsAccessKey, awsSecretKey }) {
    return awsAccessKey && awsSecretKey
        ? { accessKeyId: awsAccessKey, secretAccessKey: awsSecretKey }
        : undefined;
}

export const sqsClient = new SQSClient({
    region: config.aws.region,
    credentials: awsCredentials(config.aws),
});
