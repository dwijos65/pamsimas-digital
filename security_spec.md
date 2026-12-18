# Security Specification — PAMSIMAS Digital Multi-Tenant

## 1. Data Invariants

1. **Activation Code Binding**: A buyer cannot create a `tenants/{tenantId}` document without atomically claiming an `unused` `activationCodes/{codeKey}` document in the same transaction (`existsAfter` / `getAfter` mutual verification), and `tenant.name` + `tenant.slug` MUST match `activationCode.boundVillageName` + `activationCode.targetSlug`.
2. **One-Time Use**: Once an `activationCodes/{codeKey}` transitions from `unused` to `used`, no non-Seller user can update or re-claim it.
3. **Instant Seller Suspension**: When the Seller sets `tenants/{tenantId}.status = 'disabled'`, all reads and writes on `/tenants/{tenantId}/periods/*` and `/tenants/{tenantId}/periods/*/chunks/*`, as well as writes to `/publicTenants/{slug}` and public chunk reads on `/publicTenants/{slug}/chunks/*`, MUST be immediately denied.
4. **Strict Tenant Isolation**: Buyer A (`ownerUid == uidA`) can never read, list, create, update, or delete `tenants/{tenantB}` or any subcollection under `tenants/{tenantB}`.
5. **PII Separation**: Public villager lookup documents (`/publicTenants/{slug}` and `/publicTenants/{slug}/chunks/{chunkId}`) contain zero PII (`ownerEmail`, `noWa`, private Seller notes).
6. **Verified Seller Identity**: Seller email checks strictly enforce `request.auth.token.email_verified == true`.
7. **Server Timestamps & Immutability**: `createdAt`, `updatedAt`, and `claimedAt` must equal `request.time`. Ownership and binding keys (`ownerUid`, `tenantId`, `activationCodeId`, `slug`, `createdAt`) are immutable after creation.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)

1. **Unauthenticated Tenant Create**: Unauthenticated user tries to `create` `/tenants/fake_tenant` -> Denied (`isSignedIn()` fails).
2. **Self-Issued Tenant Without Code**: Authenticated user tries to `create` `/tenants/free_tenant` with a fabricated `activationCodeId` not marked `unused` -> Denied (`exists()`/`get()` check fails).
3. **Village Name Tampering on Activation**: Buyer claims code bound to `"PAMSIMAS RW 05"`, but sets `tenant.name = "Desa Lain"` -> Denied (`boundVillageName == incoming().name` fails).
4. **Double Claim / Replay Attack**: Second user tries to `update` an already `used` `activationCodes/{codeKey}` -> Denied (`existing().status == 'unused'` fails).
5. **Disabled Code Bypass**: Buyer tries to claim an activation code whose status was set to `disabled` by Seller -> Denied.
6. **Self-Reactivation**: Disabled buyer tries `updateDoc` on `/tenants/{tenantId}` setting `status: 'active'` -> Denied (`existing().status == 'active'` and `affectedKeys` forbid changing `status`).
7. **Shadow Field Injection**: Buyer adds `isSeller: true` or `freePlan: true` to `/tenants/{tenantId}` -> Denied (`keys().hasOnly(...)` / `affectedKeys().hasOnly(...)` fails).
8. **Cross-Tenant Read/Write**: Buyer A tries `getDoc` or `setDoc` on `/tenants/{tenantB}/periods/jan/chunks/chunk_0` -> Denied (`Master Gate` `ownerUid == request.auth.uid` fails).
9. **Blanket Tenant List Scraping**: Buyer tries `getDocs(collection(db, 'tenants'))` without `where('ownerUid', '==', uid)` -> Denied (`allow list` enforces `resource.data.ownerUid == request.auth.uid`).
10. **Blanket Activation Code Enumeration**: Buyer or guest tries `getDocs(collection(db, 'activationCodes'))` -> Denied (`allow list` restricted to `isSeller()`).
11. **Email Spoofing Attack**: Attacker signs up with Seller email where `email_verified == false` and tries `list` on `activationCodes` -> Denied (`request.auth.token.email_verified == true` fails).
12. **PII / Timestamp Forgery / Oversized Payload**: Buyer spoofs `updatedAt: new Date('2099-01-01')`, or injects >100 rows in a chunk, or publishes a `publicTenants/{slug}` belonging to another `tenantId` -> Denied.
