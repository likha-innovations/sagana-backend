import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../../core/logger/logger.service';
import {
  PredictionBatchRequest,
  PredictionResponse,
  predictionResponseSchema,
} from './dto/prediction.dto';

const REQUEST_TIMEOUT_MS = 60_000;
const COLD_START_RETRY_DELAY_MS = 10_000;

@Injectable()
export class PredictionsClientService {
  private readonly baseUrl?: string;
  private readonly apiKey?: string;

  constructor(
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.baseUrl = this.config.get<string>('SAGANA_AI_URL');
    this.apiKey = this.config.get<string>('SAGANA_AI_API_KEY');
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  private async postPredict(
    payload: PredictionBatchRequest,
  ): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}/predict/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': this.apiKey ?? '',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.error(
        `Prediction service request failed: ${err instanceof Error ? err.message : String(err)}`,
        PredictionsClientService.name,
      );
      throw new ServiceUnavailableException(
        'Prediction service is unreachable or timed out',
      );
    }
  }

  async predictBatch(
    payload: PredictionBatchRequest,
  ): Promise<PredictionResponse> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Prediction service is not configured',
      );
    }

    let response = await this.postPredict(payload);

    // Retry once on 503 to absorb Render cold-start warmup.
    if (response.status === 503) {
      await new Promise((resolve) =>
        setTimeout(resolve, COLD_START_RETRY_DELAY_MS),
      );
      response = await this.postPredict(payload);
    }

    if (response.status === 503) {
      throw new ServiceUnavailableException('Prediction service is warming up');
    }

    if (!response.ok) {
      const errorText = await response.text();
      this.logger.error(
        `Prediction service error ${response.status}: ${errorText}`,
        PredictionsClientService.name,
      );
      throw new BadGatewayException(
        `Prediction service request failed with status ${response.status}`,
      );
    }

    const json: unknown = await response.json();
    return predictionResponseSchema.parse(json);
  }
}
