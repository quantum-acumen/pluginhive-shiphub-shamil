import { SQSClient } from '@aws-sdk/client-sqs';
import { config } from './config.js';

export const sqsClient = new SQSClient({
    region: config.aws.region,
});