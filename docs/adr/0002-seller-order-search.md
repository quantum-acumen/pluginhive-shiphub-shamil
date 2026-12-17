# ADR 0002: Seller order search: database filters, OpenSearch free text

**Status:** Accepted, 2026-12-17. Supersedes [ADR 0001](0001-no-opensearch-in-production.md).

## Context

Sellers need to find their order items by status, carrier, tracking number and
order date, and by customer or product name. People mistype names
("customor 1" for Customer 1), and a `contains` match finds nothing for those.

ADR 0001 decided against OpenSearch, on the grounds that sellers don't need
fuzzy matching. Review feedback says they do, and asks for:

- an OpenSearch index of order documents, with the order ID as the document ID;
- fuzzy search on customer and product names;
- status, carrier, tracking-number and date filters answered by the database,
  backed by the indexes they need;
- the real database as the fallback when search is unavailable.

The data involved:

- `order_status_view` (MongoDB) is the read model: one document per order,
  `_id` = order ID, with each item's seller, status, carrier and tracking
  number. Order events keep it up to date.
- `orders` (OpenSearch) holds the same orders, with the items as `nested`
  documents. The same events feed it.

## Decision

One service (`getSellerItems`) serves `GET /search/orders` and the GraphQL
`sellerItems` query.

1. **Filters only** (status, carrier, tracking-number prefix, from/to, order ID):
   the query runs on MongoDB `order_status_view`. The seller and the filter sit
   in one `$elemMatch`, so both are equality bounds on the same array element
   of a compound index, with `createdAt` next in the index. Sort, skip and
   limit are then read straight from the index.

2. **Free text** (`search`, `customer`, `product`): OpenSearch answers the
   query, with the same filters as keyword/date clauses. `match` with
   `fuzziness: AUTO` covers the names; partial wildcards cover order IDs and
   tracking numbers. The response is one page of order IDs, plus the seller's
   matching item IDs from `inner_hits`. MongoDB then loads exactly those
   orders and items and checks the filters again, so the source of truth
   always decides what is shown.

3. **Fallback:** if OpenSearch is not configured or fails (any error,
   5 s timeout), the request runs as case 1, plus a case-insensitive
   `contains` regex on customer, product, order ID and tracking number. The
   result reports `source: "opensearch" | "database"`, and the failure is
   logged as `search.query.failed` with `outcome: fallback`.

4. **Paging by order.** A page holds `limit` orders, newest first. Each order
   lists only this seller's matching items, and `pageInfo.total` counts
   orders. Paging by item would mean `$unwind`-ing every item to count them,
   with no index help. In OpenSearch it would mean computing `inner_hits` for
   every candidate, which measured about 6 s at 1000 hits against about 0.1 s
   for one page of 20.

5. **Indexing:** `projectOrderStatus` writes the read model and then the
   index, with the same scripted upsert as before (a newer `statusEventAt`
   wins, so late events never overwrite fresher data).
   `shiphub_search_index_latency_seconds{index="orders"}` measures the time
   from the source write until OpenSearch acknowledges it. Measured p95 is
   0.4 s, and a new order is searchable 0.8–1.7 s after it is placed
   (index refresh is 1 s).

## Consequences

**Positive**
- Typos in customer and product names still find the order.
- Filters cost about the page size: 20 documents examined instead of a scan of
  all 20,000 orders, with no in-memory sort (`evidence/seller-items-explain.txt`).
- Search can fail without breaking the page: the database answers.
- The index can always be rebuilt from MongoDB/Postgres
  (`npm run search:rebuild-orders`).

**Negative**
- Another service to run and monitor, plus a second copy of order data that
  can lag behind (alert on `shiphub_search_index_writes_total{outcome="failure"}`).
- With the fallback active, typos no longer match, and a `contains` search
  scans the seller's orders (about 0.7–0.9 s at 11k orders, against 0.15–0.3 s
  through OpenSearch).
- `pageInfo.total` still counts every matching order, so it reads each one
  (the page itself does not): 1–11k documents per request at today's volume.
  If this grows, show an estimate or "more than N" instead of an exact total.
- `pageInfo.total` counts orders, not items. The UI shows item rows.
- Free-text results are listed newest first, not by relevance, so the list
  keeps one order whatever the filters.
