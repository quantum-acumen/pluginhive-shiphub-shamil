import { connectToMongoDb, disconnectFromMongodb } from '../config/mongodb.js';
import { rebuildItemStatusView } from '../models/read-models/rebuildItemStatusView.js';

await connectToMongoDb();
console.log(JSON.stringify(await rebuildItemStatusView()));
await disconnectFromMongodb();