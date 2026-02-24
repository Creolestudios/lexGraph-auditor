import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';

@Injectable()
export class WebhookSignatureGuard implements CanActivate {
    // In production, this secret comes from AWS Secrets Manager / environment variables
    private readonly WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'lexgraph_test_secret';

    canActivate(context: ExecutionContext): boolean {
        const request = context.switchToHttp().getRequest();
        const signature = request.headers['x-webhook-signature'];

        if (!signature) {
            throw new UnauthorizedException('Missing webhook signature header');
        }

        // JD Requirement: Webhook signature verification
        const payload = JSON.stringify(request.body);
        const expectedSignature = crypto
            .createHmac('sha256', this.WEBHOOK_SECRET)
            .update(payload)
            .digest('hex');

        if (signature !== expectedSignature) {
            throw new UnauthorizedException('Invalid webhook signature');
        }

        return true;
    }
}
