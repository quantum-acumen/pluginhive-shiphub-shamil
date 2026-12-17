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

One service (`getSellerItems`) serves `GET /search/orders` and the GraphQL from opensearch and fallback to mongodb+pg data
`sellerItems` query.

## Reason

Now user need more filter for easly identify the resources, to speed up the filteration and unload it from our api we need opensearch, now user get fast filteration, server can server more req with out overload.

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
