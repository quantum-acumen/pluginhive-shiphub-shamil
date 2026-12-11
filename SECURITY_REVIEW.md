
# Security & Architecture Implementation Summary

### 1. Authentication & Authorization

- Implemented authentication and role-based access control (RBAC).
- Protected GraphQL resolvers using `requireAuth` and `requireRole` middleware/guards.
- Authorization decisions use the authenticated request context rather than trusting client-supplied identity or role information.
- Seller-specific operations derive the seller ID from the authenticated context to enforce tenant-level data isolation.

### 2. Seller Ownership & Access Control

- Seller ownership is enforced by deriving `sellerId` from the authenticated context (`authContext`).
- Seller-specific database queries use the authenticated seller ID rather than accepting arbitrary seller IDs from clients.
- Ownership checks are performed before allowing access to seller-owned resources.
- Resource identifiers supplied by clients are not treated as proof of ownership.

### 3. Input Validation

- Implemented a common request body validator (`validateReqBody`) to validate request body structure, required fields, and expected data types.
- Added recursive detection of dangerous object keys, including `__proto__`, `constructor`, and `prototype`.
- Implemented a dedicated order creation validator (`validateNewOrder`) to enforce domain-specific business rules and field constraints.
- Validation is applied at API boundaries to reject malformed or invalid input.

**Important:** Request validation is not HTML sanitization or a complete injection-prevention mechanism. HTML and script-like strings are not automatically removed by the common validator. Output encoding and context-specific input handling are used to address these risks.

### 4. Database Queries & Injection Prevention

- SQL queries use parameterized values for user-supplied data.
- Dynamic SQL identifiers, such as column names, must use fixed values or explicit allowlists rather than direct user input.
- The quote ownership/existence lookup uses a fixed `SELECT 1` query instead of dynamically concatenating requested column names.
- MongoDB queries should construct filters explicitly from validated fields rather than passing arbitrary client-controlled objects directly into database queries.

**Important:** Parameterization protects query values, but does not automatically make dynamically constructed SQL identifiers safe. NoSQL injection prevention also depends on how query filters are constructed.

### 5. Webhook Signature Verification

- Implemented webhook signature verification using HMAC.
- Validates webhook timestamps to reduce the risk of replay attacks.
- Removes the `sha256=` prefix from incoming signature headers before verification.
- Verifies the signature against the expected HMAC digest generated using the raw webhook body and configured carrier secret.
- Rejects invalid signatures and expired webhook timestamps.

### 6. API Rate Limiting

- Configured API rate limiting using `express-rate-limit`.
- Applies request limits to protect sensitive endpoints against brute-force attempts and excessive traffic.
- Uses appropriate request identification strategies for rate-limit key generation.

### 7. Error Handling

- Implemented centralized error-handling middleware.
- Returns consistent structured responses for known operational errors.
- Unexpected errors return a generic `500 Internal Server Error` response without exposing internal implementation details.
- Added custom error utilities (`app.errors`) that produce formatted `GraphQLError` instances for GraphQL resolvers.
- Uses a dedicated `HttpError` class for REST endpoints.

### 8. Environment, Secrets & Tooling Configuration

- Configured environment loading through dedicated environment files.
- Supports environment-specific configuration for development and testing.
- Sensitive credentials are supplied through environment variables or configured secret files rather than hardcoded application values.
- Environment file resolution is relative to the configuration module rather than dependent on the process working directory.
- Configured ESLint for code quality and security-related checks.
- Configured Vite for frontend development and API proxying.
- Uses Docker Compose to manage application services and isolate the E2E testing environment from development.
