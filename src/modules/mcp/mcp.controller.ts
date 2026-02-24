import { Controller, Post, Req, Res, Param, UseGuards, UseInterceptors } from '@nestjs/common';
import { Request, Response } from 'express';
import { McpService } from './mcp.service';
import { ApiTags, ApiOperation, ApiConsumes, ApiProduces } from '@nestjs/swagger';
import { WebhookSignatureGuard } from '../../common/guards/webhook-signature.guard';
import { IdempotencyInterceptor } from '../../common/interceptors/idempotency.interceptor';

@ApiTags('MCP (Model Context Protocol)')
@Controller('mcp')
export class McpController {
    constructor(private readonly mcpService: McpService) { }

    @Post('message')
    @UseGuards(WebhookSignatureGuard)
    @UseInterceptors(IdempotencyInterceptor)
    @ApiOperation({ summary: 'Handle raw MCP SSE/HTTP messages from LLM clients (Protected by Webhook & Idempotency)' })
    @ApiConsumes('application/json')
    @ApiProduces('application/json')
    async handleMessage(@Req() req: Request, @Res() res: Response) {
        return this.mcpService.handleExpressRequest(req, res);
    }

    /**
     * Q4: HIL approval endpoint — called by human operator or a Slack webhook bot.
     * Once POSTed, the `payouts.execute` checkpointed state is unblocked.
     */
    @Post('approve/:token')
    @ApiOperation({ summary: 'Approve a pending HIL (Human-in-the-Loop) execution checkpoint' })
    async approveHilExecution(@Param('token') token: string) {
        return this.mcpService.approveExecution(token);
    }
}
