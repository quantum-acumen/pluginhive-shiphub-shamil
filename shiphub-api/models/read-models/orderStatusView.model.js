import { Schema, model } from 'mongoose';

const ORDER_STATUSES = [
    'Pending', 
    'Processing', 
    'Shipped', 
    'Delivered', 
    'Cancelled', 
    'Partially Shipped', 
    'Partially Delivered'
]

const pickupAddressSnapshot = new Schema({
    id:        { type: String, required: true },
    pickup_label:  { type: String, required: true, trim: true, maxlength: 100 },
    city:   { type: String, required: true, trim: true, maxlength: 50 },
    address: { type: String, required: true },
    pincode:  { type: String, required: true }
})

const OrderItemViewSchema = new Schema({
    itemId:         { type: String, required: true },
    sellerId:       { type: String, required: true },
    pickUpAdress:   { type: pickupAddressSnapshot },
    name:           String,
    status:         String,
    shipmentStatus: String,
    shipmentId:     String,
    carrier:        String,
    trackingNumber: String,
    statusEventAt:  Date,   // the "newer?" key
}, { _id: false });

OrderItemViewSchema.index({ sellerId: 1, status: 1 });
OrderItemViewSchema.index({ sellerId: 1, _id: -1 });   // for pagination


const OrderStatusViewSchema = new Schema({
    _id:       { type: String },     // same value as Order.id: exactly one document per order
    customer:  { type: String, required: true },
    status:    { type: String, enum: ORDER_STATUSES, required: true },
    priority:  { type: String },
    channel:   { type: String },
    createdAt: { type: Date, required: true },
    items:     { type: [OrderItemViewSchema], default: [] },
    projectedAt: { type: Date, default: Date.now },
}, { _id: false, versionKey: false, collection: "order_status_view" });

OrderStatusViewSchema.index({ "items.sellerId": 1, createdAt: -1 });
OrderStatusViewSchema.index({ "items.sellerId": 1, "_id": -1 }); 

export const OrderStatusView = model('OrderStatusView', OrderStatusViewSchema);