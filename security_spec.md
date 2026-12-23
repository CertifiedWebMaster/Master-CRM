# OmniReach Security Specification (Payload-First TDD)

## 1. Data Invariants
1. Every business record (`contacts`, `conversations`, `timeline`, `callAttempts`, `campaigns`, `appointments`, `tasks`, `automations`, `suppression`, `phoneNumbers`, `auditLogs`) belongs strictly under `/tenants/{tenantId}/...`.
2. Only verified authenticated members listed under `/tenants/{tenantId}/members/{request.auth.uid}` (or the bootstrapped verified Super Admin `floridaroofconsultants@gmail.com`) may read or write records inside that tenant.
3. Cross-tenant reads and writes MUST return `PERMISSION_DENIED`.
4. User profiles `/users/{uid}` contain PII (`email`) and are readable/writable only by the owning UID or verified Super Admin.
5. `auditLogs` are append-only (no client `update` or `delete`).
6. Document IDs must match `^[a-zA-Z0-9_-]{1,128}$` on all single-document operations.
7. Creation and update timestamps MUST equal `request.time`.
8. Immutable identity fields (`ownerUid`, `createdByUid`, `createdAt`, `uid`) cannot change on update.

## 2. The "Dirty Dozen" Attack Payloads
1. **Cross-Tenant Read**: Authenticated user in `tn_A` reads `/tenants/tn_B/contacts/ct_1` → DENIED.
2. **Unverified Admin Spoof**: Token has `email: "floridaroofconsultants@gmail.com"` and `email_verified: false` listing `/tenants` → DENIED.
3. **Self-Role Escalation**: `salesperson` updates `/tenants/tn_A/members/{uid}` changing `role` to `"owner"` → DENIED.
4. **Shadow Field Injection**: Create contact with extra field `"isVerified": true` → DENIED (`hasOnly`).
5. **Poisoned Document ID**: Create contact with 200-char ID or `"bad/id!"` → DENIED (`isValidId`).
6. **Client Timestamp Forgery**: Create contact with `createdAt: "2020-01-01T00:00:00Z"` → DENIED (`== request.time`).
7. **Owner Reassignment**: Update tenant changing `ownerUid` to another user → DENIED.
8. **Blanket User List**: Non-admin executes `list /users` → DENIED.
9. **Audit Log Tampering**: Owner tries to `update` or `delete` `/tenants/tn_A/auditLogs/log_1` → DENIED.
10. **PII Leak**: Authenticated non-owner reads `/users/other_uid` → DENIED.
11. **Value Poisoning**: Update contact setting `leadScore: "99999"` (string) or `fullName` > 120 chars → DENIED (`isValidContact`).
12. **Orphan Member Hijack**: User creates `/tenants/tn_other/members/{myUid}` where `tn_other.ownerUid != myUid` → DENIED.
