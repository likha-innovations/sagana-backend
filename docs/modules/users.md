# Users & Profile Management

The **Users Module** manages user identity data within the local PostgreSQL database after authentication has been verified by Clerk.

---

## 📍 Endpoints Overview

| Method | Endpoint | Protected | Description |
| :--- | :--- | :--- | :--- |
| **`GET`** | `/me` | 🔒 Shared | Retrieves the database profile for the currently logged-in user (JIT-syncs from Clerk if missing). |
| **`PATCH`** | `/me` | 🔒 Shared | Updates `firstName`, `lastName`, `birthday` in Postgres and syncs `firstName`/`lastName` to Clerk. |
| **`POST`** | `/me/barangay-code` | 🔒 Operator | Validates a barangay code and assigns the barangay to an unassigned operator (`@OperatorOnly()`). |
| **`GET`** | `/operators` | 🔒 Admin | Retrieves operator accounts in the admin's barangay (or `?barangayId=` for `superadmin`). |
| **`PATCH`** | `/operators/:id/status` | 🔒 Admin | Updates an operator's status (`active` or `suspended`) within scope. |
| **`POST`** | `/admin/change-password` | 🔒 Admin | Verifies `currentPassword` in Clerk, sets `newPassword`, and flips `pending` admin status to `active`. |
| **`POST`** | `/superadmin/admins` | 🔒 Superadmin | Provisions a `pending` barangay admin in Clerk & Postgres and emails a branded invite. |
| **`GET`** | `/superadmin/admins` | 🔒 Superadmin | Lists all barangay admin accounts across all barangays, newest first. |


::: info 🛡️ Protected Routes Information
* **Global Guard**: Protected endpoints require authentication enforced globally by [`ClerkAuthGuard`](../../src/core/guards/clerk-auth.guard.ts).
* **Required Header**: Clients must supply a valid Clerk session token via the Authorization header:
  ```http
  Authorization: Bearer <clerk_session_jwt>
  ```
* **Request Context**: Once verified, `ClerkAuthGuard` automatically hydrates the full request context (`request.user`) with `{ id, role, barangayId, status }` for downstream guards (`AdminGuard`) and services.
* **Unauthorized Access**: Requests with missing, expired, or malformed tokens will immediately receive a `401 Unauthorized` response.
* **Public Endpoints**: Only endpoints explicitly decorated with `@Public()` (such as public health checks) bypass authentication.
:::

---

## 🔍 Detailed Endpoints

### 1. `GET /me`
Retrieves user information associated with the authenticated Clerk User ID.

The returned `verificationStatus` is informational; it does not restrict access.
The migration marks existing users as `verified`; newly created users default to `unverified`. The separate user seed helper inserts only explicitly supplied users and skips existing records. For developer-provisioned accounts, setting `publicMetadata: { role: 'admin', barangayId: '...' }` in the Clerk Dashboard will automatically assign the admin role and barangay during initial profile synchronization. Client-writable `unsafeMetadata` is ignored for roles.

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": {
      "id": "user_2xABC123456",
      "barangayId": "cm123abc...",
      "firstName": "Juan",
      "lastName": "Dela Cruz",
      "fullName": "Juan Dela Cruz",
      "birthday": "1995-05-15T00:00:00.000Z",
      "email": "juan@example.com",
      "role": "operator",
      "status": "active",
      "verificationStatus": "unverified",
      "createdAt": "2026-08-17T11:00:00.000Z",
      "barangay": {
        "id": "cm123abc...",
        "name": "Barangay San Antonio",
        "status": "active",
        "createdAt": "2026-08-01T00:00:00.000Z"
      }
    },
    "timestamp": "2026-08-17T11:05:30.123Z"
  }
  ```
* **Error Response (404 Not Found):**
  Returned if the profile cannot be retrieved from the database or synchronized from Clerk.

---

### 2. `PATCH /me`
Updates user profile fields with Zod validation. Supply at least one field; `firstName` and `lastName` are persisted separately in Postgres, synced to Clerk (`clerk.users.updateUser`), and returned alongside a computed `fullName`.

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Request Body Schema (`UpdateProfileDto`):**
  ```typescript
  const updateProfileSchema = z.object({
    firstName: z.string().trim().min(2).optional(),
    lastName: z.string().trim().min(2).optional(),
    birthday: z.string().trim().optional(),
  });
  ```
* **Sample Request Body:**
  ```json
  {
    "firstName": "Juan",
    "lastName": "Dela Cruz",
    "birthday": "1995-05-15T00:00:00.000Z"
  }
  ```
* **Success Response (200 OK):** Returns the updated user record inside the standard success envelope.
* **Error Response (400 Bad Request):** Returned if names are shorter than 2 characters or validation fails.

---

### 3. `POST /me/barangay-code`
Validates an active barangay join code and associates the barangay with the authenticated user. Limited to 10 requests per minute via `ThrottlerGuard`.

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Request Body Schema:**
  ```typescript
  {
    code: string; // 6-character alphanumeric string (case-insensitive)
  }
  ```
* **Sample Request Body:**
  ```json
  {
    "code": "ABC123"
  }
  ```
* **Success Response (201 Created):**
  ```json
  {
    "success": true,
    "data": {
      "id": "cm123abc...",
      "name": "Barangay San Antonio"
    },
    "timestamp": "2026-11-03T01:20:00.000Z"
  }
  ```
* **Conflict Behavior (409 Conflict):** If the user is already assigned to a *different* barangay, a `409 Conflict` is returned. Re-submitting the same barangay code succeeds idempotently.
* **Rate Limited (429 Too Many Requests):** Returned when exceeding 10 attempts per minute.

---

### 4. `GET /operators` & `PATCH /operators/:id/status`
`GET /operators` retrieves operator accounts in the authenticated admin's assigned barangay (or accepts an optional `?barangayId=` filter for `superadmin`). `PATCH /operators/:id/status` toggles an operator's status between `active` and `suspended`.

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "user_2xABC123456",
        "barangayId": "cm123...",
        "firstName": "Juan",
        "lastName": "Dela Cruz",
        "fullName": "Juan Dela Cruz",
        "birthday": "1995-05-15T00:00:00.000Z",
        "email": "juan@example.com",
        "role": "operator",
        "status": "active",
        "createdAt": "2026-08-17T11:00:00.000Z",
        "barangay": {
          "id": "cm123...",
          "name": "Barangay San Antonio"
        }
      }
    ],
    "timestamp": "2026-10-25T14:40:00.000Z"
  }
  ```

---

### 5. Superadmin Admin Provisioning & Activation Flow

```mermaid
sequenceDiagram
    autonumber
    actor SA as Superadmin
    participant API as UsersService
    participant Clerk as Clerk Backend API
    participant DB as PostgreSQL
    participant Resend as Resend API
    actor Admin as Barangay Admin

    SA->>API: POST /superadmin/admins { email, barangayId, password?, firstName?, lastName? }
    API->>DB: Verify barangay exists
    API->>Clerk: users.createUser(publicMetadata: { role: 'admin', barangayId, status: 'pending' })
    API->>DB: user.upsert(role: 'admin', status: 'pending')
    Note over API,Clerk: On DB failure, rolls back Clerk user via clerk.users.deleteUser()
    API->>Resend: Send branded HTML invite (inline CID logos + temporaryPassword + ADMIN_WEB_URL)
    API-->>SA: 201 { user, temporaryPassword, emailSent }

    Admin->>API: Any @AdminOnly() route while status === 'pending'
    API-->>Admin: 403 Forbidden ("Password change required")

    Admin->>API: POST /admin/change-password { currentPassword, newPassword }
    API->>Clerk: verifyPassword + updateUser(password, publicMetadata.status: 'active')
    API->>DB: user.update({ status: 'active' })
    API-->>Admin: 201 Active Admin Profile
```

- **`POST /superadmin/admins`** (`@SuperAdminOnly()`): Creates a Clerk user with `publicMetadata: { role: 'admin', barangayId, status: 'pending' }`, upserts Postgres (rolling back the Clerk user if the DB write fails), and sends a branded invite email via Resend ([`admin-invite.template.ts`](../../src/core/email/admin-invite.template.ts)). Returns `{ user, temporaryPassword, emailSent }`.
- **`GET /superadmin/admins`** (`@SuperAdminOnly()`): Lists all `role === 'admin'` users across all barangays, newest first.
- **`POST /admin/change-password`** (authenticated `admin`; intentionally omits `@AdminOnly()` so `pending` admins can reach it): Verifies `currentPassword` in Clerk, sets `newPassword`, flips `publicMetadata.status` and Postgres `status` to `'active'`, and includes a recovery path if Clerk already activated on a prior attempt while Postgres remained `'pending'`.

