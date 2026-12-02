# Telemetry & MQTT Integration (HiveMQ)

The Telemetry & MQTT module handles device messaging, live sensor updates, online/offline status, and hardware commands through HiveMQ Cloud.

---

## Architecture & Data Flow

```mermaid
flowchart TD
    subgraph Hardware ["Physical IoT Devices / Firmware"]
        ESP["ESP32 / Microcontroller"]
        Actuators["Actuators / Relays<br/>(Fans, Motors, Heating)"]
    end

    subgraph HiveMQ ["HiveMQ Cloud Broker (TLS 8883)"]
        StreamTopic["sagana/devices/+/telemetry"]
        StatusTopic["sagana/devices/+/status"]
        CmdTopic["sagana/devices/+/commands"]
    end

    subgraph Backend ["NestJS Backend"]
        MqttSvc["MqttService<br/>(Infrastructure)"]
        TelemSvc["TelemetryService<br/>(Domain Logic & Ingest)"]
        TelemGateway["TelemetryGateway<br/>(Socket.IO /telemetry)"]
        TelemCtrl["TelemetryController<br/>(REST API / Swagger)"]
    end

    subgraph Clients ["Mobile & Web Clients"]
        MobileApp["Mobile Dashboard"]
    end

    ESP -->|Publish Sensor Stream| StreamTopic
    ESP -->|Publish LWT / Status| StatusTopic
    StreamTopic -->|Deliver Message| MqttSvc
    StatusTopic -->|Deliver Message| MqttSvc
    MqttSvc --> TelemSvc

    TelemSvc -->|broadcastTelemetry| TelemGateway
    TelemSvc -->|broadcastStatus| TelemGateway
    TelemGateway -->|emit 'telemetry'| MobileApp
    TelemGateway -->|emit 'status'| MobileApp

    MobileApp -->|emit 'command'| TelemGateway
    TelemGateway -->|publish command| MqttSvc
    MqttSvc --> CmdTopic
    CmdTopic -->|Receive Command| Actuators
```

---

## MQTT Topic Specification

All topics use **QoS 1** (at-least-once delivery).

| Topic Pattern | Direction | Purpose |
| :--- | :--- | :--- |
| **`sagana/devices/:macAddress/telemetry`** | Firmware → Broker → Backend | Live sensor stream (positional or JSON payloads via `sensor-payload.util.ts`). Updates `machines.live_state`, broadcasts on the hot-path interval (`TELEMETRY_HOT_PATH_INTERVAL_MS`), and saves to `sensor_readings` on the cold-path interval (`TELEMETRY_COLD_PATH_INTERVAL_MS`) when a batch is active (flushing early on anomalies or shutdown). |
| **`sagana/devices/:macAddress/status`** | Firmware → Broker → Backend | Device online / offline status (including MQTT LWT). Updates `machine.status` and `lastSeen`, and sends offline/back-online alerts. |
| **`sagana/devices/:macAddress/events`** | Firmware → Broker → Backend | Hardware and automation events (blower, sprinkler, emergency stop). Saved in `notifications` (`type: 'automation'`) and broadcast to clients. |
| **`sagana/devices/:macAddress/commands`** | Backend → Broker → Firmware | Downlink control messages (`SET_NAME`, `BATCH_STATE`, `FACTORY_RESET`, relay controls). |

::: tip Automatic Device Name & Batch Sync
When a device publishes `"status": "online"`, the backend pushes `SET_NAME` and current `BATCH_STATE` to `sagana/devices/<macAddress>/commands` so firmware stays in sync.
:::

---

## REST API Endpoints

| Method | Endpoint | Protected | Description |
| :--- | :--- | :---: | :--- |
| **`POST`** | `/telemetry/devices/:deviceId/command` | Yes | Sends an MQTT command to a machine in the caller's barangay. |

---

## Socket.IO Real-Time Gateway (`/telemetry`)

The backend exposes a Socket.IO gateway on namespace **`/telemetry`** (`cors: origin: '*'`).

### 1. Server → Client Events

| Event Name | Payload Structure | Description |
| :--- | :--- | :--- |
| **`telemetry`** | `{ machineId, macAddress, name, barangayId, timestamp, ...readings }` | Live sensor readings from MQTT. |
| **`status`** | `{ machineId, macAddress, status }` | Device connectivity transition (`active` vs `offline`). |
| **`notification`** | `{ id, title, message, type, isRead, createdAt, metadata }` | Real-time alert sent to barangay rooms or user sockets. |
| **`automation_log`** | `{ id, machineId, batchId, type, message, metadata, createdAt }` | Real-time automation event for the machine's barangay. |
| **`machine_added`** | `{ machineId, name, macAddress, barangayId, wifiSsid, status, createdAt }` | Broadcast when a machine is registered or re-provisioned. |
| **`machine_updated`** | `{ machineId, name, barangayId }` | Broadcast when a machine is renamed or modified. |
| **`machine_removed`** | `{ machineId, barangayId }` | Broadcast when a machine is soft-deleted. |

### 2. Client → Server Events

| Event Name | Request Payload | Action |
| :--- | :--- | :--- |
| **`join_barangay`** | `{ barangayId?: string }` | Joins room `barangay_<barangayId>` if it matches the authenticated user's barangay. |
| **`command`** | `string \| object` | Forwards actuator/control payload to the device's MQTT command topic (scoped to caller's barangay). |

---

## Automated Alert Triggers

1. **Device Offline / Back Online**:
   - **Source**: `sagana/devices/:macAddress/status`
   - **Action**: Sends a `WARNING` notification (`Machine Offline`) or recovery alert for operators in the machine's barangay.
2. **Emergency Stop & Hardware Events**:
   - **Source**: `sagana/devices/:macAddress/events`
   - **Action**: Saves the event in `notifications` and emits `automation_log` / `notification` to the barangay room.
3. **Threshold Violations (Overtemperature)**:
   - **Source**: `sagana/devices/:macAddress/telemetry` (`temperature > 75°C`)
   - **Action**: Sends a structured `CRITICAL` alert (`High Temperature Warning`) with reading and timestamp metadata.

---

## Testing with HiveMQ Cloud Web Client

1. Open **HiveMQ Cloud Console** → **Cluster** → **Web Client**.
2. Subscribe to `sagana/devices/+/commands` and `sagana/devices/+/status`.
3. Publish test telemetry to `sagana/devices/20:50:0D:E6:C0:3C/telemetry`:
   ```json
   { "temperature": 55.4, "humidity": 68.2, "moisture": 62.0 }
   ```
