import { connectToMongoDb, disconnectFromMongodb } from '../config/mongodb.js';
import { rebuildOrderStatusView } from '../models/read-models/rebuildOrderStatusView.js';

await connectToMongoDb();
console.log(JSON.stringify(await rebuildOrderStatusView()));
await disconnectFromMongodb();