Incomplete File References in the Current Commit | Some components are still under development, so their implementation files are not yet available in the current commit. This limits the ability to verify and document their complete implementation. |

## 1. flowchart

```mermaid
flowchart TD
    Client[Client Application]
    Seller[Seller UI]
    GQL[GraphQL API]
    Order[Order Service]
    Catalog[Catalog Service]
    Mongo[(MongoDB)]
    PG[(PostgreSQL)]

    Carrier[External Carrier APIs]
    Webhook[Carrier Webhook Endpoint]
    SQS[AWS SQS]
    Worker[Background Worker]
    Status[Shipment and Order Status Logic]

    Client -->|Fetch catalog items| GQL
    GQL -->|Retrieve item details| Catalog
    Catalog -->|Read catalog data| PG

    Client -->|Create order with item IDs| GQL
    GQL -->|Validate and create order| Order
    Order -->|Check idempotency key and fingerprint| Order
    Order -->|Save order| Mongo

    Seller -->|View orders| GQL
    Seller -->|Request carrier rates| Carrier
    Carrier -->|Return rates and shipping speeds| Seller
    Seller -->|Select carrier and purchase label| GQL
    GQL -->|Direct label purchase request| Carrier
    Carrier -->|Return label and tracking details| GQL
    GQL -->|Save carrier and label details| Mongo

    Carrier -->|Shipment status webhook| Webhook
    Webhook -->|Publish status event| SQS
    SQS -->|Deliver message| Worker
    Worker -->|Process carrier event| Status
    Status -->|Update item shipment status| Mongo
    Status -->|Recalculate overall order status| Mongo
    Worker -->|Delete successfully processed message| SQS
```

## 2. Components and Responsibilities

| Component | Technology | Responsibilities | Relevant File References |
|---|---|---|---|
| Client / Seller UI | React | Displays the catalog and orders. Allows sellers to view orders, fetch carrier rates, select shipping options and initiate label purchases. | `shiphub-web/src/` |
| API Server | Node.js, Express.js | Handles incoming HTTP requests and exposes GraphQL and REST endpoints. | `shiphub-api/app.js`, `shiphub-api/server.js` |
| GraphQL API | GraphQL, graphql-http | Handles catalog queries, order creation mutations and other application queries and mutations. | `shiphub-api/graphql/schema/schema.graphql`, GraphQL handler configuration |
| GraphQL Resolvers | JavaScript | Implements GraphQL operations, validates inputs and delegates operations to the relevant services. | `shiphub-api/graphql/resolvers/` |
| Order Management | Node.js, MongoDB | Creates and manages orders, including customer details, priority, item references and order information. | `shiphub-api/services/order.services` |
| Idempotency Handling | Node.js | Uses an idempotency key and request fingerprint to identify duplicate order creation requests. The `claimIdempotencyKey` function handles idempotency-key claiming. | `shiphub-api/services/order.services` |
| Catalog Management | Node.js, GraphQL | Retrieves catalog items and their IDs, which are referenced during order creation. | `shiphub-api/services/item.service` |
| Shipment / Carrier Integration | Node.js, External Carrier APIs | Retrieves carrier rates and shipping speeds, handles carrier selection and initiates shipment label purchases. | Carrier integration files *(exact paths to be added)* |
| Message Queue | AWS SQS | Intended to hold label-purchase events for asynchronous processing. | SQS producer and queue service *(currently in progress)* |
| Background Worker | Node.js | Intended to consume SQS messages, communicate with the selected carrier and acknowledge processed messages. | Worker/consumer implementation *(currently in progress)* |
| Carrier Webhook Handler | Express.js, HTTP Webhooks | Intended to receive carrier shipment updates and trigger shipment-status processing. | Webhook route and controller *(currently in progress)* |
| Shipment Status Management | Node.js, MongoDB | Intended to update individual item shipment details and statuses based on carrier responses and webhook events. | Shipment/order status update logic *(currently in progress)* |
| Order Status Aggregation | Node.js | Intended to calculate the overall order status based on individual item shipment statuses, including partially shipped and partially delivered states. | Order status update logic *(currently in progress)* |
| Order Database | MongoDB | Stores orders, their item references and related order information. | Order service and MongoDB model files |
| Seller / Address / Item Database | PostgreSQL | Stores seller, pickup-address and item-related relational data. | `shiphub-api/models/pg-schema/items.sql`, `shiphub-api/models/pg-schema/pickups.sql`, `shiphub-api/models/pg-schema/sellers.sql` |

**Implementation status:** Components marked as currently in progress represent planned or ongoing implementation, not completed functionality. File references should be updated as those components are implemented.


## 3. Data Ownership

| Data | Storage | Responsible Component | Description |
|---|---|---|---|
| Orders | MongoDB | Order Management | Stores customer details, priority, order information and associated item references. |
| Order items | MongoDB | Order Management | Stores items associated with an order and their shipment-related information. |
| Idempotency information | Verify implementation | Order Management | Uses idempotency keys and request fingerprints to identify duplicate order creation requests. |
| Catalog items | PostgreSQL | Catalog Management | Stores catalog information and provides item IDs used during order creation. |
| Sellers | PostgreSQL | Seller Management | Stores seller-related information. |
| Pickup addresses | PostgreSQL | Pickup Address Management | Stores pickup-address information associated with sellers. |
| Carrier rates | External carrier APIs | Carrier Integration | Provides available shipping rates and delivery speeds. |
| Carrier webhook events | AWS SQS *(in progress)* | Background Processing | Temporarily holds carrier shipment status events for asynchronous processing. |
| Item shipment statuses | MongoDB | Shipment Management | Stores individual item shipment statuses updated through carrier events.*(in progress)* |
| Overall order status | MongoDB | Order Management | Represents the aggregated shipment status of all items in an order. |

**Data ownership principle:** ShipHub manages its order, item and seller-related application data. External carriers own their shipping rates, label generation and shipment tracking events. AWS SQS acts as temporary message storage for asynchronous webhook processing.

**Ownership principle:** Each component is responsible for managing its own data. External carriers remain responsible for carrier rates, label generation and shipment tracking events.


## 4. Event Walkthrough

### A. Order Creation – Inline Processing

| Step | Event / Action | Decision / Responsibility | File Reference | Evidence |
|---|---|---|---|---|
| 1 | Client requests catalog items through GraphQL. | Catalog service retrieves available items and their IDs. | `shiphub-api/services/item.service` | Item retrieval function. |
| 2 | Client submits a `createOrder` mutation with customer details, priority and item IDs. | GraphQL resolver validates and processes the request. | `shiphub-api/graphql/schema/schema.graphql`, GraphQL order resolver | `createOrder` mutation and resolver. |
| 3 | Request includes an idempotency key. | System generates or checks the request fingerprint. | `shiphub-api/services/order.services` | Fingerprint generation and comparison logic. |
| 4 | System claims the idempotency key. | `claimIdempotencyKey` determines whether the request is new, duplicated or conflicts with an existing request. | `shiphub-api/services/order.services` | `claimIdempotencyKey` function. |
| 5 | Order passes idempotency checks. | Order service proceeds with order creation. | `shiphub-api/services/order.services` | Order creation function. |
| 6 | Order is persisted. | MongoDB stores the newly created order and its associated item references. | `shiphub-api/services/order.services`, order model | Database creation operation. |
| 7 | Seller views the newly created order. | Seller interface retrieves and displays available orders. | Seller UI and order query resolver | Order listing query and UI implementation. |

### B. Carrier Webhook and Shipment Status Updates – Queue-Based Processing

| Step | Event / Action | Decision / Responsibility | File Reference | Evidence |
|---|---|---|---|---|
| 12 | Carrier sends a shipment status webhook. | Webhook endpoint receives the carrier event. | Webhook route/controller *(currently in progress)* | Webhook endpoint and request handler. |
| 13 | Webhook event is published to AWS SQS. | Queue producer submits the event for asynchronous processing. | SQS producer *(currently in progress)* | SQS message publishing operation. |
| 14 | Worker receives the SQS message. | Background worker retrieves the carrier event. | Worker/consumer *(currently in progress)* | SQS message receiving operation. |
| 15 | Worker processes the carrier event. | Worker identifies the relevant order item and shipment using the event details. | Worker / shipment service *(currently in progress)* | Event processing and shipment identification logic. |
| 16 | Individual item shipment status is updated. | Shipment management updates the item's status based on the carrier event. | Shipment status service *(currently in progress)* | Item shipment status update operation. |
| 17 | Overall order status is recalculated. | Order management derives the order status from the shipment statuses of its individual items. | Order status logic *(currently in progress)* | Order status aggregation implementation. |
| 18 | Successfully processed SQS message is deleted. | Worker acknowledges successful processing by deleting the message from the queue. | Worker/consumer *(currently in progress)* | SQS message deletion operation. |

**Processing distinction:**
- Label purchasing uses direct carrier API communication and does not use SQS in this flow.
- Carrier shipment status updates use asynchronous processing through a webhook endpoint, AWS SQS and a background worker.
- Steps marked as currently in progress must be updated with actual implementation evidence once completed.

## 7. Failure Paths

ShipHub's asynchronous shipment-status processing is designed to handle temporary infrastructure failures, malformed messages, duplicate delivery and worker crashes. The following scenarios describe the failure-handling behaviour and queue configuration.


### Failure Scenarios

| # | Failure Scenario | System Handling | Expected Outcome |
|---|---|---|---|
| 1 | **MongoDB unavailable temporarily (20 seconds)** | Worker encounters a database error classified as retryable and logs a warning. It does not delete the SQS message. The message becomes available again after the 30-second visibility timeout. The next attempt processes it successfully. | Processing succeeds on attempt 2. No DLQ intervention or human involvement is required. |
| 2 | **Malformed message (non-JSON body)** | Worker cannot parse the message. The failure is treated as permanent, and the message is not deleted. SQS makes it available for subsequent attempts. | After 3 receives, SQS moves the message to the Dead-Letter Queue (DLQ). The message remains available for inspection. Redriving it without correcting the malformed payload will cause the failure to repeat. |
| 3 | **Worker crashes after updating shipment but before marking the claim as applied** | A subsequent worker takes over after the claim lease expires. It checks the shipment event history and finds that the event ID has already been applied. It marks the claim as applied and logs `applied (recovered)`. | The shipment is not updated a second time. Event history prevents duplicate shipment transitions. |
| 4 | **Messages accumulate in the DLQ without monitoring** | Failed messages remain in the DLQ for investigation. An alert when the DLQ is non-empty is planned for Day 36. | Messages are retained for up to 4 days in the DLQ, but without the planned alert, intervention may be delayed. Operational monitoring and an assigned responder are necessary. |
| 5 | **Duplicate carrier webhook event is delivered** | SQS may deliver a message more than once. The worker uses the event ID and shipment event history/claim mechanism to identify an already-applied event. | The same shipment transition should not be applied twice. Duplicate processing is handled through event-level idempotency. |
| 6 | **Worker crashes or processing exceeds the visibility timeout** | If the message is not deleted before the 30-second visibility timeout, SQS can make it available for another receive. The claim mechanism uses a 45-second lease to coordinate processing. Recovery logic checks the event history before applying the shipment update again. | A later worker can recover unfinished processing without repeating an already-applied shipment transition. The interaction between the visibility timeout and claim lease must be monitored to avoid unnecessary concurrent processing. |

## 8. Known Gaps

| # | Known Gap | Impact / Limitation |
|---|---|---|
| 1 | **Two separate databases (MongoDB and PostgreSQL)** | Maintaining two database systems increases infrastructure complexity, configuration overhead, monitoring requirements and maintenance effort. Data coordination across both databases also requires additional care. |
| 2 | **Asynchronous shipment processing dependency** | Shipment status updates depend on SQS and background workers. If workers stop processing messages, shipment information may become outdated until processing resumes.
| 3 | **Manual DLQ investigation and recovery** | Failed messages require investigation before redriving. There is no fully automated recovery process for messages whose underlying causes have not been corrected. |
| 4 | **Dependency on external carrier APIs and webhooks** | Carrier API downtime, delayed webhook delivery or inconsistent carrier responses can affect label purchasing and shipment-status accuracy. |
| 5 | **Dependency on external Queue Infrastructure (AWS SQS)** | Using an external queue such as AWS SQS helps prevent event loss and supports reliable asynchronous processing. However, it introduces an additional infrastructure dependency, configuration requirements, operational costs and potential processing delays if the queue or its consumers become unavailable. |

