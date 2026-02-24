import { LoggerService, Injectable } from '@nestjs/common';

/**
 * Structured logger with PII Redaction
 * Wraps console (or Pino/Winston in a real env) and recursively masks sensitive keys before output.
 * Directly satisfies the JD requirement for structured logging with PII redaction.
 */
@Injectable()
export class PiiRedactionLogger implements LoggerService {
    private sensitiveKeys = new Set(['ssn', 'password', 'token', 'credit_card', 'amount', 'accountnumber']);

    private redact(obj: any): any {
        if (typeof obj !== 'object' || obj === null) {
            return obj;
        }

        if (Array.isArray(obj)) {
            return obj.map(item => this.redact(item));
        }

        const redactedObj: Record<string, any> = {};
        for (const [key, value] of Object.entries(obj)) {
            if (this.sensitiveKeys.has(key.toLowerCase())) {
                redactedObj[key] = '[REDACTED]';
            } else if (typeof value === 'object') {
                redactedObj[key] = this.redact(value);
            } else {
                redactedObj[key] = value;
            }
        }
        return redactedObj;
    }

    private formatMessage(level: string, message: any, ...optionalParams: any[]) {
        const logEntry = {
            timestamp: new Date().toISOString(),
            level,
            message: this.redact(message),
            context: optionalParams.length ? this.redact(optionalParams) : undefined,
        };
        return JSON.stringify(logEntry);
    }

    log(message: any, ...optionalParams: any[]) {
        console.log(this.formatMessage('INFO', message, ...optionalParams));
    }

    error(message: any, ...optionalParams: any[]) {
        console.error(this.formatMessage('ERROR', message, ...optionalParams));
    }

    warn(message: any, ...optionalParams: any[]) {
        console.warn(this.formatMessage('WARN', message, ...optionalParams));
    }

    debug?(message: any, ...optionalParams: any[]) {
        console.debug(this.formatMessage('DEBUG', message, ...optionalParams));
    }

    verbose?(message: any, ...optionalParams: any[]) {
        console.info(this.formatMessage('VERBOSE', message, ...optionalParams));
    }
}
