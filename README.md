# Auth + CSV Import Microservices

This repository combines the supplied authentication backend and CSV background-import service behind one API Gateway. The original import/worker pipeline is retained; authentication ownership is moved to `auth-service`.

## Architecture

```text
                         Web / Mobile Client
                                 |
                                 v
                      API Gateway :8080
                       /               \
          /api/auth, /api/admin      /api/imports
                    |                     |
                    v                     v
          Authentication Service     Upload API Service
                 :3001                    :3002
                    |                     |
                    |                BullMQ Queue
                    |                     |
                    |                     v
                    |              Import Worker
                    |                     |
                    +----------+----------+
                               |
                 +-------------+-------------+
                 |                           |
              MongoDB                      Redis
          users, sessions          auth keys + BullMQ queue
```

Only the gateway publishes a host port. Auth and upload services are reachable on the private Docker network. The worker has no inbound HTTP port.

### Service ownership

| Component | Owns | Does not own |
|---|---|---|
| API Gateway | Routing, CORS, request IDs, aggregated health | User records, passwords, import jobs |
| Auth service | User model, password hashing, sessions, JWT issuance, roles, password reset | CSV parsing and import state |
| Upload service | CSV validation/upload, ImportJob, ImportedRecord, import history | Registration, login, user profile, password storage |
| Import worker | BullMQ processing, Cloudinary download, CSV streaming, retry/idempotency | Public HTTP endpoints |

The services currently use one MongoDB database/cluster but own separate collections. This is a deliberate first integration step that avoids introducing distributed transactions or a second database migration. The `users` and `sessions` collections are owned by auth-service; `importjobs` and `importedrecords` are owned by upload-service. The `user` fields on import documents are ObjectId references only; upload-service does not query or populate the User model.

## Pull request sequence

Merge these three PRs in order. The repository history and the `pull-requests/` directory contain the corresponding commit/patch material.

### PR 1 — Authentication foundation and canonical User model

**Goal:** Make the upload service's user schema the canonical auth-service schema while preserving auth features.

- Replace `username` as the canonical profile field with `name`.
- Keep `email`, bcrypt-hashed `password`, `createdAt`, and password exclusion from default queries as defined by the upload service model.
- Retain the auth service's `role` field (`user` / `admin`) as an auth-specific extension.
- Keep the MongoDB collection name `users`, so existing references and documents are not silently moved to a new collection.
- Issue access tokens with the common `sub`, `sessionId`, and `tokenUse: access` claims; refresh tokens use `tokenUse: refresh`.
- Add legacy compatibility: old SHA-256 password hashes are checked once and upgraded to bcrypt after a successful login.
- Add migration scripts for existing auth users and for copying upload-service users when the two services used different databases.
- Remove the hard-coded SMTP credential from the email service; SMTP configuration is environment-only.

### PR 2 — API Gateway and local orchestration

**Goal:** Introduce one public entry point without changing upload business logic.

- Route `/api/auth/*` and `/api/admin/*` to auth-service.
- Route `/api/imports/*` to upload-service.
- Preserve request paths, authorization headers, cookies, and multipart bodies.
- Do not parse upload request bodies at the gateway; CSV multipart requests are proxied as streams.
- Add request IDs, CORS allow-listing, downstream error handling, and aggregated `/health`.
- Add Docker Compose for MongoDB, Redis, auth-service, upload-service, worker, and gateway. Only port `8080` is published.

### PR 3 — Remove duplicate auth and complete service integration

**Goal:** Make auth-service the only identity provider.

- Remove upload-service's duplicate register/login/me endpoints and User model.
- Validate auth-service access tokens in upload-service.
- Check shared Redis blacklist and session-revocation keys so logout/logout-all/password reset take effect for upload requests too.
- Keep import job ownership checks scoped by the authenticated `sub` claim.
- Adapt import/worker tests to use the auth-service token contract rather than creating users through upload-service.
- Keep the CSV queue, Cloudinary storage, streaming parser, idempotent writes, retry logic, and worker behavior intact.

## API routes

All public requests go through `http://localhost:8080`.

### Authentication service

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create a user and issue access/refresh tokens |
| POST | `/api/auth/login` | Authenticate and issue tokens |
| GET | `/api/auth/get-me` | Get the current user's profile |
| POST | `/api/auth/refresh-token` | Rotate refresh token and issue a new access token |
| POST | `/api/auth/logout` | Revoke the current session |
| POST | `/api/auth/logout-all` | Revoke all sessions for the user |
| POST | `/api/auth/forgot-password` | Send a short-lived OTP if the account exists |
| POST | `/api/auth/verify-otp` | Verify OTP and issue a password-reset token |
| POST | `/api/auth/reset-password` | Reset password using the password-reset token |
| GET | `/api/admin/users` | Admin-only paginated user listing |

Password reset flow: call `forgot-password` with `{ "email": "alex@example.com" }`, call `verify-otp` with `{ "email": "alex@example.com", "otp": "123456" }`, then call `reset-password` with `Authorization: Bearer <resetToken>` and `{ "newPassword": "a-new-strong-password" }`. OTP verification returns a short-lived, one-use reset token; the reset endpoint no longer requires the old password. Resetting the password revokes all active sessions.

Registration payload:

```json
{
  "name": "Alex Morgan",
  "email": "alex@example.com",
  "password": "a-strong-password"
}
```

For a transition period, `username` is accepted as an alias for `name` on registration. New responses always return `name`.

### Upload service

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/imports` | Upload a CSV using multipart field `file`; returns `202` when queued |
| GET | `/api/imports` | List the authenticated user's imports (`page`, `limit`) |
| GET | `/api/imports/:jobId` | Get one of the authenticated user's import statuses |

Every upload request requires `Authorization: Bearer <accessToken>`. The file limit defaults to 4 MB (`MAX_FILE_SIZE_MB`).

## Shared JWT contract

Auth-service is the only service that issues access tokens. Both services verify HS256 signatures using the same `JWT_SECRET`.

Access token claims:

```json
{
  "sub": "<user ObjectId>",
  "sessionId": "<session ObjectId>",
  "tokenUse": "access"
}
```

Refresh tokens use `tokenUse: refresh`; password-reset tokens use `tokenUse: password-reset`. Upload-service accepts only access tokens with a non-empty `sub` and `sessionId`.

Auth-service checks the active MongoDB session and Redis blacklist. Upload-service checks the Redis keys written by auth-service:

- `auth:blacklist:<sha256(token)>`
- `auth:revoked-session:<sessionId>`

The shared Redis checks allow logout and logout-all to invalidate upload requests without making upload-service read the auth-service session collection. If Redis is unavailable, upload authentication fails closed with `503`.

## Run locally with Docker Compose

1. Copy `.env.example` to `.env`.
2. Set a random `JWT_SECRET` of at least 32 characters.
3. Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.
4. Set SMTP values if password-reset email delivery is required.
5. Start the stack:

```bash
cp .env.example .env
docker compose up --build
```

The public API is available at `http://localhost:${GATEWAY_HOST_PORT:-8080}`; gateway health is `http://localhost:${GATEWAY_HOST_PORT:-8080}/health`.

To stop the stack:

```bash
docker compose down
```

To remove local MongoDB and Redis volumes as well (destructive):

```bash
docker compose down -v
```

## Existing user-data migration

**Take a database backup before running any migration.** Do not run migration scripts against production until you have verified the source and target database URIs.

### Case A: both original services already used the same MongoDB database

Run the auth schema migration against that database:

```bash
MONGO_URI="<your-mongodb-uri>" npm --prefix services/auth-service run migrate:users
```

It copies legacy `username` into `name`, removes the legacy username field/index, and ensures the unique email index. Existing SHA-256 auth passwords cannot be converted without the user's plaintext password; they are upgraded to bcrypt after the user's next successful login.

### Case B: upload-service users are in a different MongoDB database

Copy the upload-service-owned collections (`users`, `importjobs`, and `importedrecords`) into the auth-service database while preserving every `_id`. Preserving IDs keeps existing `ImportJob.user`, `ImportedRecord.user`, and `ImportJob._id` references valid.

```bash
SOURCE_UPLOAD_MONGO_URI="<upload-db-uri>" \
TARGET_AUTH_MONGO_URI="<auth-db-uri>" \
npm --prefix services/auth-service run migrate:upload-data
```

Then run `migrate:users` against the target auth database. The copy script stops on duplicate-email conflicts where the source and target use different user ObjectIds; resolve those account mappings manually before retrying. It does not silently merge accounts by email. Documents with matching `_id` values are treated as already present and are not duplicated.

After migration, configure both services with the same target `MONGO_URI`. Existing access/refresh tokens issued by either original service use older claim formats and will not be accepted by the integrated services; clients must sign in again through `/api/auth/login` to receive a new access token and refresh cookie.

## Tests

The tests require a MongoDB test database and Redis. Upload tests mock Cloudinary; no real Cloudinary upload is performed by the test suite.

```bash
# API gateway tests (uses local mock upstreams; no MongoDB/Redis required)
cd services/api-gateway
npm install
npm test

# Auth service tests
cd ../auth-service
npm install
MONGO_URI="mongodb://127.0.0.1:27017/platform_auth_test" \
REDIS_URL="redis://127.0.0.1:6379" \
JWT_SECRET="test-secret-that-is-at-least-thirty-two-characters" \
npm test

# Upload service tests
cd ../upload-service
npm install
MONGO_URI="mongodb://127.0.0.1:27017/platform_upload_test" \
REDIS_URL="redis://127.0.0.1:6379" \
JWT_SECRET="test-secret-that-is-at-least-thirty-two-characters" \
npm test
```

The test database names should be isolated from development/production. Do not run test cleanup against a production database.

## Environment variables

See `.env.example` for the full local configuration. Important values:

- `JWT_SECRET`: same strong secret in auth-service and upload-service.
- `MONGO_URI`: same MongoDB database URI in this first integration version.
- `REDIS_URL`: same Redis endpoint/database for BullMQ and auth token revocation.
- `AUTH_SERVICE_URL`, `UPLOAD_SERVICE_URL`: gateway-to-service URLs; set by Compose in the provided stack.
- `CLOUDINARY_*`: required by upload-service and worker.
- `SMTP_*`: required only for password-reset email delivery.

Never commit `.env` or credentials. The supplied archives included local environment files and an embedded SMTP credential in the original mailer; the integrated source intentionally excludes those files and reads mail credentials only from environment variables. Rotate any real credentials that were present in the original archives.

## Creating the three pull requests

The companion Git bundle contains these branches:

- `base-existing-services` — imported baseline containing the two supplied services.
- `pr-1-auth-foundation` — PR 1 commit.
- `pr-2-api-gateway` — PR 2 commit, based on PR 1.
- `pr-3-service-integration` — PR 3 commit, based on PR 2.
- `main` — final integrated state.

Clone the bundle, add your GitHub repository as `origin`, and push the branches in order:

```bash
git clone merged-microservices.bundle merged-microservices
cd merged-microservices
git remote add origin <your-repository-url>
git push -u origin pr-1-auth-foundation
git push -u origin pr-2-api-gateway
git push -u origin pr-3-service-integration
```

Open the PRs with these base/head pairs:

1. `base-existing-services` ← `pr-1-auth-foundation`
2. `pr-1-auth-foundation` ← `pr-2-api-gateway`
3. `pr-2-api-gateway` ← `pr-3-service-integration`

If you prefer patch files, apply the three files in `pull-requests/patches/` in numeric order from the baseline monorepo:

```bash
git am pull-requests/patches/0001-*.patch
git am pull-requests/patches/0002-*.patch
git am pull-requests/patches/0003-*.patch
```
