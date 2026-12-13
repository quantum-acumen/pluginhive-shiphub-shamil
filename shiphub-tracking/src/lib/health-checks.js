import { GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import { env } from '../config/env.js';
import { postgresPool } from '../config/postgres.js';
import { sqsClient } from '../config/aws.js';
import { createHealth } from './health.js';
import { withoutTracing } from './tracing.js';

// The Tracking Service is only useful if it can read its own queue:
// without it no new history arrives.
async function checkQueue() {
    const QueueUrl = env.aws.trackingQueueUrl;
    if (!QueueUrl) throw new Error('queue URL not configured');

    await withoutTracing(() => sqsClient.send(
        new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ['QueueArn'] }),
        { abortSignal: AbortSignal.timeout(1500) },
    ));
}

export const trackingHealth = createHealth({
    service: 'shiphub-tracking',
    checks: [
        { name: 'postgres', run: () => postgresPool.query('SELECT 1') },
        { name: 'sqs', run: checkQueue, cacheMs: 15_000, timeoutMs: 2000 },
    ],
});
