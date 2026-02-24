import {
    CallHandler,
    ExecutionContext,
    Injectable,
    NestInterceptor,
    HttpException,
    HttpStatus,
    Logger,
} from '@nestjs/common';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';

/**
 * Implements the Check-Lock-Act-Release Idempotency Pattern requested by the JD.
 * In a real production environment, the `lockStore` is a Redis instance (ioredis) or DynamoDB.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
    private readonly logger = new Logger(IdempotencyInterceptor.name);

    // Simulated Redis Store: { idempotencyKey: { status, response, payloadHash } }
    private lockStore = new Map<string, any>();

    intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
        const request = context.switchToHttp().getRequest();
        const idempotencyKey = request.headers['x-idempotency-key'];

        if (!idempotencyKey) {
            // If no key is provided, bypass idempotency (or throw, depending on strictness)
            return next.handle();
        }

        const payloadString = JSON.stringify(request.body || {});

        // 1. Check
        const existingRecord = this.lockStore.get(idempotencyKey);

        if (existingRecord) {
            if (existingRecord.status === 'PROCESSING') {
                this.logger.warn(`Concurrent request detected for key ${idempotencyKey}`);
                throw new HttpException('Concurrent request currently processing', HttpStatus.CONFLICT);
            }

            // Check Payload drift (to prevent key reuse for different parameters)
            if (existingRecord.payloadString !== payloadString) {
                throw new HttpException('Idempotency key used with different payload', HttpStatus.UNPROCESSABLE_ENTITY);
            }

            this.logger.log(`Idempotency cache hit for key ${idempotencyKey}. Returning stored response.`);
            return of(existingRecord.response);
        }

        // 2. Lock
        this.lockStore.set(idempotencyKey, {
            status: 'PROCESSING',
            payloadString,
        });
        this.logger.log(`Acquired idempotency lock for key ${idempotencyKey}`);

        // 3. Act & 4. Release
        return next.handle().pipe(
            tap({
                next: (response) => {
                    this.lockStore.set(idempotencyKey, {
                        status: 'COMPLETED',
                        payloadString,
                        response,
                    });
                    this.logger.log(`Released lock and cached response for key ${idempotencyKey}`);
                },
                error: (err) => {
                    // Release lock on failure so client can retry
                    this.lockStore.delete(idempotencyKey);
                    this.logger.error(`Released lock due to failure for key ${idempotencyKey}`);
                },
            }),
        );
    }
}
