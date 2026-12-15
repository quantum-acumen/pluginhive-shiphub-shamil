// Rebuilds order_status_view (one row per item) from the orders collection.

import { connectToMongoDb, disconnectFromMongodb } from '../config/mongodb.js';

await connectToMongoDb();
console.log(JSON.stringify(await rebuildItemStatusView()));
await disconnectFromMongodb();