// Rebuilds the order_status_view read model from the orders collection.
//
// Runs on every deploy (api-migrate: db:migrate-pg && db:rebuild-view), but
// the view is kept up to date by the live projector, so a full replay is
// only needed when the view is empty (a new database) or when asked:
//
//   REBUILD_VIEW=force npm run db:rebuild-view
//
// Day 42: with Atlas M0 keeping 5,000 orders between deploys, an
// unconditional replay took about 95 minutes and ran past deploy.sh's
// 30-minute limit.
import { connectToMongoDb, disconnectFromMongodb } from '../src/core/config/mongodb.js';
import { OrderStatusView } from '../src/modules/orders/read-model/orderStatusView.model.js';
import { rebuildOrderStatusView } from '../src/modules/orders/read-model/rebuildOrderStatusView.js';

await connectToMongoDb();
try {
    const existing = await OrderStatusView.estimatedDocumentCount();
    if (existing > 0 && process.env.REBUILD_VIEW !== 'force') {
        console.log(JSON.stringify({
            skipped: true,
            reason: `order_status_view already has ${existing} documents; set REBUILD_VIEW=force to replay every order`,
        }));
    } else {
        console.log(JSON.stringify(await rebuildOrderStatusView()));
    }
} finally {
    await disconnectFromMongodb();
}
