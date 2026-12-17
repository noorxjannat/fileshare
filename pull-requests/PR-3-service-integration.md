# PR 3 — Remove duplicate upload auth and complete integration

**Depends on:** PR 2  
**Merge order:** third

## Summary

Makes auth-service the only identity provider. Upload-service no longer registers users or owns a User model. It accepts only auth-service access tokens and uses shared Redis revocation markers so logout and password resets are reflected in upload requests.

## Main changes

- Removes upload-service `/api/auth/*` routes, auth controller, and duplicate User model.
- Keeps upload ownership as ObjectId values in `ImportJob.user` and `ImportedRecord.user`; no cross-service User population is used.
- Upload middleware requires `sub`, `sessionId`, and `tokenUse: access` and checks token/session revocation in Redis.
- Auth-service writes the same Redis revocation keys on logout, logout-all, and password reset.
- Moves the shared email validation expression into upload-service's local validation utility so CSV parsing no longer imports the User model.
- Reworks upload tests to use signed auth-service-contract tokens instead of creating users in upload-service.
- Adds a migration script that copies `users`, `importjobs`, and `importedrecords` between databases while preserving ObjectIds.
- Replaces the original standalone/Vercel worker deployment assumptions with Docker API/worker images and root Compose orchestration.

## Migration commands

If both services already use one database, run only `migrate:users`.

If they use separate databases:

```bash
SOURCE_UPLOAD_MONGO_URI="<upload-db-uri>" \
TARGET_AUTH_MONGO_URI="<auth-db-uri>" \
npm --prefix services/auth-service run migrate:upload-data

MONGO_URI="<auth-db-uri>" npm --prefix services/auth-service run migrate:users
```

The script preserves `_id` values and stops on conflicting user emails or conflicting references. Back up both databases before running it.

## Validation

- Upload auth middleware tests cover missing, malformed, expired, blacklisted, revoked-session, and valid tokens.
- Existing CSV import, Cloudinary, reliability, and worker tests are retained and adapted to the shared JWT contract.
- `node --check` passes for all service JavaScript files.
- Package manifests, Postman collection JSON, and Compose YAML parse successfully.
