import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../../core/logger/logger.service';
import {
  SaganaAiBatchRequest,
  SaganaAiResponse,
  saganaAiResponseSchema,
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

  private async postPredict(payload: SaganaAiBatchRequest): Promise<Response> {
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
        `Sagana AI request failed: ${err instanceof Error ? err.message : String(err)}`,
        PredictionsClientService.name,
      );
      throw new ServiceUnavailableException(
        'Sagana AI service is unreachable or timed out',
      );
    }
  }

  async predictBatch(payload: SaganaAiBatchRequest): Promise<SaganaAiResponse> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Sagana AI service is not configured',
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
      throw new ServiceUnavailableException('Sagana AI service is warming up');
    }

    if (!response.ok) {
      const errorText = await response.text();
      this.logger.error(
        `Sagana AI error ${response.status}: ${errorText}`,
        PredictionsClientService.name,
      );
      throw new BadGatewayException(
        `Sagana AI request failed with status ${response.status}`,
      );
    }

    const json: unknown = await response.json();
    return saganaAiResponseSchema.parse(json);
  }
}
