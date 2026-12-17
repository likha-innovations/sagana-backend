import { z } from 'zod/v4';

export interface SaganaAiReading {
  timestamp_utc: string;
  temperature_left: number;
  temperature_middle: number;
  temperature_right: number;
  oxygen: number;
  co2: number;
  moisture: number;
  ambient_temperature_c: number;
}

export interface SaganaAiBatchRequest {
  batch_id: string;
  batch_start_date_utc: string;
  reading_interval_minutes: number;
  readings: SaganaAiReading[];
}

export const saganaAiResponseSchema = z.object({
  predicted_phase: z.enum(['mesophilic', 'thermophilic', 'cooling']).nullable(),
  batch_id: z.string(),
  machine_id: z.string().nullable(),
  confidence_score: z.number().min(0).max(1).nullable(),
  status: z.enum(['valid', 'guarded', 'insufficient_data', 'not_applicable']),
  reason: z.string(),
  estimated_cooling_days_remaining: z.number().min(0).nullable(),
  is_stabilized: z.boolean(),
  created_at: z.string(),
});

export type SaganaAiResponse = z.infer<typeof saganaAiResponseSchema>;
