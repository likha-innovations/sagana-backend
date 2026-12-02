import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { generateBatchId, generateId } from '../src/core/utils/ids';
import { seedBarangayCodes } from './seed-barangays';

const connectionString = `${process.env.DATABASE_URL}`;
const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const DEFAULT_SEED_BARANGAY_ID = 'brgy_176';

// Standard sensor configurations for canonical demo machines
const SENSOR_CONFIGS = [
  { type: 'temperature', unit: '°C', location: 'core' },
  { type: 'moisture', unit: '%', location: 'chamber' },
  { type: 'oxygen', unit: '%', location: 'aeration' },
  { type: 'co2', unit: 'ppm', location: 'exhaust' },
];

// Piecewise-linear scientific [min, max] threshold bands by elapsed composting day (t >= 0).
// Day 0-2: Mesophilic | Day 2-14: Thermophilic + turning spikes | Day 14+: Cooling/Curing
type ThresholdBand = readonly [day: number, min: number, max: number];

const CORE_TEMP_BANDS: readonly ThresholdBand[] = [
  [0, 34.0, 38.0],
  [1, 39.0, 44.0],
  [2, 44.0, 50.0],
  [3, 53.0, 58.5],
  [5, 48.0, 53.0],
  [7, 52.5, 58.0],
  [9, 40.0, 46.0],
  [10, 34.0, 39.0],
  [12, 32.0, 36.5],
  [14, 30.0, 34.5],
  [15, 29.0, 33.5],
  [18, 28.0, 32.0],
  [21, 26.5, 30.5],
  [35, 25.5, 29.5],
];

const AMBIENT_TEMP_BANDS: readonly ThresholdBand[] = [
  [0, 24.5, 28.5],
  [7, 25.0, 29.5],
  [14, 24.0, 28.0],
  [21, 23.5, 27.5],
  [35, 23.0, 27.0],
];

const OXYGEN_BANDS: readonly ThresholdBand[] = [
  [0, 12.0, 14.5],
  [1, 16.0, 18.5],
  [2, 15.5, 18.0],
  [3, 15.0, 17.5],
  [5, 15.5, 18.0],
  [7, 14.0, 16.8],
  [9, 16.2, 18.6],
  [10, 17.0, 19.2],
  [14, 17.5, 19.6],
  [16, 18.0, 20.2],
  [21, 18.8, 20.9],
  [35, 19.2, 21.0],
];

const CO2_BANDS: readonly ThresholdBand[] = [
  [0, 550, 800],
  [1, 900, 1250],
  [2, 1200, 1550],
  [3, 1700, 2200],
  [5, 1400, 1800],
  [7, 1800, 2300],
  [9, 1100, 1550],
  [10, 850, 1250],
  [14, 600, 880],
  [15, 520, 760],
  [18, 440, 640],
  [21, 420, 580],
  [35, 410, 540],
];

const MOISTURE_BANDS: readonly ThresholdBand[] = [
  [0, 58.5, 63.0],
  [4, 57.5, 62.0],
  [6, 58.0, 62.0],
  [9, 53.0, 58.0],
  [11, 49.5, 54.5],
  [13, 46.5, 51.5],
  [14, 45.0, 50.0],
  [15, 44.0, 49.0],
  [16, 43.5, 48.0],
  [18, 42.5, 46.5],
  [21, 42.0, 46.0],
  [35, 41.5, 45.5],
];

function interpolateBand(
  bands: readonly ThresholdBand[],
  day: number,
): { min: number; max: number } {
  if (day <= bands[0][0]) return { min: bands[0][1], max: bands[0][2] };
  const last = bands[bands.length - 1];
  if (day >= last[0]) return { min: last[1], max: last[2] };

  for (let i = 0; i < bands.length - 1; i++) {
    const [d0, min0, max0] = bands[i];
    const [d1, min1, max1] = bands[i + 1];
    if (day >= d0 && day <= d1) {
      const ratio = (day - d0) / (d1 - d0);
      return {
        min: min0 + (min1 - min0) * ratio,
        max: max0 + (max1 - max0) * ratio,
      };
    }
  }
  return { min: last[1], max: last[2] };
}

function randomInRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function stepWithinBand(
  prev: number | null,
  band: { min: number; max: number },
  smoothing = 0.6,
): number {
  const sample = randomInRange(band.min, band.max);
  if (prev === null) return sample;
  return clamp(band.min, band.max, prev * smoothing + sample * (1 - smoothing));
}

function clamp(min: number, max: number, value: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

async function purgeMachineData(machineId: string) {
  const batches = await prisma.compostBatch.findMany({
    where: { machineId },
    select: { id: true },
  });
  const batchIds = batches.map((b) => b.id);

  if (batchIds.length > 0) {
    await prisma.notification.deleteMany({
      where: {
        OR: [{ batchId: { in: batchIds } }, { machineId, type: 'automation' }],
      },
    });
    await prisma.sensorReading.deleteMany({
      where: { batchId: { in: batchIds } },
    });
    await prisma.compostingPhase.deleteMany({
      where: { batchId: { in: batchIds } },
    });
    await prisma.batchFeedstock.deleteMany({
      where: { batchId: { in: batchIds } },
    });
    await prisma.compostBatch.deleteMany({
      where: { id: { in: batchIds } },
    });
  } else {
    await prisma.notification.deleteMany({
      where: { machineId, type: 'automation' },
    });
  }

  await prisma.sensor.deleteMany({
    where: { machineId, sensorType: 'o2' },
  });
}

async function ensureSensors(machineId: string) {
  for (const conf of SENSOR_CONFIGS) {
    const existing = await prisma.sensor.findFirst({
      where: { machineId, sensorType: conf.type },
    });
    if (existing) {
      await prisma.sensor.update({
        where: { id: existing.id },
        data: {
          unit: conf.unit,
          location: conf.location,
          status: 'active',
        },
      });
    } else {
      await prisma.sensor.create({
        data: {
          id: generateId('SN'),
          machineId,
          sensorType: conf.type,
          unit: conf.unit,
          location: conf.location,
          status: 'active',
        },
      });
    }
  }
}

function generateScientificHourlyReadings({
  batchId,
  startDate,
  endDate,
  stepIntervalHours = 1,
}: {
  batchId: string;
  startDate: Date;
  endDate: Date;
  stepIntervalHours?: number;
}) {
  const readings: {
    id: string;
    batchId: string;
    recordedAt: Date;
    payload: {
      oxygen: number;
      co2: number;
      ambient: { temperature: number; humidity: number };
      temperature: { left: number; middle: number; right: number };
      moisture: { left: number; right: number };
    };
  }[] = [];

  const stepMs = stepIntervalHours * HOUR_MS;
  const startMs = startDate.getTime();
  const endMs = endDate.getTime();

  const timestamps: Date[] = [];
  for (let curr = startMs; curr < endMs; curr += stepMs) {
    timestamps.push(new Date(curr));
  }
  if (
    timestamps.length === 0 ||
    timestamps[timestamps.length - 1].getTime() !== endMs
  ) {
    timestamps.push(new Date(endMs));
  }

  let prevCoreTemp: number | null = null;
  let prevAmbientTemp: number | null = null;
  let prevMoisture: number | null = null;
  let prevOxygen: number | null = null;
  let prevCo2: number | null = null;

  for (let i = 0; i < timestamps.length; i++) {
    const timestamp = timestamps[i];
    const elapsedDays = (timestamp.getTime() - startMs) / DAY_MS;

    const coreTemp = stepWithinBand(
      prevCoreTemp,
      interpolateBand(CORE_TEMP_BANDS, elapsedDays),
    );
    const ambientTemp = stepWithinBand(
      prevAmbientTemp,
      interpolateBand(AMBIENT_TEMP_BANDS, elapsedDays),
    );
    const moisture = stepWithinBand(
      prevMoisture,
      interpolateBand(MOISTURE_BANDS, elapsedDays),
    );
    const oxygen = stepWithinBand(
      prevOxygen,
      interpolateBand(OXYGEN_BANDS, elapsedDays),
    );
    const co2Raw = stepWithinBand(
      prevCo2,
      interpolateBand(CO2_BANDS, elapsedDays),
    );

    prevCoreTemp = coreTemp;
    prevAmbientTemp = ambientTemp;
    prevMoisture = moisture;
    prevOxygen = oxygen;
    prevCo2 = co2Raw;

    const ambientHumidity = clamp(45, 92, moisture + randomInRange(8.0, 15.0));

    readings.push({
      id: generateId('RD'),
      batchId,
      recordedAt: timestamp,
      payload: {
        oxygen: round1(oxygen),
        co2: Math.round(co2Raw),
        ambient: {
          temperature: round1(ambientTemp),
          humidity: round1(ambientHumidity),
        },
        temperature: {
          left: round1(coreTemp + randomInRange(-0.8, 0.8)),
          middle: round1(coreTemp + randomInRange(0.0, 1.0)),
          right: round1(coreTemp + randomInRange(-1.0, 0.2)),
        },
        moisture: {
          left: round1(moisture + randomInRange(-0.8, 0.8)),
          right: round1(moisture + randomInRange(-0.8, 0.8)),
        },
      },
    });
  }

  return readings;
}

async function insertReadingsInChunks(
  readings: ReturnType<typeof generateScientificHourlyReadings>,
) {
  const CHUNK_SIZE = 250;
  for (let i = 0; i < readings.length; i += CHUNK_SIZE) {
    await prisma.sensorReading.createMany({
      data: readings.slice(i, i + CHUNK_SIZE),
    });
  }
}

function generateScientificAutomationLogs({
  machine,
  batchId,
  startDate,
  endDate,
  readings,
}: {
  machine: {
    id: string;
    name: string;
    macAddress: string;
    barangayId: string;
  };
  batchId: string;
  startDate: Date;
  endDate: Date;
  readings: ReturnType<typeof generateScientificHourlyReadings>;
}) {
  const logs: {
    id: string;
    barangayId: string;
    machineId: string;
    batchId: string;
    type: string;
    severity: string;
    title: string;
    message: string;
    metadata: {
      eventType: string;
      macAddress: string;
      durationMinutes?: number;
      targetMoisture?: number;
      until: string;
    };
    isRead: boolean;
    createdAt: Date;
  }[] = [];

  const startMs = startDate.getTime();
  const endMs = endDate.getTime();
  const machineLabel = machine.name || 'Machine';

  // 1. Air blower cycles aligned to aerobic O2 / CO2 demand
  let cursorMs = startMs + 30 * MINUTE_MS;
  while (cursorMs <= endMs) {
    const elapsedDays = (cursorMs - startMs) / DAY_MS;
    const schedule =
      elapsedDays < 2
        ? { stepHours: 6, onMin: 5, offMin: 15 }
        : elapsedDays < 9
          ? { stepHours: 3, onMin: 10, offMin: 10 }
          : elapsedDays < 14
            ? { stepHours: 6, onMin: 5, offMin: 20 }
            : { stepHours: 12, onMin: 5, offMin: 30 };

    const jitterMs = Math.round((Math.random() - 0.5) * 16 * MINUTE_MS);
    const onMs = clamp(startMs, endMs, cursorMs + jitterMs);

    logs.push({
      id: generateId('NT'),
      barangayId: machine.barangayId,
      machineId: machine.id,
      batchId,
      type: 'automation',
      severity: 'info',
      title: `${machineLabel}: Aeration Blower Started`,
      message: `The air blower has been turned on and will be running for ${schedule.onMin} minutes.`,
      metadata: {
        eventType: 'blower_on',
        macAddress: machine.macAddress,
        durationMinutes: schedule.onMin,
        until: `${schedule.onMin} min`,
      },
      isRead: true,
      createdAt: new Date(onMs),
    });

    const offMs = onMs + schedule.onMin * MINUTE_MS;
    if (offMs <= endMs) {
      logs.push({
        id: generateId('NT'),
        barangayId: machine.barangayId,
        machineId: machine.id,
        batchId,
        type: 'automation',
        severity: 'info',
        title: `${machineLabel}: Aeration Blower Stopped`,
        message: `The air blower has been turned off and will be turned off for ${schedule.offMin} minutes.`,
        metadata: {
          eventType: 'blower_off',
          macAddress: machine.macAddress,
          durationMinutes: schedule.offMin,
          until: `${schedule.offMin} min`,
        },
        isRead: true,
        createdAt: new Date(offMs),
      });
    }

    cursorMs += schedule.stepHours * HOUR_MS;
  }

  // 2. Sprinkler dosing pulses during Days 6-13.5 evaporative loss (none in Days 0-6 or Day 14+ curing)
  let lastSprinklerMs = -Infinity;
  for (const reading of readings) {
    const recMs = reading.recordedAt.getTime();
    const elapsedDays = (recMs - startMs) / DAY_MS;
    if (elapsedDays < 6 || elapsedDays >= 13.5) continue;
    if (recMs - lastSprinklerMs < 16 * HOUR_MS) continue;

    const avgMoisture =
      (reading.payload.moisture.left + reading.payload.moisture.right) / 2;
    const triggerThreshold = elapsedDays < 9 ? 58.0 : 54.5;
    const targetMoisture = elapsedDays < 9 ? 58 : 55;
    if (avgMoisture > triggerThreshold) continue;

    const onMs = Math.min(endMs, recMs + 4 * MINUTE_MS);
    const pulseMin = Math.round(randomInRange(10, 16));
    const offMs = onMs + pulseMin * MINUTE_MS;

    logs.push({
      id: generateId('NT'),
      barangayId: machine.barangayId,
      machineId: machine.id,
      batchId,
      type: 'automation',
      severity: 'info',
      title: `${machineLabel}: Sprinkler Dosing Started`,
      message: `The sprinkler has been turned on and will be running until moisture hits ${targetMoisture}%.`,
      metadata: {
        eventType: 'sprinkler_on',
        macAddress: machine.macAddress,
        targetMoisture,
        until: `${targetMoisture}%`,
      },
      isRead: true,
      createdAt: new Date(onMs),
    });

    if (offMs <= endMs) {
      logs.push({
        id: generateId('NT'),
        barangayId: machine.barangayId,
        machineId: machine.id,
        batchId,
        type: 'automation',
        severity: 'info',
        title: `${machineLabel}: Sprinkler Dosing Stopped`,
        message: `The sprinkler has been turned off as it already reached ${targetMoisture}%.`,
        metadata: {
          eventType: 'sprinkler_off',
          macAddress: machine.macAddress,
          targetMoisture,
          until: `${targetMoisture}%`,
        },
        isRead: true,
        createdAt: new Date(offMs),
      });
    }

    lastSprinklerMs = onMs;
  }

  logs.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return logs;
}

async function insertAutomationLogsInChunks(
  logs: ReturnType<typeof generateScientificAutomationLogs>,
) {
  const CHUNK_SIZE = 250;
  for (let i = 0; i < logs.length; i += CHUNK_SIZE) {
    await prisma.notification.createMany({
      data: logs.slice(i, i + CHUNK_SIZE),
    });
  }
}

async function main() {
  console.log('--- Starting Seed ---');

  // 1. Ensure missing Barangays (170-180) and missing codes only; never overwrite existing rows
  console.log('1. Ensuring Barangays 170-180 and missing codes...');
  const barangays = Array.from({ length: 11 }, (_, i) => ({
    id: `brgy_${170 + i}`,
    name: `Barangay ${170 + i}`,
  }));
  await prisma.barangay.createMany({
    data: barangays,
    skipDuplicates: true,
  });
  await seedBarangayCodes(prisma);

  // 2. Resolve an existing operator user read-only (never mutate users)
  console.log('2. Resolving target operator user (read-only)...');
  const existingUser =
    (await prisma.user.findFirst({
      where: { barangayId: DEFAULT_SEED_BARANGAY_ID },
      orderBy: { createdAt: 'asc' },
    })) ??
    (await prisma.user.findFirst({
      where: { barangayId: { not: null } },
      orderBy: { createdAt: 'asc' },
    })) ??
    (await prisma.user.findFirst({ orderBy: { createdAt: 'asc' } }));
  if (!existingUser) {
    console.warn(
      '⚠️ No user found in database. Please register at least one user before running batch seed.',
    );
    return;
  }
  const seedBarangayId = existingUser.barangayId || DEFAULT_SEED_BARANGAY_ID;
  console.log(
    `Using operator: ${existingUser.fullName || existingUser.id} (${seedBarangayId})`,
  );

  // 3. Ensure standard Feedstocks exist without overwriting existing rows
  console.log('3. Ensuring Feedstocks catalog...');
  const feedstocksData = [
    {
      id: 'FS2VG4KR',
      name: 'Vegetable Scraps',
      category: 'green',
      description: 'Raw kitchen vegetable peels and trimmings',
    },
    {
      id: 'FS3FR8PM',
      name: 'Fruit Peels',
      category: 'green',
      description: 'Fruit rinds, cores, and citrus peels',
    },
    {
      id: 'FS4DL6TW',
      name: 'Dry Leaves',
      category: 'brown',
      description: 'Dried fallen leaves for carbon balance',
    },
    {
      id: 'FS5SD2NX',
      name: 'Sawdust',
      category: 'brown',
      description: 'Clean untreated wood shavings and sawdust',
    },
    {
      id: 'FS6CF9QZ',
      name: 'Coffee Grounds',
      category: 'green',
      description: 'Nitrogen-rich spent coffee grounds',
    },
    {
      id: 'FS7FW3YB',
      name: 'Food Waste',
      category: 'green',
      description: 'Cooked food scraps and leftover meal waste',
    },
  ];
  await prisma.feedstock.createMany({
    data: feedstocksData,
    skipDuplicates: true,
  });

  // 4. Upsert the 4 canonical demo machines (preserving existing barangayId & leaving real machines untouched)
  const now = new Date();
  const CANONICAL_MACHINES = [
    {
      id: 'MSGN2A7',
      macAddress: '00:1A:79:CB:01:01',
      name: 'SAGANA-1 (Active Composting)',
      status: 'active',
      wifiSsid: 'Steler2.4',
      lastSeen: new Date(now.getTime() - 2 * 60 * 1000),
    },
    {
      id: 'MSGN5C8',
      macAddress: '00:1A:79:CB:01:05',
      name: 'SAGANA-5 (Harvest Ready)',
      status: 'active',
      wifiSsid: 'Steler2.4',
      lastSeen: new Date(now.getTime() - 15 * 60 * 1000),
    },
    {
      id: 'MSGN3D6',
      macAddress: '00:1A:79:CB:01:02',
      name: 'SAGANA-2 (Vacant / Idle)',
      status: 'active',
      wifiSsid: 'Steler2.4',
      lastSeen: new Date(now.getTime() - 10 * 60 * 1000),
    },
    {
      id: 'MSGN4F9',
      macAddress: '00:1A:79:CB:01:04',
      name: 'SAGANA-4 (Offline / Outdated)',
      status: 'offline',
      wifiSsid: 'Steler2.4',
      lastSeen: new Date(now.getTime() - 3 * DAY_MS),
    },
  ];

  console.log('4. Upserting 4 canonical machines...');
  for (const m of CANONICAL_MACHINES) {
    await prisma.machine.upsert({
      where: { macAddress: m.macAddress },
      update: {
        name: m.name,
        status: m.status,
        wifiSsid: m.wifiSsid,
        lastSeen: m.lastSeen,
      },
      create: {
        id: m.id,
        barangayId: seedBarangayId,
        macAddress: m.macAddress,
        name: m.name,
        status: m.status,
        wifiSsid: m.wifiSsid,
        lastSeen: m.lastSeen,
      },
    });
  }

  const machine1 = await prisma.machine.findUniqueOrThrow({
    where: { macAddress: '00:1A:79:CB:01:01' },
  });
  const machine2 = await prisma.machine.findUniqueOrThrow({
    where: { macAddress: '00:1A:79:CB:01:05' },
  });
  const machine3 = await prisma.machine.findUniqueOrThrow({
    where: { macAddress: '00:1A:79:CB:01:02' },
  });
  const machine4 = await prisma.machine.findUniqueOrThrow({
    where: { macAddress: '00:1A:79:CB:01:04' },
  });

  console.log('Purging old demo batches & readings on canonical machines...');
  await purgeMachineData(machine1.id);
  await purgeMachineData(machine2.id);
  await purgeMachineData(machine3.id);
  await purgeMachineData(machine4.id);

  await ensureSensors(machine1.id);
  await ensureSensors(machine2.id);
  await ensureSensors(machine3.id);
  await ensureSensors(machine4.id);

  // =========================================================================
  // SCENARIO 1: Machine 1 (Active Composting — Day 7 Thermophilic Peak)
  // Balanced C:N (~28:1): 20.0 kg greens (67%) + 10.0 kg browns (33%) = 30.0 kg
  // =========================================================================
  console.log('\n--- Seeding Scenario 1: SAGANA-1 (Active Day 7) ---');
  const m1StartDate = new Date(now.getTime() - 7 * DAY_MS);
  const m1Phase2Start = new Date(m1StartDate.getTime() + 2 * DAY_MS);
  const m1BatchId = generateBatchId(m1StartDate);

  const batch1 = await prisma.compostBatch.create({
    data: {
      id: m1BatchId,
      machineId: machine1.id,
      userId: existingUser.id,
      totalWeight: 30.0,
      startDate: m1StartDate,
      completionDate: null,
      status: 'active',
      feedstocks: {
        create: [
          { id: generateId('BF'), feedstockId: 'FS2VG4KR', weight: 11.0 },
          { id: generateId('BF'), feedstockId: 'FS3FR8PM', weight: 6.0 },
          { id: generateId('BF'), feedstockId: 'FS6CF9QZ', weight: 3.0 },
          { id: generateId('BF'), feedstockId: 'FS4DL6TW', weight: 9.0 },
          { id: generateId('BF'), feedstockId: 'FS5SD2NX', weight: 1.0 },
        ],
      },
      compostingPhases: {
        create: [
          {
            id: generateId('PH'),
            phaseName: 'Mesophilic Phase',
            timestamp: m1StartDate,
            status: 'completed',
          },
          {
            id: generateId('PH'),
            phaseName: 'Thermophilic Phase',
            timestamp: m1Phase2Start,
            status: 'active',
          },
        ],
      },
    },
  });

  const readings1 = generateScientificHourlyReadings({
    batchId: batch1.id,
    startDate: m1StartDate,
    endDate: now,
    stepIntervalHours: 1,
  });
  await insertReadingsInChunks(readings1);
  const autoLogs1 = generateScientificAutomationLogs({
    machine: machine1,
    batchId: batch1.id,
    startDate: m1StartDate,
    endDate: now,
    readings: readings1,
  });
  await insertAutomationLogsInChunks(autoLogs1);
  console.log(
    `✅ ${machine1.name}: active batch ${batch1.id} (Day 7, 30.0 kg, ${readings1.length} hourly readings, ${autoLogs1.length} automation logs).`,
  );

  // =========================================================================
  // SCENARIO 2: Machine 2 (Harvest Ready — Completed at Day 15)
  // Balanced C:N (~28:1): 18.5 kg greens (66%) + 9.5 kg browns (34%) = 28.0 kg -> 16.8 kg
  // =========================================================================
  console.log(
    '\n--- Seeding Scenario 2: SAGANA-5 (Harvest Ready, Day 15 Completed) ---',
  );
  const m2CompletionDate = new Date(now.getTime() - 1 * DAY_MS);
  const m2StartDate = new Date(m2CompletionDate.getTime() - 15 * DAY_MS);
  const m2Phase2Start = new Date(m2StartDate.getTime() + 2 * DAY_MS);
  const m2Phase3Start = new Date(m2StartDate.getTime() + 14 * DAY_MS);
  const m2BatchId = generateBatchId(m2StartDate);

  const batch2 = await prisma.compostBatch.create({
    data: {
      id: m2BatchId,
      machineId: machine2.id,
      userId: existingUser.id,
      totalWeight: 28.0,
      finalWeight: 16.8,
      startDate: m2StartDate,
      completionDate: m2CompletionDate,
      status: 'completed',
      feedstocks: {
        create: [
          { id: generateId('BF'), feedstockId: 'FS2VG4KR', weight: 12.0 },
          { id: generateId('BF'), feedstockId: 'FS7FW3YB', weight: 6.5 },
          { id: generateId('BF'), feedstockId: 'FS4DL6TW', weight: 8.5 },
          { id: generateId('BF'), feedstockId: 'FS5SD2NX', weight: 1.0 },
        ],
      },
      compostingPhases: {
        create: [
          {
            id: generateId('PH'),
            phaseName: 'Mesophilic Phase',
            timestamp: m2StartDate,
            status: 'completed',
          },
          {
            id: generateId('PH'),
            phaseName: 'Thermophilic Phase',
            timestamp: m2Phase2Start,
            status: 'completed',
          },
          {
            id: generateId('PH'),
            phaseName: 'Cooling Phase',
            timestamp: m2Phase3Start,
            status: 'completed',
          },
        ],
      },
    },
  });

  const readings2 = generateScientificHourlyReadings({
    batchId: batch2.id,
    startDate: m2StartDate,
    endDate: m2CompletionDate,
    stepIntervalHours: 1,
  });
  await insertReadingsInChunks(readings2);
  const autoLogs2 = generateScientificAutomationLogs({
    machine: machine2,
    batchId: batch2.id,
    startDate: m2StartDate,
    endDate: m2CompletionDate,
    readings: readings2,
  });
  await insertAutomationLogsInChunks(autoLogs2);
  console.log(
    `✅ ${machine2.name}: completed batch ${batch2.id} (Day 15 completed, 16.8 kg final, ${readings2.length} hourly readings, ${autoLogs2.length} automation logs).`,
  );

  // =========================================================================
  // SCENARIO 3: Machine 3 (Vacant / Idle)
  // =========================================================================
  console.log('\n--- Seeding Scenario 3: SAGANA-2 (Vacant / Idle) ---');
  console.log(
    `✅ ${machine3.name}: vacant chamber (0 active batches, 0 readings).`,
  );

  // =========================================================================
  // SCENARIO 4: Machine 4 (Offline / Outdated — 16 Days Up To Last Seen)
  // Balanced C:N (~27:1): 16.0 kg greens (67%) + 8.0 kg browns (33%) = 24.0 kg
  // =========================================================================
  console.log(
    '\n--- Seeding Scenario 4: SAGANA-4 (Offline, Day 16 Cooling) ---',
  );
  const m4OfflineDate =
    machine4.lastSeen || new Date(now.getTime() - 3 * DAY_MS);
  const m4StartDate = new Date(m4OfflineDate.getTime() - 16 * DAY_MS);
  const m4Phase2Start = new Date(m4StartDate.getTime() + 2 * DAY_MS);
  const m4Phase3Start = new Date(m4StartDate.getTime() + 14 * DAY_MS);
  const m4BatchId = generateBatchId(m4StartDate);

  const batch4 = await prisma.compostBatch.create({
    data: {
      id: m4BatchId,
      machineId: machine4.id,
      userId: existingUser.id,
      totalWeight: 24.0,
      startDate: m4StartDate,
      completionDate: null,
      status: 'active',
      feedstocks: {
        create: [
          { id: generateId('BF'), feedstockId: 'FS7FW3YB', weight: 10.0 },
          { id: generateId('BF'), feedstockId: 'FS6CF9QZ', weight: 6.0 },
          { id: generateId('BF'), feedstockId: 'FS4DL6TW', weight: 7.0 },
          { id: generateId('BF'), feedstockId: 'FS5SD2NX', weight: 1.0 },
        ],
      },
      compostingPhases: {
        create: [
          {
            id: generateId('PH'),
            phaseName: 'Mesophilic Phase',
            timestamp: m4StartDate,
            status: 'completed',
          },
          {
            id: generateId('PH'),
            phaseName: 'Thermophilic Phase',
            timestamp: m4Phase2Start,
            status: 'completed',
          },
          {
            id: generateId('PH'),
            phaseName: 'Cooling Phase',
            timestamp: m4Phase3Start,
            status: 'active',
          },
        ],
      },
    },
  });

  const readings4 = generateScientificHourlyReadings({
    batchId: batch4.id,
    startDate: m4StartDate,
    endDate: m4OfflineDate,
    stepIntervalHours: 1,
  });
  await insertReadingsInChunks(readings4);
  const autoLogs4 = generateScientificAutomationLogs({
    machine: machine4,
    batchId: batch4.id,
    startDate: m4StartDate,
    endDate: m4OfflineDate,
    readings: readings4,
  });
  await insertAutomationLogsInChunks(autoLogs4);
  console.log(
    `✅ ${machine4.name}: active batch ${batch4.id} (Day 16 cooling, last reading 3d ago, ${readings4.length} hourly readings, ${autoLogs4.length} automation logs).`,
  );

  console.log(
    '\n✨ Canonical seed overhaul completed without modifying users, barangays, feedstocks, or real machines!',
  );
}

main()
  .catch((e) => {
    console.error('❌ Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
