# PR 1 — Authentication foundation and canonical User model

**Depends on:** baseline monorepo import only  
**Merge order:** first

## Summary

Moves the CSV upload service's user schema into auth-service as the canonical `User` model. The model keeps the `users` MongoDB collection and adds the auth-specific `role` field. Auth endpoints now accept `name`, store bcrypt hashes, exclude password by default, and issue a shared JWT claim contract.

## Main changes

- Canonical User fields: `name`, `email`, `password`, `createdAt`, and `role`.
- Bcrypt hashing uses the same default cost factor as the supplied upload model (10 rounds).
- Legacy auth-service SHA-256 hashes are verified and upgraded to bcrypt after a successful login.
- Refresh, access, and password-reset tokens have distinct `tokenUse` claims.
- Active session checks and Redis token blacklist remain in auth-service.
- Admin listing now returns `name` rather than `username`.
- Password reset uses a short-lived, one-use reset token after OTP verification; it no longer requires the old password and revokes all sessions after a reset.
- SMTP credentials are read only from environment variables; no embedded credential is retained.
- Adds user migration scripts and auth-service Docker/test scaffolding.

## Migration commands

Same database:

```bash
MONGO_URI="<mongodb-uri>" npm --prefix services/auth-service run migrate:users
```

Different upload/auth databases: copy upload-owned collections first using PR 3's `migrate:upload-data` script after that script is introduced, then run `migrate:users`.

## Validation

- Auth model tests verify bcrypt storage, hidden password selection, unique email index, and role default.
- Auth API tests verify registration, login, the JWT claim contract, `/get-me`, and legacy SHA-256 upgrade.
- `node --check` passes for all auth-service JavaScript files.
