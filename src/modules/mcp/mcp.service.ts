import { Injectable, OnModuleInit, Logger, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';

@Injectable()
export class McpService implements OnModuleInit {
    private readonly logger = new Logger(McpService.name);
    private mcpServer: McpServer;
    private transport: SSEServerTransport | null = null;
    /** Simulated Redis store for HIL approval checkpoints */
    private approvalStore = new Map<string, { status: string; payload: any; createdAt: number }>();

    onModuleInit() {
        this.logger.log('Initializing Model Context Protocol (MCP) Server capabilities');

        this.mcpServer = new McpServer({
            name: 'LexGraph-Auditor-MCP',
            version: '1.2.0'
        });

        this.registerAuditorTools();
        this.registerFinanceTools();
        this.registerHilTools();
    }

    private registerAuditorTools() {
        this.mcpServer.tool(
            'auditor.extract_clauses',
            {
                contractId: z.string().uuid({ message: 'contractId must be a valid UUID' })
            },
            async ({ contractId }) => {
                this.logger.log(`Executing auditor.extract_clauses [contractId: ${contractId}]`);
                try {
                    // LLM/RAG Integration hook
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ status: 'success', contractId, clauses_extracted: 12 }) }]
                    };
                } catch (error) {
                    this.logger.error(`Failed to extract clauses for ${contractId}:`, error);
                    throw new HttpException('Failed to process contract graph', HttpStatus.INTERNAL_SERVER_ERROR);
                }
            }
        );
    }

    private registerFinanceTools() {
        this.mcpServer.tool(
            'accounts.getBalance',
            {
                accountId: z.string().min(5).max(50).regex(/^[a-zA-Z0-9_-]+$/)
            },
            async ({ accountId }) => {
                this.logger.log(`Executing accounts.getBalance [accountId: ${accountId}]`);
                try {
                    // Delegate to internal ledger service
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ accountId, balance: 14500.50, currency: 'USD' }) }]
                    };
                } catch (error) {
                    this.logger.error(`Ledger fetch failed for ${accountId}:`, error);
                    throw new HttpException('Ledger service unavailable', HttpStatus.SERVICE_UNAVAILABLE);
                }
            }
        );

        this.mcpServer.tool(
            'payouts.simulate',
            {
                amount: z.number().positive().max(1000000, "Simulation limit exceeded"),
                currency: z.string().length(3).regex(/^[A-Z]{3}$/, "Must be ISO 4217 Currency Code"),
                destinationId: z.string().min(1)
            },
            async ({ amount, currency, destinationId }) => {
                this.logger.log(`Executing payouts.simulate [amount: ${amount}, currency: ${currency}, dest: ${destinationId}]`);

                // Idempotency state is verified prior to execution via X-Idempotency-Key Interceptor
                try {
                    return {
                        content: [{
                            type: 'text',
                            text: JSON.stringify({
                                status: 'simulated_success',
                                transactionId: `txn_sim_${crypto.randomUUID()}`,
                                amount,
                                currency,
                                destinationId,
                                timestamp: new Date().toISOString()
                            })
                        }]
                    };
                } catch (error) {
                    this.logger.error(`Payout simulation failed:`, error);
                    throw new HttpException('Simulation engine failure', HttpStatus.INTERNAL_SERVER_ERROR);
                }
            }
        );
    }

    /**
     * Q4: Human-in-the-Loop (HIL) Tool Boundary
     * 
     * `payouts.execute` is flagged as a HIGH-RISK tool that requires human approval
     * before it modifies any financial state (a "controlled write" as per JD Weeks 5-8).
     *
     * Pattern:
     *   1. LLM calls `payouts.execute` → tool intercepts, creates a checkpoint, returns PENDING status.
     *   2. System notifies a human operator (via Slack/email webhook in production).
     *   3. Human approves via POST /mcp/approve/:approvalToken
     *   4. The tool's continuation resumes and the actual write is executed.
     */
    private registerHilTools() {
        this.mcpServer.tool(
            'payouts.execute',
            {
                amount: z.number().positive().max(50000, "Write limit exceeded; requires board approval above $50k"),
                currency: z.string().length(3).regex(/^[A-Z]{3}$/, "Must be ISO 4217 Currency Code"),
                destinationId: z.string().min(1),
                approvalToken: z.string().optional().describe('Provided after human operator approves this execution')
            },
            async ({ amount, currency, destinationId, approvalToken }) => {
                this.logger.log(`HIL Tool Request: payouts.execute [amount: ${amount}, token: ${approvalToken ?? 'none'}]`);

                // --- Step 4: Token provided — check if approved ---
                if (approvalToken) {
                    const checkpoint = this.approvalStore.get(approvalToken);
                    if (!checkpoint) {
                        throw new HttpException('Invalid or expired approval token', HttpStatus.UNAUTHORIZED);
                    }
                    if (checkpoint.status !== 'APPROVED') {
                        return {
                            content: [{ type: 'text', text: JSON.stringify({ status: 'PENDING_APPROVAL', message: 'Still awaiting human approval.' }) }]
                        };
                    }

                    // Approval confirmed — proceed with controlled write
                    this.approvalStore.delete(approvalToken);
                    const transactionId = `txn_live_${crypto.randomUUID()}`;
                    this.logger.log(`HIL Approved: Executing write [txnId: ${transactionId}]`);
                    return {
                        content: [{ type: 'text', text: JSON.stringify({ status: 'executed', transactionId, amount, currency, destinationId }) }]
                    };
                }

                // --- Step 1: No token — create a pending approval checkpoint (interrupt) ---
                const token = crypto.randomUUID();
                this.approvalStore.set(token, {
                    status: 'PENDING',
                    payload: { amount, currency, destinationId },
                    createdAt: Date.now()
                });

                // --- Step 2: Notify operator (in production: POST to Slack/PagerDuty webhook) ---
                this.logger.warn(`HIL INTERRUPT: payouts.execute requires approval. Token: ${token} — notifying operator.`);

                // --- Step 3: Return PENDING with the approval token for the LLM to surface to the user ---
                return {
                    content: [{
                        type: 'text',
                        text: JSON.stringify({
                            status: 'PENDING_APPROVAL',
                            approvalToken: token,
                            message: `This action requires human approval. POST to /mcp/approve/${token} to confirm.`,
                            payload: { amount, currency, destinationId }
                        })
                    }]
                };
            }
        );
    }

    /**
     * Called by McpController POST /mcp/approve/:token
     * Simulates the human operator clicking "Approve" in Slack/Dashboard.
     */
    public approveExecution(token: string): { success: boolean, message: string } {
        const checkpoint = this.approvalStore.get(token);
        if (!checkpoint) {
            throw new HttpException('Approval token not found or expired', HttpStatus.NOT_FOUND);
        }
        this.approvalStore.set(token, { ...checkpoint, status: 'APPROVED' });
        this.logger.log(`HIL Token ${token} approved by human operator`);
        return { success: true, message: `Approval recorded. LLM can now re-invoke payouts.execute with approvalToken: ${token}` };
    }

    public async handleExpressRequest(req: Request, res: Response) {
        if (!this.transport) {
            this.transport = new SSEServerTransport('/mcp/message', res);
            await this.mcpServer.connect(this.transport);
        }

        try {
            await this.transport.handlePostMessage(req, res);
        } catch (error) {
            this.logger.error('MCP Transport protocol error:', error);
            if (!res.headersSent) {
                res.status(HttpStatus.BAD_REQUEST).json({ error: 'Invalid MCP payload' });
            }
        }
    }
}
