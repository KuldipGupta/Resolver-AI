# ResolveAI

ResolveAI is an AI-powered multi-agent customer support resolution platform built with React, Express, Socket.IO, LangGraph, and Groq.

## Architecture

`React Dashboard → Express API + Socket.IO → LangGraph 5-Agent StateGraph → Ticket / Knowledge / Approval / Audit Stores → MongoDB or In-Memory Store`

### Five Specialized Agents
1. **Ticket Classification Agent** (`server/agents/classificationAgent.js`) — Identifies the customer problem, classifies `category`, `priority`, `sentiment`, `department`, and `routedTo` queue using Groq (with deterministic fallback).
2. **Knowledge Retrieval Agent (RAG)** (`server/agents/knowledgeAgent.js`, `server/knowledge.js`) — Chunks uploaded TXT/PDF company policies (plus pre-seeded support policies) and retrieves supporting evidence using TF-IDF cosine + stemmed term similarity.
3. **Investigation Agent** (`server/investigation.js`) — Uses Groq tool calling (`find_customer_by_email`, `find_orders_by_customer_email`, `check_payment_status`, `check_shipment_status`, `review_previous_complaints`) against mock business records and captures `toolTrace`, `findings`, `rootCause`, and `evidence`.
4. **Resolution Agent** (`server/resolution.js`) — Synthesizes investigation and RAG evidence into a cited customer response draft and recommended action. Financial, replacement, and low-evidence cases always require human approval.
5. **Supervisor / Quality Agent** (`server/supervisor.js`) — Enforces deterministic safety/policy rules, checks cited identifiers for hallucinations, runs optional Groq QA auditing, and routes to `APPROVED`, `HUMAN_REVIEW`, or `REJECTED` (triggering a LangGraph self-correction loop back to Resolution on rejection).

## Run Locally

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Open http://localhost:5173 (API runs on http://localhost:5000).

### Environment Modes (`.env`)
- **In-memory demo mode (default):** `USE_MEMORY_STORE=true` runs immediately with seeded tickets and default policies.
- **MongoDB mode:** Set `USE_MEMORY_STORE=false` and `MONGODB_URI` in `.env`, then run `npm run seed` before `npm run dev`.
- **Groq LLM:** Set `LLM_PROVIDER=groq`, `GROQ_API_KEY`, and `GROQ_MODEL=openai/gpt-oss-20b`. When no key is set, all agents transparently use deterministic fallbacks.

### Demo Walkthrough
1. Open **All Tickets**, click **Fill laptop refund example** (or create any ticket), and click **Create ticket**.
2. Click **Run 5-agent workflow** to watch Classification → Knowledge → Investigation → Resolution → Supervisor progress over Socket.IO.
3. Open **Approvals**, sign in as `manager@resolveai.demo` / `demo-manager`, approve the case, and execute the idempotent simulated action (logged to `AuditLog`).

## Test & Build

```powershell
npm test
npm run build
```

## Deploy on Render

This repository includes a `render.yaml` blueprint for single-service deployment (Express serves the built React `dist/` bundle, REST API, and Socket.IO from one URL).

1. Sign in at https://dashboard.render.com and click **New +** → **Blueprint** (or **Web Service**) connected to `KuldipGupta/Resolver-AI`.
2. Render automatically uses:
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. Set the environment variable `GROQ_API_KEY` (from https://console.groq.com/keys) in Render's **Environment** tab (`USE_MEMORY_STORE=true`, `LLM_PROVIDER=groq`, `GROQ_MODEL=openai/gpt-oss-20b`, and `JWT_SECRET` are preconfigured in `render.yaml`).

