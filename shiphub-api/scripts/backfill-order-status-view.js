import { connectToMongoDb, disconnectFromMongodb } from '../src/core/config/mongodb.js';
import { rebuildOrderStatusView } from '../src/modules/orders/read-model/rebuildOrderStatusView.js';

await connectToMongoDb();
console.log(JSON.stringify(await rebuildOrderStatusView()));
await disconnectFromMongodb();