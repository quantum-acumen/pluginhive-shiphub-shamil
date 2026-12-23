## Seller order search: `GET /search/orders` (review follow-up)

Run locally on the dev stack (`docker compose up`), against MongoDB 8.3 and OpenSearch 2.19.
Data: the 5,000 seeded orders plus 15,000 demo orders with realistic names, statuses, carriers
and tracking numbers (`node scripts/seed-search-demo.js`). That makes 20,010 orders; seller 2 has
11,263 of them. Full outputs:

- `evidence/seller-items-explain.txt`: MongoDB query analysis, before and after the indexes, per filter
- `evidence/search-evidence.txt`: index, filter search + explain(), typo searches, fallback, indexing latency
- `docs/adr/0002-seller-order-search.md`: the decision (supersedes ADR 0001)

### What changed
- `GET /search/orders` (seller only) and the GraphQL `sellerItems` query now call one service,
  `getSellerItems`. Filters: `status`, `carrier`, `trackingNumber` (prefix), `from`/`to` (order date,
  `YYYY-MM-DD`), `orderId`, `search`, `customer`, `product`, `page`, `limit`.
- Filters only → MongoDB `order_status_view`, using 4 new compound indexes.
  Free text → OpenSearch `orders` (fuzzy), then MongoDB loads that page of orders and checks the filters again.
  If OpenSearch is down → MongoDB with `contains` matching. The response says `source: opensearch | database`.
- Pages are by order (`pageInfo.total` = orders). Each order lists only this seller's matching items,
  so sibling items from other sellers or other statuses never appear.
- The read model now also stores each item's `type` and pickup address (`npm run db:rebuild-view` backfills them).
- Web: the seller orders page uses `/search/orders`. New filters: customer, product, tracking no.,
  carrier, date from/to. New columns: date, carrier, tracking no.

### 1. Filter search with explain()
`GET /search/orders?status=IN_TRANSIT&carrier=SWIFT_POST&from=2026-10-18&to=2026-12-17`
→ `200`, `source: "database"`, 380 orders, **39 ms**.

MongoDB `explain("executionStats")` of that query:
```
plan:   LIMIT > PROJECTION_SIMPLE > FETCH > IXSCAN(seller_status_created)
bounds: items.sellerId ["2","2"], items.status ["IN_TRANSIT","IN_TRANSIT"], createdAt (2026-12-18, 2026-10-18]
stats:  nReturned=5 keysExamined=7 docsExamined=7, no SORT stage
```

Before vs after the indexes (page of 20 orders, seller 2):

| filter | before | after | docs examined | ms |
|---|---|---|---|---|
| no filter | SORT > COLLSCAN | IXSCAN(seller_created) | 20010 → 20 | 103 → 9 |
| status | SORT > COLLSCAN | IXSCAN(seller_status_created) | 20010 → 20 | 31 → 1 |
| carrier | SORT > COLLSCAN | IXSCAN(seller_carrier_created) | 20010 → 20 | 31 → 1 |
| tracking no. prefix | SORT > COLLSCAN | IXSCAN(seller_tracking) | 20010 → 2 | 42 → 4 |
| date range | SORT > COLLSCAN | IXSCAN(seller_created), createdAt bounds | 20010 → 20 | 42 → 2 |
| status + carrier + date | SORT > COLLSCAN | IXSCAN(seller_status_created) | 20010 → 30 | 23 → 1 |
| page 10, status | SKIP > SORT > COLLSCAN | SKIP > IXSCAN(seller_status_created) | 20010 → 200 | 32 → 4 |

Known cost: `pageInfo.total` still reads every matching order (11,263 with no filter, 1,518 for one
status). The page itself does not. See ADR 0002, "Negative".

The same filters also run inside OpenSearch when free text is present
(`status + carrier + date + search=mug`): 39 hits in 228 ms. `explain()` shows the filters as
non-scoring and the score coming from the nested `items.name:mug` match.

### 2. Typo-based free-text search
| request | correct value | source | result | ms | matched terms (explain) |
|---|---|---|---|---|---|
| `search=Kvaya Plilai` | Kavya Pillai | opensearch | 12 orders | 324 | `customer:kavya`, `customer:pillai` |
| `product=Lether T-hirt` | Leather T-Shirt | opensearch | 30 orders | 145 | `items.name:leather`, `items.name:t`, `items.name:shirt` |
| `customer=Kvaya Plilai&product=Lether T-hirt&status=IN_TRANSIT` | both | opensearch | 1 order (DEMO-000003) | 172 | both of the above |

### 3. Fallback (OpenSearch unreachable)
Same service call, with the search client pointed at a closed port:

| filters | source | result | ms |
|---|---|---|---|
| `search=Kavya Pillai` | database | 12 orders (same as above) | 891 |
| `search=Kvaya Plilai` (typo) | database | 0. Expected: the fallback is `contains`, with no typo tolerance | 673 |
| `status+carrier+date` | database | 380 orders | 15 |

Logged as `search.query.failed`, `outcome: fallback`, `index: orders`.

### 4. Indexing latency
Five orders placed through the API (`createOrder`), then searched as the seller with a typo
("Shoper") until they showed up: **visible after 0.82–1.70 s** (index refresh interval is 1 s).
```
shiphub_search_index_latency_seconds_sum{service="shiphub-api",index="orders",operation="create"} 0.636
shiphub_search_index_latency_seconds_count{service="shiphub-api",index="orders",operation="create"} 5
p95 (Prometheus, 5m): histogram_quantile(0.95, ... {index="orders"}[5m]) = 0.40 s
```

### Tests
`npm test`: 195 tests, 194 pass, 0 fail (1 todo, unchanged). New: `tests/seller-items.test.js`
(routing: filters only → DB; free text → OpenSearch then DB; no match; OpenSearch down → DB;
filter validation) and `tests/seller-items-query.test.js` (index-friendly query shape, one index
per filter). `tests/order-search.test.js` is updated for the new query.

### Reproduce
```
docker compose exec -T api node scripts/seed-search-demo.js            # demo data (--remove to undo)
docker compose exec -T -e LOG_LEVEL=error api node scripts/explain-seller-items.js > evidence/seller-items-explain.txt
docker compose exec -T -e LOG_LEVEL=error api npm run -s search:evidence > evidence/search-evidence.txt
```
