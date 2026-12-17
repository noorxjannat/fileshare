# PR 2 — API Gateway and local orchestration

**Depends on:** PR 1  
**Merge order:** second

## Summary

Adds a dedicated Express API Gateway. The gateway is the only public HTTP entry point and forwards requests to the two existing services without changing the CSV import implementation.

## Routes

- `/api/auth/*` and `/api/admin/*` → auth-service
- `/api/imports/*` → upload-service
- `/health` → aggregated auth/upload health

## Main changes

- Adds `http-proxy-middleware` routing, CORS allow-listing, request IDs, proxy timeouts, and 502 handling.
- Leaves request bodies unparsed at the gateway so multipart CSV uploads stream directly to upload-service.
- Adds Docker Compose for MongoDB, Redis, auth-service, upload-service, upload-worker, and API Gateway.
- Publishes only gateway port `8080`; service and worker ports remain internal.
- Adds `.env.example` and a Postman collection.

## Validation

- Gateway tests use mock upstream HTTP servers to verify route preservation, request IDs, multipart body forwarding, health aggregation, and 404 handling.
- `docker-compose.yml` parses as YAML.
- `node --check` passes for all gateway JavaScript files.
