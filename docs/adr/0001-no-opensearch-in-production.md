## Remove Opensearch integration on production

**Status:** Superseded by [ADR 0002](0002-seller-order-search.md) (2026-12-17).


### Context
Seller shipments list need complicated filtering.

### Decision
We will not go forward with opensearch on production.

### Reason
We dont need forign table item need in the shipments list or Our seller dont need fuzzy matchings, so openseach is overkilling for our
project.

### Consequences
 **Positive**
 * No extra complications or computional power or integration needed.

 **Negetive**
 * If  DB overloaded user may feel slow.


