## Do we need OpenSearch in production for ShipHub today?
    Yes, specifically for fuzzy free-text search. Structured filters (status, carrier, tracking number, date) are already fast enough using database indexes (examining ~20 rows/documents per page). However, sellers frequently mistype customer and product names, and standard database contains queries return zero results for typos. OpenSearch solves typo tolerance while keeping the database as a safe fallback.

## What situation or condition would make you change this decision?
    I would reverse this decision and remove OpenSearch if:
    1. Low usage vs. operational cost: Metrics show sellers rarely use free-text name search with typos, making the extra infrastructure overhead and memory footprint unjustifiable.
    2. Sync complexity outweighs benefit: Index lag or dual-write failures between MongoDB/PostgreSQL and OpenSearch cause frequent stale search results for sellers.
    3. Database-native fuzzy search becomes sufficient: If we consolidate order search data into PostgreSQL and pg_trgm (trigram indexing) meets our latency targets (<300ms) at current volume (~11k–20k orders) without needing a separate search cluster.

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

## Decision

A single service (`getSellerItems`) backs both `GET /search/orders` and the GraphQL `sellerItems` query:

- **Free-text search (customer/product names):** Routed to OpenSearch using fuzzy matching, returning matching order IDs.
- **Structured filters (status, carrier, tracking number, order date):** Answered directly by the database using dedicated composite indexes.
- **Indexing:** Order changes are synced to OpenSearch (indexed by order ID) with failure metrics tracked via `shiphub_search_index_writes_total`.
- **Fallback:** If OpenSearch is unreachable or times out, `getSellerItems` automatically falls back to MongoDB/PostgreSQL `contains` queries so seller workflows never break.

## Reason

Database indexes already solve structured filtering efficiently (scanning ~20 records per page instead of all 20,000 orders). However, database `contains` queries fail when sellers make spelling mistakes in customer or product names, and full-collection regex/substring scans degrade to ~0.7–0.9s at 11k orders. Offloading fuzzy text matching to OpenSearch brings search latency down to ~0.15–0.3s and handles typos accurately, while keeping the database as a zero-downtime fallback.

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
