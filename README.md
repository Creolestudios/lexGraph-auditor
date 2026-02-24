  # LexGraph Auditor — Intelligent Contract Compliance Engine & MCP Server

> A TypeScript/NestJS application for analyzing and managing legal contracts using Neo4j and AI-powered document processing, with a modern Next.js frontend. .

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-18+-339933?style=for-the-badge&logo=node.js&logoColor=white" />
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white" />
  <img src="https://img.shields.io/badge/NestJS-9.x-E0234E?style=for-the-badge&logo=nestjs&logoColor=white" />
  <img src="https://img.shields.io/badge/MCP-SSE%20Transport-8B5CF6?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Neo4j-5.x-018BFF?style=for-the-badge&logo=neo4j&logoColor=white" />
</p>

---

## 🏗️ Architecture Overview

```
┌──────────────────────────────────────────────────────────────────┐
│                     Claude 3.5 Sonnet / LLM                      │
│                (agentic workflow calls tools via MCP)             │
└────────────────────────────┬─────────────────────────────────────┘
                             │ JSON-RPC over SSE
                             ▼
┌──────────────────────────────────────────────────────────────────┐
│                     NestJS MCP Controller                        │
│  ┌──────────────────┐  ┌──────────────────┐  ┌───────────────┐  │
│  │ WebhookSignature │  │   Idempotency    │  │  Rate Limiter │  │
│  │     Guard        │──│   Interceptor    │──│  (express)    │  │
│  │  (HMAC-SHA256)   │  │ (Check-Lock-Act  │  │  100/15min    │  │
│  │                  │  │   -Release)      │  │               │  │
│  └──────────────────┘  └──────────────────┘  └───────────────┘  │
│                             │                                    │
│  ┌──────────────────────────▼───────────────────────────────┐   │
│  │              MCP Tool Registry (Zod-Validated)           │   │
│  │  ┌─────────────────────┐  ┌──────────────────────────┐   │   │
│  │  │ auditor.extract_    │  │ accounts.getBalance      │   │   │
│  │  │ clauses             │  │ (accountId: regex/min/max)│   │   │
│  │  │ (contractId: UUID)  │  └──────────────────────────┘   │   │
│  │  └─────────────────────┘  ┌──────────────────────────┐   │   │
│  │  ┌─────────────────────┐  │ payouts.execute          │   │   │
│  │  │ payouts.simulate    │  │ (HIL: checkpoint →       │   │   │
│  │  │ (amount/currency/   │  │  human approve → resume) │   │   │
│  │  │  destinationId)     │  └──────────────────────────┘   │   │
│  │  └─────────────────────┘                                 │   │
│  └──────────────────────────────────────────────────────────┘   │
│                             │                                    │
│  ┌──────────────────────────▼───────────────────────────────┐   │
│  │  OAuth2 Client Credentials (JWT + Token Cache)           │   │
│  │  Per-tool scopes: auditor:read, finance:write            │   │
│  └──────────────────────────────────────────────────────────┘   │
│                             │                                    │
│  ┌──────────────────────────▼───────────────────────────────┐   │
│  │  PII Redaction Logger (structured JSON, masks SSN/PII)   │   │
│  └──────────────────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────────────────────┘
                             │
              ┌──────────────┴──────────────┐
              ▼                             ▼
     ┌──────────────┐             ┌──────────────┐
     │    Neo4j      │             │   Gemini /   │
     │ (Knowledge    │             │   Bedrock    │
     │   Graph)      │             │   (LLM AI)   │
     └──────────────┘             └──────────────┘
```

---

## 🗝️ Detailed Feature Breakdown

### 1. Live MCP Server (`@modelcontextprotocol/sdk`)

The server is built with the official Anthropic MCP SDK and registers **4 tools** that Claude 3.5 Sonnet (or any MCP-compatible LLM client) can invoke:

| Tool Name | Type | Description |
|---|---|---|
| `auditor.extract_clauses` | Read | Extracts and counts clauses from a contract graph node |
| `accounts.getBalance` | Read | Fetches account balance from a simulated ledger |
| `payouts.simulate` | Simulate | Runs a payout simulation without mutating state |
| `payouts.execute` | Controlled Write (HIL) | Executes a real payout — requires human approval first |

```typescript
// src/modules/mcp/mcp.service.ts — Tool registration with Zod schemas
this.mcpServer.tool(
  'payouts.simulate',
  {
    amount: z.number().positive().max(1000000, "Simulation limit exceeded"),
    currency: z.string().length(3).regex(/^[A-Z]{3}$/, "Must be ISO 4217 Currency Code"),
    destinationId: z.string().min(1)
  },
  async ({ amount, currency, destinationId }) => { /* ... */ }
);
```

**Transport**: Server-Sent Events (SSE) via `SSEServerTransport`, exposed at `POST /mcp/message`.

---

### 2. Idempotency Enforcement — Check-Lock-Act-Release

> **JD Q1**: _"Show your idempotency implementation; how do you handle conflicting requests with the same key?"_

Implemented as a NestJS `Interceptor` applied to all MCP tool endpoints:

```
Request → [1. CHECK cache] → [2. LOCK key] → [3. ACT (execute tool)] → [4. RELEASE & cache response]
```

**Conflict handling strategies:**

| Scenario | HTTP Response | Behavior |
|---|---|---|
| First request with key | `200 OK` | Executes tool, caches result |
| Duplicate key + **same** payload | `200 OK` | Returns cached response (no re-execution) |
| Duplicate key + **different** payload | `422 Unprocessable Entity` | Rejects — payload drift detected |
| Concurrent request while key is `PROCESSING` | `409 Conflict` | Rejects — lock already held |
| Request fails during execution | Lock **released** | Client can safely retry |

```typescript
// src/common/interceptors/idempotency.interceptor.ts
if (existingRecord.payloadString !== payloadString) {
    throw new HttpException('Idempotency key used with different payload',
                             HttpStatus.UNPROCESSABLE_ENTITY); // 422
}
```

---

### 3. OAuth2 Client Credentials + Token Caching

**Flow:**
1. Client sends `clientId` + `clientSecret`
2. Server validates credentials
3. **Checks cache first** (in-memory Map, production → Redis with TTL)
4. On cache miss: mints a scoped JWT with `expiresIn: '1h'` and caches it
5. On cache hit: returns cached token (zero latency)

```typescript
// src/modules/auth/auth.service.ts
const cachedToken = this.tokenCache.get(cacheKey);
if (cachedToken && cachedToken.expiresAt > Date.now()) {
    return { access_token: cachedToken.token }; // Cache hit — no re-mint
}
```

**Per-tool scopes** embedded in the JWT payload:
```typescript
const payload = { sub: clientId, scopes: ['auditor:read', 'finance:write'] };
```

---

### 4. Webhook Signature Verification (HMAC-SHA256)

Every inbound `/mcp/message` request is guarded by `WebhookSignatureGuard`:

```typescript
// src/common/guards/webhook-signature.guard.ts
const expectedSignature = crypto
    .createHmac('sha256', this.WEBHOOK_SECRET)
    .update(payload)
    .digest('hex');

if (signature !== expectedSignature) {
    throw new UnauthorizedException('Invalid webhook signature');
}
```

Missing or invalid `x-webhook-signature` → immediate `401 Unauthorized`.

---

### 5. Structured Logging with PII Redaction

> **JD Q2**: _"How do you enforce per-tool scopes and redact PII in logs?"_

Custom `PiiRedactionLogger` implements NestJS `LoggerService`:

- **Recursively** traverses all log objects
- Masks sensitive keys: `ssn`, `password`, `token`, `credit_card`, `amount`, `accountnumber`
- Outputs **structured JSON** with ISO timestamps (ready for ELK/CloudWatch ingestion)

```json
{
  "timestamp": "2026-02-24T11:05:32.000Z",
  "level": "INFO",
  "message": {
    "accountId": "acc_001",
    "amount": "[REDACTED]",
    "ssn": "[REDACTED]"
  }
}
```

Injected globally in `main.ts`:
```typescript
const app = await NestFactory.create(AppModule, { logger: new PiiRedactionLogger() });
```

---

### 6. Human-in-the-Loop (HIL) / Step-Up at Tool Boundary

> **JD Q4**: _"How would you integrate step-up/HIL at the tool boundary?"_

The `payouts.execute` tool is classified as a **HIGH-RISK controlled write** (JD Weeks 5–8). The tool boundary enforces a checkpoint-and-resume pattern:

```
LLM calls payouts.execute
       │
       ▼
  ┌─────────────────────┐
  │ No approvalToken?   │──YES──▶ Create checkpoint (PENDING)
  │                     │         Notify operator (Slack/email)
  └─────────────────────┘         Return { status: PENDING_APPROVAL, approvalToken }
       │                                     │
       ▼                                     ▼
  Token provided?              Human POSTs /mcp/approve/:token
       │                                     │
       ▼                                     ▼
  Checkpoint APPROVED?         approvalStore status → APPROVED
       │
       ▼
  ✅ Execute controlled write
  Return { status: executed, transactionId }
```

```typescript
// Step 1: LLM tool call triggers checkpoint creation
const token = crypto.randomUUID();
this.approvalStore.set(token, {
    status: 'PENDING',
    payload: { amount, currency, destinationId },
    createdAt: Date.now()
});

// Step 3: Human approves via REST endpoint
@Post('approve/:token')
async approveHilExecution(@Param('token') token: string) {
    return this.mcpService.approveExecution(token);
}
```

---

### 7. Rate Limiting

Global `express-rate-limit` middleware:

```typescript
// src/main.ts
app.use(rateLimit({
    windowMs: 15 * 60 * 1000, // 15-minute sliding window
    max: 100,                  // 100 requests per IP
    message: 'Too many requests from this IP, please try again later.',
}));
```

---

### 8. Zod Schema Validation (Runtime Boundary Control)

All MCP tool parameters are validated at the **tool boundary** using Zod (replacing AJV for tighter TypeScript integration):

| Parameter | Validation Rule |
|---|---|
| `contractId` | `z.string().uuid()` |
| `accountId` | `z.string().min(5).max(50).regex(/^[a-zA-Z0-9_-]+$/)` |
| `amount` | `z.number().positive().max(1000000)` |
| `currency` | `z.string().length(3).regex(/^[A-Z]{3}$/)` — ISO 4217 |
| `destinationId` | `z.string().min(1)` |
| `approvalToken` | `z.string().optional()` |

Invalid inputs from the LLM are **rejected before any business logic executes**, preventing hallucinated parameters from reaching the data layer.

---

## 🧪 Contract & Negative Test Suite (Newman / Postman)

> **JD Q3**: _"Share contract/negative test samples (Schemathesis/Dredd/Postman/Newman)."_

A full **Newman E2E collection** is included at [`test/newman_mcp_collection.json`](test/newman_mcp_collection.json), covering all 4 interview questions:

| # | Test Name | Assertion |
|---|---|---|
| Q1-A | First request succeeds | `200 OK` |
| Q1-B | Duplicate key + same payload → cached response | `200 OK` (replay, no re-execution) |
| Q1-C | Same key + **different** payload → drift rejection | `422 Unprocessable Entity` |
| Q2 | Missing webhook signature | `401 Unauthorized` |
| Q3-A | Invalid currency code (`"usd"` lowercase) | Zod rejection (non-200 / error in body) |
| Q3-B | Negative amount (`-50`) | Zod rejection (non-200 / error in body) |

### Running Tests

```bash
# Unit tests
npm test

# Run the full Newman E2E suite against a running server
npx newman run test/newman_mcp_collection.json -e test/env.json

# Coverage report
npm run test:cov
```

---

## 🛡️ Security Features

| Feature | Implementation |
|---|---|
| JWT Authentication | `@nestjs/jwt` + `passport-jwt` strategy |
| OAuth2 Client Credentials | Token cache with TTL-based expiry |
| Webhook HMAC-SHA256 | Guard on MCP transport layer |
| Rate Limiting | 100 req / 15 min (express-rate-limit) |
| Helmet.js | Security headers (XSS, HSTS, etc.) |
| Input Validation | Zod (MCP tools) + class-validator (REST DTOs) |
| CORS | Configurable origin policy |
| PII Redaction | Recursive key masking in structured logs |

---

## 🔧 Tech Stack

### Backend
- **Runtime**: Node.js 18+ with TypeScript 4.7+
- **Framework**: NestJS 9
- **MCP SDK**: `@modelcontextprotocol/sdk` (SSE Transport)
- **Database**: Neo4j 5 (Graph Database)
- **Validation**: Zod + class-validator
- **AI/LLM**: Google Generative AI (`@google/generative-ai`) + AWS Bedrock
- **Auth**: `@nestjs/jwt`, `@nestjs/passport`, `passport-jwt`
- **Testing**: Jest, Newman (Postman CLI), Supertest

### Frontend
- **Framework**: Next.js 14 with TypeScript
- **Styling**: Tailwind CSS
- **UI Components**: Headless UI, Heroicons
- **File Upload**: React Dropzone
- **HTTP Client**: Axios

---

## 📁 Project Structure

```
LexGraph-Auditor/
├── src/
│   ├── main.ts                                    # Bootstrap: PII logger, Helmet, rate limiter
│   ├── app.module.ts                              # Root module
│   │
│   ├── common/
│   │   ├── guards/
│   │   │   └── webhook-signature.guard.ts         # ✅ HMAC-SHA256 webhook verification
│   │   ├── interceptors/
│   │   │   └── idempotency.interceptor.ts         # ✅ Check-Lock-Act-Release idempotency
│   │   └── logger/
│   │       └── pii-redaction.logger.ts            # ✅ Structured PII redaction logging
│   │
│   └── modules/
│       ├── mcp/
│       │   ├── mcp.controller.ts                  # ✅ MCP SSE endpoint + HIL approval route
│       │   ├── mcp.service.ts                     # ✅ Tool registry (Zod schemas + HIL)
│       │   └── mcp.module.ts
│       │
│       ├── auth/
│       │   ├── auth.controller.ts                 # Login endpoint
│       │   ├── auth.service.ts                    # ✅ OAuth2 client credentials + token cache
│       │   ├── auth.module.ts
│       │   └── jwt.strategy.ts                    # Passport JWT strategy
│       │
│       ├── api/
│       │   ├── contract.controller.ts             # REST contract endpoints (CRUD)
│       │   ├── contract.service.ts                # Neo4j graph queries
│       │   ├── api.module.ts
│       │   └── dto/
│       │       └── document-analysis-request.dto.ts
│       │
│       ├── database/
│       │   ├── neo4j.module.ts                    # Neo4j driver provider
│       │   ├── neo4j.constants.ts
│       │   └── neo4j-config.interface.ts
│       │
│       └── documents/
│           ├── document.processor.ts              # PDF/text extraction
│           ├── document.analyzer.ts               # AI-powered contract analysis
│           └── documents.module.ts
│
├── frontend/                                       # Next.js 14 frontend
│   └── src/
│       ├── app/                                    # App router (layout, page, globals.css)
│       └── components/                             # Navbar, DocumentUpload, ContractList
│
├── test/
│   └── newman_mcp_collection.json                 # ✅ Newman E2E suite (6 tests, 4 JD questions)
│
├── scripts/
│   └── init-db.ts                                 # Neo4j schema initialization
│
├── package.json                                    # Dependencies + scripts
├── tsconfig.json                                   # TypeScript config
└── README.md                                       # This file
```

---

## 🚀 Quick Start

### Prerequisites

- Node.js 18+
- Neo4j 4.4+ (Desktop or Cloud)
- npm or yarn
- Google Cloud API key (for contract analysis)

### Backend Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your Neo4j, JWT, and API key settings

# 3. Initialize database
npm run db:init

# 4. Start development server
npm run start:dev
```

**Available at:**
- API: `http://localhost:3000`
- Swagger UI: `http://localhost:3000/api`

### Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

**Available at:** `http://localhost:3001`

### Environment Variables

```env
# Server
PORT=3000
NODE_ENV=development

# Neo4j
NEO4J_URI=bolt://localhost:7687
NEO4J_USER=neo4j
NEO4J_PASSWORD=your_secure_password

# Auth
JWT_SECRET=your_jwt_secret_key
JWT_EXPIRES_IN=1d

# AI Providers
GOOGLE_API_KEY=your_google_api_key

# AWS Bedrock (optional)
AWS_REGION=us-west-2
AWS_ACCESS_KEY_ID=your_access_key
AWS_SECRET_ACCESS_KEY=your_secret_key

# Webhook
WEBHOOK_SECRET=your_webhook_secret
```

---

## 📊 API Endpoints

### MCP (Agentic)
| Method | Endpoint | Guard / Interceptor | Description |
|---|---|---|---|
| `POST` | `/mcp/message` | `WebhookSignatureGuard` + `IdempotencyInterceptor` | MCP tool invocation (SSE transport) |
| `POST` | `/mcp/approve/:token` | — | HIL approval endpoint |

### Authentication
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/login` | User login (returns JWT) |
| `POST` | `/auth/client-credentials` | OAuth2 client grant (cached tokens) |

### Contracts (JWT-Protected)
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/contracts/upload` | Upload contract document |
| `POST` | `/contracts/:id/analyze` | Trigger AI analysis |
| `GET`  | `/contracts/:id` | Get contract details |
| `GET`  | `/contracts/:id/parties` | Get involved parties |
| `GET`  | `/contracts/:id/obligations` | Get obligations |
| `GET`  | `/contracts/:id/compliance` | Run compliance check |

---

## 📅 Engagement Model Alignment

| Phase | Timeline | JD Deliverable | Project Status |
|---|---|---|---|
| **Week 0 (Paid Test)** | 8 hours | `accounts.getBalance` + `payouts.simulate` with Zod, OAuth2 cache, idempotency, and 6–8 tests | ✅ Implemented |
| **Weeks 1–4 (MVP)** | Read + Simulate | `auditor.extract_clauses`, document processing pipeline, Neo4j graph model | ✅ Implemented |
| **Weeks 5–8 (Hardening)** | Controlled Writes | `payouts.execute` with HIL checkpoint, webhook guard, PII redaction, security reviews | ✅ Implemented |

---

## 📝 Interview Question Answers (Code Links)

### Q1: Idempotency — how do you handle conflicting requests with the same key?
→ [`src/common/interceptors/idempotency.interceptor.ts`](src/common/interceptors/idempotency.interceptor.ts)  
Check-Lock-Act-Release pattern. Payload drift returns `422`, concurrent processing returns `409`, successful replays return cached `200`.

### Q2: How do you enforce per-tool scopes and redact PII in logs?
→ **Scopes**: [`src/modules/auth/auth.service.ts`](src/modules/auth/auth.service.ts) — JWT contains `scopes: ['auditor:read', 'finance:write']`  
→ **PII**: [`src/common/logger/pii-redaction.logger.ts`](src/common/logger/pii-redaction.logger.ts) — Recursive key masking in structured JSON output

### Q3: Contract/negative test samples?
→ [`test/newman_mcp_collection.json`](test/newman_mcp_collection.json) — 6-test Newman suite covering idempotency replay, payload drift, missing signatures, and Zod rejections (invalid currency, negative amounts)

### Q4: How would you integrate step-up/HIL at the tool boundary?
→ [`src/modules/mcp/mcp.service.ts`](src/modules/mcp/mcp.service.ts) `registerHilTools()` — Checkpoint-and-resume pattern. Tool creates `PENDING` approval, returns token to LLM, human approves via `POST /mcp/approve/:token`, LLM re-invokes with token to complete the controlled write.

---

## 🔄 Development Status

| Feature | Status |
|---|---|
| MCP Server (SSE Transport) | ✅ Complete |
| MCP Tools (4 registered) | ✅ Complete |
| Zod Schema Validation | ✅ Complete |
| Idempotency Interceptor (CLAR pattern) | ✅ Complete |
| OAuth2 Client Credentials + Token Cache | ✅ Complete |
| Webhook Signature Guard (HMAC-SHA256) | ✅ Complete |
| Rate Limiting | ✅ Complete |
| PII Redaction Logger | ✅ Complete |
| Human-in-the-Loop (Step-Up) | ✅ Complete |
| Newman E2E Test Suite | ✅ Complete |
| Document Upload & Processing | ✅ Complete |
| AI-Powered Contract Analysis | ✅ Complete |
| Neo4j Graph Data Model | ✅ Complete |
| Next.js 14 Frontend | ✅ Complete |
| Advanced Compliance Rules Engine | 🚧 In Progress |
| Real-time Notifications | 🚧 Planned |
| Advanced Analytics & Reporting | 🚧 Planned |

---

## 📜 License

Proprietary — All Rights Reserved

---

<p align="center">
  Built with ❤️ as a live portfolio project for the <strong>AI & Agentic Systems Architect</strong> role.
</p>
