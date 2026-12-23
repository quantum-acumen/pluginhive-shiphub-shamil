# ShipHub in diagrams

One slide per diagram. Scroll down to present.
Full text: [ARCHITECTURE.md](../ARCHITECTURE.md)

**Slides**

- **The system:** [1 What it does](#1-what-shiphub-does) · [2 The parts](#2-the-parts) · [3 Four rules](#3-four-rules)
- **The flow:** [4 One shipment](#4-one-shipment-end-to-end) · [5 Create order](#5-create-an-order) · [6 Prices](#6-compare-prices) · [7 Label](#7-buy-a-label) · [8 Webhook](#8-carrier-webhook) · [9 Two queues](#9-why-two-queues) · [10 Retries](#10-retries-and-the-dlq) · [11 History](#11-tracking-history) · [12 Search](#12-search)
- **Security:** [13 Seven checks](#13-seven-security-checks) · [14 Tokens](#14-login-and-tokens) · [15 Ownership](#15-ownership)
- **Observability and debugging:** [16 Correlation ID](#16-one-request-across-services) · [17 Debugging](#17-a-real-debugging-session) · [18 Health](#18-health-live-vs-ready)
- **Delivery:** [19 CI](#19-ci-on-every-push) · [20 Deploy](#20-deploy-to-aws) · [21 AWS](#21-shiphub-on-aws)

---

## 1. What ShipHub does

> Admin creates orders. Sellers ship their own items. Carriers move the parcels.

```mermaid
flowchart LR
    A(["Admin"]) -->|"create orders"| S["ShipHub"]
    SE(["Seller"]) -->|"prices, labels, tracking"| S
    S -->|"rates, booking"| C(["Carrier"])
    C -->|"status updates"| S
    S -->|"live updates"| SE
```

---

## 2. The parts

> Three services. Each one owns its data.

```mermaid
flowchart LR
    WEB["Web app"] --> API["Order service"]
    API <--> CAR["Mock carrier"]
    API --> Q[["SQS: 2 queues"]]
    Q --> OW["Order worker"]
    Q --> TRK["Tracking service"]
    API -.->|"history"| TRK

    OW --> MG[("MongoDB")]
    API --> PG[("PostgreSQL")]
    API --> S3[("S3 labels")]
    TRK --> TPG[("Tracking PostgreSQL")]
    API -.- OPT[("Redis, OpenSearch<br/>optional")]
```

---

## 3. Four rules

```mermaid
flowchart TB
    R["ShipHub design"] --> R1["Each service<br/>owns its data"]
    R --> R2["Services talk<br/>through queues"]
    R --> R3["Databases are the truth<br/>caches can be rebuilt"]
    R --> R4["Every message can<br/>arrive twice"]
```

---

## 4. One shipment, end to end

```mermaid
sequenceDiagram
    autonumber
    actor Admin
    actor Seller
    participant API as Order service
    participant C as Carrier
    participant Q as SQS
    participant W as Workers

    Admin->>API: create order
    Seller->>API: get prices
    API->>C: rates from all carriers
    Seller->>API: buy label
    API->>C: book, get tracking number
    C-->>API: webhook, signed
    API->>Q: event to 2 queues
    Q->>W: update shipment and history
    W-->>Seller: live update
```

---

## 5. Create an order

> The same request twice never makes two orders.

```mermaid
flowchart LR
    R["createOrder<br/>+ Idempotency-Key"] --> V{"Valid input?"}
    V -->|"no"| E400["400"]
    V -->|"yes"| K{"Key seen before?"}
    K -->|"no"| SAVE["Save order<br/>in MongoDB"]
    K -->|"same data"| SAME["Return the<br/>first order"]
    K -->|"other data"| E422["422"]
    K -->|"still running"| E409["409"]
```

---

## 6. Compare prices

> One broken carrier never blocks the others.

```mermaid
flowchart LR
    S["Seller asks<br/>for prices"] --> CA{"In Redis cache?<br/>5 min"}
    CA -->|"yes"| R["Rates"]
    CA -->|"no"| P["Ask all carriers<br/>in parallel"]
    P --> B{"Breaker open?"}
    B -->|"yes"| F["Skip carrier<br/>fast 503"]
    B -->|"no"| T["Call with timeout"]
    T --> R
    R --> Q["Save quotes<br/>valid 15 min"]
```

---

## 7. Buy a label

> If we don't know, we say UNKNOWN, never FAILED.

```mermaid
stateDiagram-v2
    [*] --> BOOKING: quote is yours and not expired
    BOOKING --> BOOKED: tracking number
    BOOKING --> FAILED: carrier said no
    BOOKING --> UNKNOWN: timeout or 5xx
    BOOKED --> IN_TRANSIT: webhook
    IN_TRANSIT --> DELIVERED: webhook
    DELIVERED --> [*]
```

---

## 8. Carrier webhook

> Prove it's the carrier, queue it, answer fast.

```mermaid
flowchart LR
    W["POST /webhooks/carriers"] --> H{"HMAC signature<br/>with that carrier's secret"}
    H -->|"bad"| E401["401"]
    H -->|"ok"| TS{"Timestamp<br/>under 5 min?"}
    TS -->|"no"| E401b["401"]
    TS -->|"yes"| N{"Valid payload?"}
    N -->|"no"| E400["400"]
    N -->|"yes"| Q[["Send to<br/>2 SQS queues"]]
    Q --> OK["202 Accepted"]
```

---

## 9. Why two queues

> One queue shares messages. Two queues copy them.

```mermaid
flowchart LR
    subgraph wrong["One queue: each gets half"]
        E1["events"] --> Q1[["queue"]]
        Q1 --> A1["Order worker"]
        Q1 --> B1["Tracking worker"]
    end
    subgraph right["Two queues: each gets all"]
        E2["events"] --> Q2[["order queue"]]
        E2 --> Q3[["tracking queue"]]
        Q2 --> A2["Order worker"]
        Q3 --> B2["Tracking worker"]
    end
```

---

## 10. Retries and the DLQ

> Retry what can succeed. Drop what never will.

```mermaid
flowchart LR
    M["Message"] --> P{"Process"}
    P -->|"ok"| D["Delete"]
    P -->|"seen eventId"| D
    P -->|"bad JSON,<br/>unknown shipment"| L["Log and delete"]
    P -->|"DB or network<br/>error"| R["Retry<br/>10 → 120 s"]
    R --> P
    R -->|"too many tries"| DLQ[["DLQ + alarm"]]
```

---

## 11. Tracking history

> The seller always gets an answer.

```mermaid
flowchart LR
    S["Seller opens<br/>tracking"] --> API["Order service"]
    API -->|"internal key,<br/>1.5 s timeout"| T{"Tracking service<br/>answers?"}
    T -->|"yes"| OK["Full history<br/>TRACKING_SERVICE"]
    T -->|"slow or down"| FB["Own copy<br/>ORDER_FALLBACK"]
```

---

## 12. Search

> Filters use the database. Names use OpenSearch.

```mermaid
flowchart LR
    Q["Seller search"] --> F{"What kind?"}
    F -->|"status, carrier,<br/>date, tracking no."| DB[("Database<br/>indexes")]
    F -->|"customer or<br/>product name"| OS{"OpenSearch up?"}
    OS -->|"yes"| FZ["Fuzzy match<br/>returns IDs"]
    OS -->|"no"| DB
    FZ --> DB
    DB --> R["Rows"]
```

---

## 13. Seven security checks

> Every request, in this order.

```mermaid
flowchart TB
    R(("Request")) --> H["1 Headers and CORS"]
    H --> RL["2 Rate limit"]
    RL --> AU["3 Authenticate: JWT"]
    AU --> V["4 Validate input"]
    V --> AZ["5 Authorize: role + owner"]
    AZ --> DB["6 Safe queries"]
    DB --> O["7 Safe errors and logs"]
```

---

## 14. Login and tokens

> Short access tokens. Refresh tokens work once.

```mermaid
sequenceDiagram
    actor U as Browser
    participant A as API
    participant D as Database

    U->>A: login, password RSA-encrypted
    A->>D: check scrypt hash
    A-->>U: JWT 90 s + refresh cookie
    U->>A: refresh with cookie
    A->>D: mark token used, store new hash
    A-->>U: new JWT + new cookie
    U->>A: old cookie used again
    A->>D: revoke the whole family
    A-->>U: 401, log in again
```

---

## 15. Ownership

> The seller ID comes from the token, never from the request.

```mermaid
flowchart LR
    R["Request:<br/>shipment ID"] --> T["sellerId<br/>from JWT"]
    T --> C{"Shipment belongs<br/>to this seller?"}
    C -->|"no"| N["Not found"]
    C -->|"yes"| OK["Data, or a<br/>15 min S3 link"]
```

---

## 16. One request across services

> Search one ID, see every service.

```mermaid
flowchart LR
    B["Browser<br/>x-correlation-id"] --> A["API log"]
    A -->|"ID in message"| Q[["SQS"]]
    Q --> W["Order worker log"]
    Q --> T["Tracking worker log"]
    A -.->|"traceparent"| J["Jaeger trace"]
```

---

## 17. A real debugging session

> Tracking history was missing events.

```mermaid
flowchart TB
    S1["1 Stop tracking-worker<br/>buy a label"] --> S2["2 History shows<br/>ORDER_FALLBACK"]
    S2 --> S3["3 Queue: 2 messages<br/>taken, not finished"]
    S3 --> S4["4 Logs by ID:<br/>tracking-worker has 0 lines"]
    S4 --> S5["5 Start the worker,<br/>wait 120 s visibility"]
    S5 --> S6["6 All events stored<br/>nothing lost"]
```

Output: [evidence/debug-session.txt](../evidence/debug-session.txt)

---

## 18. Health: live vs ready

> Health said "healthy" while tracking was broken, so we split it.

```mermaid
flowchart LR
    L["GET /health/live<br/>is the process up?"] -->|"used by"| RS["Container restart"]
    RD["GET /health/ready<br/>can it serve now?"] -->|"used by"| LB["Load balancer"]
    RD --> P[("PostgreSQL")]
    RD --> M[("MongoDB")]
    RD --> Q[["SQS"]]
    RD -.->|"optional"| R[("Redis")]
```

---

## 19. CI on every push

```mermaid
flowchart LR
    I["Install"] --> L["Lint"] --> D["Deploy plan<br/>check"] --> U["Unit tests"] --> S["Docker stack"] --> E["E2E tests"] --> B["Build web"]
```

---

## 20. Deploy to AWS

> Build once, migrate first, roll back by itself.

```mermaid
flowchart LR
    CI["CI green<br/>on main"] --> O["OIDC login<br/>no keys"]
    O --> B["Build once<br/>tag = commit SHA"]
    B --> M["Migrations<br/>run once"]
    M --> R{"New tasks<br/>healthy?"}
    R -->|"yes"| OK(["Live"])
    R -->|"no"| RB(["Roll back<br/>automatically"])
```

---

## 21. ShipHub on AWS

> ECS on Fargate. Plan: [deploy/README.md](../deploy/README.md)

```mermaid
flowchart LR
    U(["Users"]) --> ALB["Load balancer<br/>/health/ready"]
    ALB --> API["api task"]
    API --> TRK["tracking-api task"]
    API --> CAR["carrier task"]
    API --> Q[["SQS"]]
    Q --> W1["api-worker task"]
    Q --> W2["tracking-worker task"]
    API --> RDS[("RDS PostgreSQL")]
    API --> MG[("MongoDB")]
    API --> S3[("S3")]
    SSM["SSM secrets<br/>by name"] -.-> API
    API -.-> CW["CloudWatch logs"]
```

---

## Questions?

Details: [ARCHITECTURE.md](../ARCHITECTURE.md) · [SECURITY_REVIEW.md](../SECURITY_REVIEW.md) · [ADRs](adr/) · [deploy/](../deploy/README.md)
