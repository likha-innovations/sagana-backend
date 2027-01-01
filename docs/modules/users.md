# Users & Profile Management

The **Users Module** manages user identity data within the local PostgreSQL database after authentication has been verified by Clerk.

---

## 📍 Endpoints Overview

| Method | Endpoint | Protected | Description |
| :--- | :--- | :--- | :--- |
| **`GET`** | `/me` | 🔒 Shared | Retrieves the database profile for the currently logged-in user. |
| **`GET`** | `/me/settings` | 🔒 Shared | Returns active users' preferences. Defaults are light theme and English. Operators also receive `notifications.inApp` and `notifications.push`, both on by default. |
| **`PATCH`** | `/me/settings` | 🔒 Shared | Send only changed fields, such as `{"theme":"dark","language":"tl"}`. Operators can send `{"notifications":{"inApp":false}}` without changing push. The first update creates the row. |
| **`PATCH`** | `/me` | 🔒 Shared | Partially updates profile fields (`firstName`, `lastName`, `birthday`). |
| **`POST`** | `/me/barangay-code` | 🔒 Operator | Validates a barangay code and assigns the barangay to an unassigned account. |
| **`GET`** | `/operators` | 🔒 Admin | Retrieves operator accounts in the admin's barangay (or all/filtered for superadmin). |
| **`PATCH`** | `/operators/:id/status` | 🔒 Admin | Updates an operator's status (`active` or `suspended`) in the admin's barangay. |
| **`DELETE`** | `/operators/:id` | 🔒 Admin | Hard-deletes an operator in the admin's barangay from Clerk and PostgreSQL. |
| **`POST`** | `/admin/change-password` | 🔒 Admin | Verifies current password in Clerk, updates password, and activates `pending` admins. |
| **`POST`** | `/superadmin/admins` | 🔒 Superadmin | Creates a Clerk barangay admin (`status: pending`), syncs to PostgreSQL, and emails invite. |
| **`GET`** | `/superadmin/admins` | 🔒 Superadmin | Lists all barangay admin accounts across all barangays. |
| **`DELETE`** | `/superadmin/admins/:id` | 🔒 Superadmin | Hard-deletes a barangay admin from Clerk and PostgreSQL. |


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

The separate user seed helper inserts only explicitly supplied users and skips existing records. For developer-provisioned accounts, setting `publicMetadata: { role: 'admin', barangayId: '...' }` in the Clerk Dashboard will automatically assign the admin role and barangay during initial profile synchronization. Client-writable `unsafeMetadata` is ignored for roles.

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

### 5. `PATCH /operators/:id/status`
Updates the operational status (`active` or `suspended`) of an operator within the admin's assigned barangay (or any barangay for superadmins).

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Request Body:** `{ "status": "suspended" }` (`"active"` | `"suspended"`)
* **Success Response (`200 OK`):** Returns the updated operator profile inside the standard success envelope.
* **Error Responses:** `400` (invalid status), `401`, `403`, `404` (operator not found in your barangay).

---

### 6. `DELETE /operators/:id`
Hard-deletes an operator from both **Clerk** and **PostgreSQL**. Barangay admins can only delete operators in their assigned barangay; superadmins can delete operators across any barangay.

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Behavior:**
  * Verifies the target user has `role === 'operator'` and belongs to the caller's barangay scope.
  * Deletes the user in Clerk (tolerating Clerk `404` / `resource_not_found` if already deleted in Clerk, and skipping Clerk for `dev_*` local bypass IDs).
  * Hard-deletes the row in PostgreSQL.
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "user_123",
      "deleted": true
    },
    "timestamp": "2026-12-04T04:00:00.000Z"
  }
  ```
* **Error Responses:** `401` (missing/invalid token), `403` (admin access and barangay assignment required), `404` (operator not found in your barangay).
* **Bruno:** `bruno/users/Delete Operator.bru`

---

### 7. `POST /admin/change-password`
Verifies `currentPassword` in Clerk, sets `newPassword`, updates `publicMetadata.status` to `active` if the admin was `pending`, and flips the local PostgreSQL `status` to `active`.

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Request Body:** `{ "currentPassword": "...", "newPassword": "..." }`
* **Success Response (`201 Created`):** Returns the updated admin profile inside the standard success envelope.

---

### 8. `POST /superadmin/admins` & `GET /superadmin/admins`
* **`POST /superadmin/admins`**: Creates a Clerk user with `publicMetadata: { role: 'admin', barangayId, status: 'pending' }` and a temporary password, upserts the row in PostgreSQL (rolling back Clerk on DB failure), and emails the invite via Resend when `RESEND_API_KEY` is configured.
* **`GET /superadmin/admins`**: Returns all `role: 'admin'` accounts across all barangays, newest first.

::: info 🔄 Coexistence with Clerk Webhooks
`POST /superadmin/admins` and `POST /admin/change-password` trigger `user.created` / `user.updated` webhooks from Clerk. [`WebhooksService`](../../src/modules/webhooks/webhooks.service.ts) uses `prisma.user.upsert`, making these echo deliveries idempotent. See [Clerk Webhooks](/modules/webhooks).
:::

---

### 9. `DELETE /superadmin/admins/:id`
Hard-deletes a barangay admin from both **Clerk** and **PostgreSQL** (`@SuperAdminOnly()`).

* **Headers:** `Authorization: Bearer <clerk_session_token>`
* **Behavior:**
  * Verifies the target user exists in PostgreSQL with `role === 'admin'`.
  * Checks PostgreSQL for any remaining admins in `admin.barangayId`. If none remain (`count === 0`), cascade-deletes all operators in that barangay from both **Clerk** and **PostgreSQL** (tolerating Clerk `404` / `resource_not_found`, and skipping Clerk for `dev_*` local bypass IDs).
  * Deletes the admin in Clerk and hard-deletes the admin row in PostgreSQL.
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "user_123",
      "deleted": true,
      "deletedOperatorIds": ["user_op_1", "user_op_2"]
    },
    "timestamp": "2026-12-04T04:00:00.000Z"
  }
  ```
* **Error Responses:** `401` (missing/invalid token), `403` (superadmin access required), `404` (admin not found).
* **Bruno:** `bruno/superadmin/Delete Admin.bru`

