import mongoose from 'mongoose';
import { logger } from '../observability/logger.js';
import { config } from './config.js';

export async function connectToMongoDb({ uri = config.mongodbUri, dbName } = {}) {
    if (!uri || !/^mongodb(\+srv)?:\/\//.test(uri)) {
        throw new Error('MONGODB_URI must be set and start with mongodb:// or mongodb+srv://');
    }

    const connectUri = dbName
        ? uri.replace(/\/([^/?]*)(\?|$)/, `/${dbName}$2`)
        : uri;

    await mongoose.connect(connectUri, {
        serverSelectionTimeoutMS: 5000,
    });

    const connection = mongoose.connection;
    logger.info('Connected to MongoDB', { event: 'db.connected', database: connection.name, host: connection.host, port: connection.port });
}

export async function disconnectFromMongodb() {
    await mongoose.disconnect();
}

export function isMongoDbConnected() {
    return mongoose.connection.readyState === 1;
}

export function getMongoDbConnection() {
    return mongoose.connection;
}
