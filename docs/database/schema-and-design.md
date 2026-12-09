# PostgreSQL & Prisma 7 Schema

Sagana Backend uses **PostgreSQL** on Neon with **Prisma 7** and `@prisma/adapter-pg`.

---

## Connection Pooling with `@prisma/adapter-pg`

[`PrismaService`](../../src/infrastructure/database/prisma.service.ts) uses `pg.Pool` with `@prisma/adapter-pg`:

```typescript
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const adapter = new PrismaPg(pool);
    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
```

---

## Database Models & Entity Relationship

Machines use `M`-prefixed 6-character IDs and compost batches use `CBYYMM`-prefixed IDs (generated in `src/core/utils/ids.ts`). Other models use `cuid`.

```mermaid
erDiagram
    barangays ||--o{ users : "has"
    barangays ||--o{ machines : "contains"
    machines ||--o{ compost_batches : "runs"
    machines ||--o{ sensors : "equipped with"
    compost_batches ||--o{ batch_feedstocks : "includes"
    feedstocks ||--o{ batch_feedstocks : "categorizes"
    compost_batches ||--o{ composting_phases : "progresses through"
    compost_batches ||--o{ sensor_readings : "captures"
    barangays ||--o{ notifications : "targets"
    machines ||--o{ notifications : "triggers"
    compost_batches ||--o{ notifications : "references"
    users ||--o{ audit_logs : "performs"
    barangays ||--o{ audit_logs : "scopes"

    barangays {
        string id PK "cuid"
        string name "Barangay name"
        string code UK "Unique join code (optional)"
        string status "active"
        datetime createdAt
    }

    users {
        string id PK "Clerk User ID (user_...)"
        string barangayId FK
        string firstName "Optional"
        string lastName "Optional"
        datetime birthday "Optional"
        string email UK
        string role "operator | admin | superadmin"
        string status "active | pending | suspended"
        string verificationStatus "unverified | verified"
        datetime createdAt
    }

    machines {
        string id PK "M-prefixed 6-char ID"
        string barangayId FK
        string macAddress UK "Physical MAC"
        string name "Display name"
        string status "offline | active"
        string wifiSsid "Optional"
        json liveState "Latest live MQTT state (optional)"
        datetime lastSeen
        datetime createdAt
        datetime removedAt "Nullable (soft delete)"
    }

    compost_batches {
        string id PK "CBYYMM-prefixed ID"
        string machineId FK
        float totalWeight "Total biomass kg"
        float finalWeight "Harvest yield kg (optional)"
        datetime startDate
        datetime completionDate
        string status "active | completed"
    }

    feedstocks {
        string id PK "cuid"
        string name "Material name"
        string category "Green / Brown"
        string description
        string status "active"
    }

    batch_feedstocks {
        string id PK "cuid"
        string batchId FK
        string feedstockId FK
        float weight "kg"
    }

    composting_phases {
        string id PK "cuid"
        string batchId FK
        string phaseName "Mesophilic | Thermophilic"
        datetime timestamp
        string status "active"
    }

    sensors {
        string id PK "cuid"
        string machineId FK
        string sensorType "temperature | moisture | pH"
        string location
        string unit "°C | %"
        string status "active"
    }

    sensor_readings {
        string id PK "cuid"
        string batchId FK
        json payload "Normalized sensor JSON"
        datetime recordedAt "Recorded timestamp"
    }

    notifications {
        string id PK "cuid"
        string barangayId FK
        string machineId FK "Nullable"
        string batchId FK "Nullable"
        string type "Alert or automation type"
        string severity "info | warning | critical"
        string title "Alert headline"
        string message "Notification body"
        json metadata "Structured payload"
        boolean isRead "Read status flag"
        datetime readAt "Timestamp of acknowledgement"
        datetime createdAt
    }

    audit_logs {
        string id PK "cuid"
        string actorId FK "Nullable (SetNull)"
        string actorRole "operator | admin | superadmin"
        string barangayId FK "Nullable (SetNull)"
        string action "e.g. machine.update"
        string entityType "machine | batch | user | barangay"
        string entityId "Nullable"
        string description "Human-readable summary"
        json details "Optional sanitized payload"
        datetime createdAt
    }
```

---

## 🛠️ Prisma Management Commands

```bash
# Push schema changes directly to development database
pnpm prisma db push

# Run local / staging / production Prisma migrations
pnpm db:migrate:local
pnpm db:migrate:deploy
pnpm db:migrate:staging
pnpm db:migrate:prod
pnpm db:migrate:status

# Generate Prisma Client and Zod types
pnpm prisma generate

# Open interactive Prisma Studio in browser
pnpm prisma studio

# Seed initial barangay join codes
pnpm run seed:barangay-codes

# Run machine hard-delete maintenance cleanup
pnpm run delete:machines
```
