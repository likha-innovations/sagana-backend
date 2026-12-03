# Users & Profile Management

The **Users Module** manages user identity data within the local PostgreSQL database after authentication has been verified by Clerk.

---

## 📍 Endpoints Overview

| Method | Endpoint | Protected | Description |
| :--- | :--- | :--- | :--- |
| **`GET`** | `/me` | 🔒 Yes | Retrieves the database profile for the currently logged-in user. |
| **`PATCH`** | `/me` | 🔒 Yes | Partially updates profile fields (`firstName`, `lastName`, `birthday`, `barangayId`). |
| **`POST`** | `/me/barangay-code` | 🔒 Operator | Validates a barangay code and assigns the barangay (`@OperatorOnly()`). |
| **`GET`** | `/operators` | 🔒 Admin | Retrieves operator accounts in the admin's barangay (or `?barangayId=` / all for `superadmin`). |
| **`PATCH`** | `/operators/:id/status` | 🔒 Admin | Updates an operator's status (`active` or `suspended`). |
| **`POST`** | `/admin/change-password` | 🔒 Admin | Verifies temp/current password, sets new password in Clerk, and activates `pending` admins. |
| **`POST`** | `/superadmin/admins` | 🔒 Superadmin | Provisions a `pending` barangay admin in Clerk + PostgreSQL and emails the temp password. |
| **`GET`** | `/superadmin/admins` | 🔒 Superadmin | Lists all barangay admin accounts across all barangays. |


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
The migration marks existing users as `verified`; newly created users default to `unverified`. Setting `publicMetadata: { role: 'superadmin' }` or `{ role: 'admin', barangayId: '...' }` in the Clerk Dashboard assigns the corresponding role during initial profile synchronization (`superadmin` always keeps `barangayId: null`). Client-writable `unsafeMetadata` is ignored for `role`, `barangayId`, and `status`.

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
Updates user profile fields with Zod validation. Supply at least one field; `firstName` and `lastName` are persisted separately and returned alongside a merged `fullName`.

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

### 3. `POST /me/barangay-code` (`@OperatorOnly()`)
Validates an active barangay join code and associates the barangay with the authenticated operator. Limited to 10 requests per minute via `ThrottlerGuard`; non-operators (`admin`, `superadmin`) receive `403 Forbidden`.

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

### 4. `GET /operators` (`@AdminOnly()`)
Retrieves operator accounts in the authenticated admin's assigned barangay. `superadmin` callers can omit `barangayId` to list across all barangays or pass `?barangayId=` to filter.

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

### 5. `POST /admin/change-password`
Allows an `admin` (including `status: 'pending'`) to verify `currentPassword` in Clerk, set `newPassword`, and activate a `pending` account (`status: 'active'` in both Clerk `publicMetadata` and PostgreSQL). Non-`pending` statuses (e.g. `suspended`) remain unchanged. Includes retry reconciliation if Clerk activation succeeded before local DB persistence.

* **Request Body:** `{ "currentPassword": "...", "newPassword": "..." }`

---

### 6. `POST /superadmin/admins` & `GET /superadmin/admins` (`@SuperAdminOnly()`)
- **`POST /superadmin/admins`**: Accepts `{ email, barangayId, password?, firstName?, lastName? }`. Generates a strong temporary password if omitted, creates the Clerk user with `publicMetadata: { role: 'admin', barangayId, status: 'pending' }`, upserts into `users` (rolling back the Clerk user if DB write fails), emails the temporary password + `ADMIN_WEB_URL` link (when `RESEND_API_KEY` is configured), and returns `{ user, temporaryPassword, emailSent }`.
- **`GET /superadmin/admins`**: Lists all `admin` accounts across barangays, newest first.

