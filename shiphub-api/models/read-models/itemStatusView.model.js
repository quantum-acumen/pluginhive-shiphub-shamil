import { Schema, model } from 'mongoose';

const ItemStatusViewSchema = new Schema({
    itemId:         { type: String, required: true, unique: true },
    orderId:        { type: String, required: true },
    sellerId:       { type: String, required: true },
    name:           { type: String, required: true },
    status:         { type: String, required: true },
    shipmentId:     String,
    carrier:        String,
    trackingNumber: String,
    statusEventAt:  Date,   // the "newer?" key
    projectedAt:    Date,   // when the projector last wrote
}, { versionKey: false, collection: 'item_status_view' });

ItemStatusViewSchema.index({ sellerId: 1, status: 1 });
ItemStatusViewSchema.index({ sellerId: 1, _id: -1 });   // for pagination

export const ItemStatusView = model('ItemStatusView', ItemStatusViewSchema);