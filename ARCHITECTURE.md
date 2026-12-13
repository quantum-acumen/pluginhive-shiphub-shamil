
flowchart TB
    FE["Frontend<br/>Admin / Seller"]

    API["ShipHub API"]
    PG[("PostgreSQL<br/>Shipments / Quotes")]
    MDB[("MongoDB<br/>Orders / Items")]

    ADAPTER["Carrier Adapter Layer<br/>Circuit Breakers"]
    MOCK["Mock Carrier Service<br/>Mock Express / Swift"]

    SQS["AWS SQS<br/>Shipment Webhook Queue"]
    WORKER["API Worker Service<br/>Consumes SQS Messages"]

    WS["Socket.IO<br/>Live Status Updates"]

    FE -->|"Admin creates order / cart"| API
    API -->|"Save order and items"| MDB

    FE -->|"Seller requests shipping rates"| API
    API -->|"Get rates"| ADAPTER
    ADAPTER -->|"Carrier API requests"| MOCK
    MOCK -->|"Available rates"| ADAPTER
    ADAPTER -->|"Return rates"| API
    API -->|"Save quotes"| PG

    FE -->|"Seller purchases shipping label"| API
    API -->|"Create shipment / purchase label"| ADAPTER
    ADAPTER -->|"Book shipment"| MOCK
    MOCK -->|"Label and tracking details"| ADAPTER
    ADAPTER -->|"Booking result"| API
    API -->|"Save shipment"| PG

    MOCK -->|"Tracking webhook"| API
    API -->|"Publish webhook event"| SQS
    SQS -->|"Receive messages"| WORKER

    WORKER -->|"Update shipment and tracking events"| PG
    WORKER -->|"Sync order item status"| MDB
    WORKER -->|"Notify seller"| WS
    WS -->|"Live shipment status"| FE
