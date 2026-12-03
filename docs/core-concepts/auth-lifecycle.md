# Authentication & Security Lifecycle

Sagana Backend delegates user identity, authentication, session security, and credential management to **Clerk** via `@clerk/backend`, and hydrates an in-memory session context for every authenticated request.

---

## 🔒 Global Protection Model

By default, **every route in the backend is guarded and private**. 

The [`ClerkAuthGuard`](../../src/core/guards/clerk-auth.guard.ts) is registered as a global guard in [`AppModule`](../../src/app.module.ts):

Swagger at `/docs` labels each endpoint by access:

1. **Public**: `@Public()` bypasses the Clerk guard; no token is required.
2. **Shared**: a valid Clerk bearer token is required. Operators, admins, and superadmins can call these endpoints, subject to barangay scoping.
3. **Operator**: a valid token and `@OperatorOnly()` (`OperatorGuard`) are required.
4. **Admin**: a valid token and `@AdminOnly()` (`AdminGuard`) are required. Allows both `admin` and `superadmin` roles, but blocks `admin` accounts with `status === 'pending'` (`403 Password change required`).
5. **Superadmin**: a valid token and `@SuperAdminOnly()` (`SuperAdminGuard`) are required. Restricts access strictly to `role === 'superadmin'`.

In Swagger, select **Authorize** and enter a Clerk token to call protected endpoints. Labels and lock icons document the guards; they do not enforce permissions.

```typescript
// app.module.ts
providers: [
  {
    provide: APP_GUARD,
    useClass: ClerkAuthGuard,
  },
]
```

---

## 🧭 Authentication & Request Hydration Lifecycle

When a client makes a request with a Clerk Bearer token, `ClerkAuthGuard` verifies the cryptographic signature and immediately hydrates the request with the user's database state (`role`, `barangayId`, `status`) at the authentication boundary.

```mermaid
flowchart TD
    Client["1. 📱 Client sends Request<br/>Authorization: Bearer &lt;jwt | dev_*&gt;"] --> Guard["2. ClerkAuthGuard Intercepts"]
    Guard --> CheckPublic{"Has @Public() metadata?"}
    
    CheckPublic -->|YES| Allow["✅ Allow Request (e.g. /health)"]
    CheckPublic -->|NO| CheckToken{"Bearer Token Present?"}
    
    CheckToken -->|NO| ErrMissing["❌ 401 Unauthorized (Missing Token)"]
    CheckToken -->|YES| DevBypass{"NODE_ENV=development &<br/>ENABLE_DEV_AUTH_BYPASS=true &<br/>dev_* token?"}
    DevBypass -->|YES| DevLookup["Resolve dev_superadmin / dev_admin / dev_operator<br/>(dev_superadmin never falls back to operator)"]
    DevBypass -->|NO| VerifyJWT["Verify JWT via Clerk SDK & CLERK_SECRET_KEY"]
    
    VerifyJWT --> CheckValid{"Is Token Valid?"}
    CheckValid -->|Invalid / Expired| ErrInvalid["❌ 401 Unauthorized (Invalid Token)"]
    CheckValid -->|Valid| QueryDB["Query PostgreSQL (Indexed PK Lookup)<br/>prisma.user.findUnique(id)"]
    
    QueryDB --> UserExists{"User exists in DB?"}
    UserExists -->|YES| Attach["Attach Hydrated Context<br/>req.user = { id, role, barangayId, status }"]
    UserExists -->|NO| JITSync["Trigger Clerk JIT Sync<br/>UsersService.getProfile(id)"]
    JITSync --> Attach
    DevLookup --> Attach
    
    Attach --> RoleGuards{"Route Role Guard?"}
    RoleGuards -->|"@SuperAdminOnly()"| SAGuard{"role === 'superadmin'?"}
    SAGuard -->|No| Err403["❌ 403 Forbidden"]
    SAGuard -->|Yes| Handler["3. Controller Handler Executes"]
    RoleGuards -->|"@AdminOnly()"| AdminGuard{"role in ['admin','superadmin']<br/>& not pending admin?"}
    AdminGuard -->|No / Pending| Err403
    AdminGuard -->|Yes| Handler
    RoleGuards -->|"@OperatorOnly()"| OpGuard{"role === 'operator'?"}
    OpGuard -->|No| Err403
    OpGuard -->|Yes| Handler
    RoleGuards -->|None| Handler
    
    Handler --> InjectUser["Extract Context via Decorator<br/>@CurrentUser() or @CurrentUserId()"]
```

---

## 📦 Request Context Payload (`RequestUser`)

The hydrated user session is typed via the `RequestUser` interface in [`src/core/types/auth.types.ts`](../../src/core/types/auth.types.ts) and attached directly to the Express `Request` object:

```typescript
export interface RequestUser {
  id: string;                // Clerk User ID (e.g. "user_2bX...")
  role: string;              // "superadmin" | "admin" | "operator"
  barangayId: string | null; // Assigned barangay CUID, or null
  status: string;            // "active" | "pending" | "suspended" | "unindexed"
}
```

### Payload Properties Breakdown

| Property | Type | Description | Example |
| :--- | :--- | :--- | :--- |
| **`id`** | `string` | The verified primary key from the Clerk JWT `sub` claim. | `"user_2t1aBc..."` |
| **`role`** | `string` | User access tier (`"superadmin"`, `"admin"`, or `"operator"`). | `"admin"` |
| **`barangayId`** | `string \| null` | Foreign key referencing the assigned `barangays` table record, or `null`. | `"cly10abcd0001..."` |
| **`status`** | `string` | Operational state (`"active"`, `"pending"`, `"suspended"`, or `"unindexed"`). | `"active"` |

---

## 🧭 Multi-Tenant Barangay Scoping

Shared helper [`src/core/utils/barangay-scope.ts`](../../src/core/utils/barangay-scope.ts) enforces tenant isolation across `UsersService`, `BarangaysService`, `MachinesService`, `BatchesService`, and `NotificationsService`:

- **`superadmin`**: `resolveUserBarangayScope()` returns `{ isSuperAdmin: true, barangayId: requestedBarangayId?.trim() || null }`. Endpoints like `GET /machines`, `GET /batches`, `GET /notifications`, and `GET /operators` accept an optional `?barangayId=` filter (or return cross-tenant results when omitted). `GET /barangays/code` and `POST /barangays/code/rotate` require `?barangayId=` (`400 Bad Request` if omitted).
- **`admin` & `operator`**: Strictly locked to their assigned `user.barangayId`; any `?barangayId=` query parameter is ignored. If unassigned when `requiredForUser` is `true`, throws `403 Forbidden`.

### ⚡ Request-Scoped Memory & Serverless / Cold Starts

The hydrated `req.user` payload is strictly **request-scoped**:
- It lives in Node.js memory only for the lifespan of that single HTTP request (~10ms).
- When the response is dispatched, the request object is garbage-collected.
- **Backend sleep/restart safe**: Even if the backend server was completely idle or asleep (e.g., Render/Railway dyno sleep), every incoming request performs its initial indexed lookup upon wake-up. No persistent cache synchronization across server instances is required.

---

## 🏷️ Custom Decorators

### 1. `@Public()`
Bypasses the global `ClerkAuthGuard`. Use this for health checks and unauthenticated public endpoints.

```typescript
import { Controller, Get } from '@nestjs/common';
import { Public } from 'src/core/decorators/public.decorator';

@Controller('health')
export class HealthController {
  @Public()
  @Get()
  checkHealth() {
    return { status: 'healthy' };
  }
}
```

---

### 2. `@CurrentUser()`
Injects the full hydrated `RequestUser` session object, or a specific field when provided with a property key.

```typescript
import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from 'src/core/decorators/current-user.decorator';
import type { RequestUser } from 'src/core/types/auth.types';

@Controller('machines')
export class MachinesController {
  // Injects full hydrated user context
  @Get()
  listForUser(@CurrentUser() user: RequestUser) {
    return this.machinesService.findAllByBarangay(user.barangayId);
  }

  // Injects a single specific field directly
  @Get('my-barangay')
  getBarangay(@CurrentUser('barangayId') barangayId: string | null) {
    return { barangayId };
  }
}
```

---

### 3. `@CurrentUserId()`
Convenience decorator extracting only the authenticated user's Clerk ID (`string`). Fully backward-compatible with all existing controller methods.

```typescript
import { Controller, Get } from '@nestjs/common';
import { CurrentUserId } from 'src/core/decorators/current-user.decorator';

@Controller('me')
export class UsersController {
  @Get()
  getProfile(@CurrentUserId() userId: string) {
    return this.usersService.getProfile(userId);
  }
}
```

---

### 4. `@AdminOnly()`
Restricts endpoint access strictly to users with `role: 'admin'`. Evaluates synchronously in memory via [`AdminGuard`](../../src/core/guards/admin.guard.ts) in 0ms without hitting PostgreSQL.

```typescript
import { Controller, Get } from '@nestjs/common';
import { AdminOnly } from 'src/core/decorators/admin-only.decorator';

@AdminOnly()
@Controller('operators')
export class UsersAdminController {
  @Get()
  getOperators() {
    // Only accessible by authenticated barangay admins
  }
}
```
