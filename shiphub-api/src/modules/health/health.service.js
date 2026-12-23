import { GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import { config } from '../../core/config/config.js';
import { checkPostgresConnection } from '../../core/config/postgres.js';
import { getMongoDbConnection, isMongoDbConnected } from '../../core/config/mongodb.js';
import { sqsClient } from '../../core/config/aws.js';
import { getRedis } from '../../core/clients/redis.js';
import { createHealth } from '../../core/observability/health.js';
import { withoutTracing } from '../../core/observability/tracing.js';

async function pingMongo() {
    if (!isMongoDbConnected()) throw new Error('not connected');
    await getMongoDbConnection().db.admin().command({ ping: 1 });
}

// The API publishes every carrier event to both queues, so both must be
// reachable for webhooks to be accepted.
async function checkQueues() {
    const queues = [config.aws.shipmentWebhookQueueUrl, config.aws.trackingQueueUrl];
    if (queues.some((url) => !url)) throw new Error('queue URL not configured');

    await withoutTracing(() => Promise.all(queues.map((QueueUrl) => sqsClient.send(
        new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ['QueueArn'] }),
        { abortSignal: AbortSignal.timeout(1500) },
    ))));
}

async function pingRedis() {
    const client = getRedis();
    if (!client) throw new Error('not configured');
    await client.ping();
}

export const apiHealth = createHealth({
    service: 'shiphub-api',
    checks: [
        { name: 'postgres', run: checkPostgresConnection },
        { name: 'mongo', run: pingMongo },
        // Cached so probes every few seconds do not each become SQS calls.
        { name: 'sqs', run: checkQueues, cacheMs: 15_000, timeoutMs: 2000 },
        // Cache only: requests fall back to the database when it is down.
        { name: 'redis', run: pingRedis, required: false },
    ],
});
