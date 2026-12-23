import mongoose from 'mongoose';
import { postgresPool } from '../src/core/config/postgres.js';
import { seedSellers } from './seller-seeder.js';
import { seedPickupAddresses } from './pickup-seeder.js';
import { seedItems } from './item-seeder.js';
import { seedOrders } from './order-seeder.js';
import { seedAdmin } from './admin.seeder.js';
import { logger } from '../src/core/observability/logger.js';

async function runAllSeeders() {
    logger.info('🌱 Starting database seeding...');

    try {
        // 0
        await seedAdmin();

        // 1. Base entities first
        await seedSellers();

        // 2. Dependent entities (foreign keys on seller_id)
        await seedPickupAddresses();
        await seedItems();

        // 3. Orders (depend on sellers, pickup addresses, and items)
        await seedOrders();

        logger.info('🎉 All seeders completed successfully!');
    } finally {
        // Always close DB pools so the Node process exits cleanly
        await postgresPool.end();
        await mongoose.disconnect();
    }
}

runAllSeeders().catch((err) => {
    logger.error(`❌ Seeding failed:, ${err}`);
    process.exit(1);
});
