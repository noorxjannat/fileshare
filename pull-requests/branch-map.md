# Git branch map

The companion Git bundle contains these refs:

| Purpose | Branch | Base |
|---|---|---|
| Imported baseline | `base-existing-services` | Existing two-service code |
| PR 1 | `pr-1-auth-foundation` | `base-existing-services` |
| PR 2 | `pr-2-api-gateway` | `pr-1-auth-foundation` |
| PR 3 / final | `pr-3-service-integration` | `pr-2-api-gateway` |
| Final integrated branch | `main` | Same commit as PR 3 |

Push the three PR branches in order and open each PR against the previous branch. See the root README for exact Git commands.
