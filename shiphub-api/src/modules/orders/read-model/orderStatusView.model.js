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
    type:           String,
    status:         String,
    shipmentStatus: String,
    shipmentId:     String,
    carrier:        String,
    trackingNumber: String,
    statusEventAt:  Date,   // the "newer?" key
}, { _id: false });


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

// Seller items list (GET /search/orders, GraphQL sellerItems). The query
// matches one item with $elemMatch { sellerId, <filter> }, so the seller and
// the filter are equality bounds on the same array element, and createdAt
// comes next so the newest-first sort is read from the index (no SORT stage).
//   no filter / date range only  -> seller_created
//   status (+ date)              -> seller_status_created
//   carrier (+ date)             -> seller_carrier_created
//   tracking number (prefix)     -> seller_tracking
export const SELLER_ITEM_INDEXES = [
    [{ 'items.sellerId': 1, createdAt: -1, _id: -1 }, { name: 'seller_created' }],
    [{ 'items.sellerId': 1, 'items.status': 1, createdAt: -1, _id: -1 }, { name: 'seller_status_created' }],
    [{ 'items.sellerId': 1, 'items.carrier': 1, createdAt: -1, _id: -1 }, { name: 'seller_carrier_created' }],
    [{ 'items.sellerId': 1, 'items.trackingNumber': 1 }, { name: 'seller_tracking' }],
];
for (const [keys, options] of SELLER_ITEM_INDEXES) OrderStatusViewSchema.index(keys, options);
OrderStatusViewSchema.index({ 'items.sellerId': 1, _id: -1 });   // listForSeller cursor pagination

export const OrderStatusView = model('OrderStatusView', OrderStatusViewSchema);