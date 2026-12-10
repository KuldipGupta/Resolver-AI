import { createServer } from 'node:http';
import { Server } from 'socket.io';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import vercelHandler from '../api/index.js';

const app = createApp({ useMemoryStore: true });

describe('ResolveAI 5-Agent System API', () => {
  it('reports dashboard metrics from seeded data', async () => {
    const response = await request(app).get('/api/dashboard');
    expect(response.status).toBe(200);
    expect(response.body.total).toBeGreaterThan(0);
    expect(response.body.store).toBe('memory');
  });

  it('serves API routes via the Vercel serverless handler', async () => {
    const response = await request(vercelHandler).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });

  it('handles Socket.IO polling without Express 404 or ERR_HTTP_HEADERS_SENT', async () => {
    const serverApp = createApp({ useMemoryStore: true });
    const httpServer = createServer(serverApp);
    const io = new Server(httpServer);
    serverApp.set('io', io);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    const { port } = httpServer.address();
    try {
      const handshake = await fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`);
      expect(handshake.status).toBe(200);
      const body = await handshake.text();
      expect(body).toContain('"sid"');
    } finally {
      io.close();
      httpServer.close();
    }
  });

  it('creates and retrieves a ticket', async () => {
    const payload = {
      subject: 'New support request',
      customerName: 'Test User',
      email: 'test@example.com',
      description: 'Need help with a laptop.',
      priority: 'Medium'
    };
    const created = await request(app).post('/api/tickets').send(payload);
    expect(created.status).toBe(201);
    const ticket = await request(app).get(`/api/tickets/${created.body.id}`);
    expect(ticket.body.subject).toBe(payload.subject);
  });

  it('rejects incomplete tickets', async () => {
    const response = await request(app).post('/api/tickets').send({ subject: 'Missing fields' });
    expect(response.status).toBe(400);
  });

  it('classifies a ticket with the transparent fallback when no provider is configured', async () => {
    const response = await request(app).post('/api/tickets/TCK-1002/classify');
    expect(response.status).toBe(200);
    expect(response.body.classification.category).toBe('Payment');
    expect(response.body.classification.source).toBe('deterministic-fallback');
    expect(response.body.classification.confidence).toBeGreaterThan(0);
    expect(response.body.classification.routedTo).toBeTruthy();
  });

  it('ingests and retrieves text knowledge evidence via TF-IDF RAG', async () => {
    const upload = await request(app)
      .post('/api/knowledge-documents')
      .attach('document', Buffer.from('Refunds are available within 30 days for unopened products.'), 'refund-policy.txt');
    expect(upload.status).toBe(201);
    const search = await request(app).post('/api/knowledge-search').send({ query: 'refund unopened product' });
    expect(search.status).toBe(200);
    expect(search.body.sufficient).toBe(true);
    expect(search.body.mode).toBe('tfidf-vector-rag');
    expect(search.body.evidence[0].documentName).toBe('refund-policy.txt');
  });

  it('runs standalone Knowledge Retrieval Agent on a ticket', async () => {
    const response = await request(app).post('/api/tickets/TCK-1001/knowledge');
    expect(response.status).toBe(200);
    expect(response.body.knowledge.sufficient).toBe(true);
    expect(response.body.knowledge.evidence.length).toBeGreaterThan(0);
  });

  it('investigates using actual mock payment records', async () => {
    const response = await request(app).post('/api/tickets/TCK-1002/investigate');
    expect(response.status).toBe(200);
    expect(response.body.investigation.rootCause).toContain('no linked order');
    expect(response.body.investigation.executedTools).toContain('check_payment_status');
    expect(response.body.investigation.evidence.some((item) => item.reference === 'PAY-1002')).toBe(true);
  });

  it('recommends but never executes a sensitive payment resolution', async () => {
    await request(app).post('/api/tickets/TCK-1002/investigate');
    const response = await request(app).post('/api/tickets/TCK-1002/resolve');
    expect(response.status).toBe(200);
    expect(response.body.resolution.recommendation).toContain('payment reconciliation');
    expect(response.body.resolution.requiresHumanApproval).toBe(true);
    expect(response.body.resolution.status).toBe('recommended');
  });

  it('forces human review for a financial recommendation', async () => {
    await request(app).post('/api/tickets/TCK-1002/classify');
    await request(app).post('/api/tickets/TCK-1002/investigate');
    await request(app).post('/api/tickets/TCK-1002/resolve');
    const response = await request(app).post('/api/tickets/TCK-1002/supervise');
    expect(response.status).toBe(200);
    expect(response.body.supervisor.decision).toBe('HUMAN_REVIEW');
    expect(response.body.supervisor.deterministicRulesApplied).toContain('financial-action-human-approval');
    expect(response.body.supervisor.hallucinationDetected).toBe(false);
  });

  it('runs the complete 5-agent workflow and creates a pending approval safely', async () => {
    const response = await request(app).post('/api/tickets/TCK-1002/process');
    expect(response.status).toBe(200);
    expect(response.body.workflow.history).toHaveLength(5);
    expect(response.body.workflow.history.map((h) => h.agent)).toEqual([
      'Classification',
      'Knowledge',
      'Investigation',
      'Resolution',
      'Supervisor'
    ]);
    expect(response.body.supervisor.decision).toBe('HUMAN_REVIEW');
    const approvals = await request(app).get('/api/approvals');
    expect(approvals.body.some((item) => item.ticketId === 'TCK-1002')).toBe(true);
  });

  it('processes the laptop delivery refund workflow end-to-end', async () => {
    const created = await request(app).post('/api/tickets').send({
      subject: 'Laptop ordered 10 days ago not arrived',
      customerName: 'Aarav Mehta',
      email: 'aarav@example.com',
      description: 'I ordered a laptop 10 days ago, but it has not arrived. I want my money back.'
    });
    expect(created.status).toBe(201);

    const processed = await request(app).post(`/api/tickets/${created.body.id}/process`);
    expect(processed.status).toBe(200);
    expect(processed.body.classification.category).toBe('Delivery');
    expect(processed.body.classification.priority).toBe('High');
    expect(processed.body.knowledge.sufficient).toBe(true);
    expect(processed.body.investigation.evidence.some((e) => e.reference === 'ORD-9001')).toBe(true);
    expect(processed.body.resolution.requiresHumanApproval).toBe(true);
    expect(processed.body.supervisor.decision).toBe('HUMAN_REVIEW');
  });

  it('auto-approves non-financial technical support tickets backed by evidence', async () => {
    const processed = await request(app).post('/api/tickets/TCK-1003/process');
    expect(processed.status).toBe(200);
    expect(processed.body.classification.category).toBe('Technical Issue');
    expect(processed.body.supervisor.decision).toBe('APPROVED');
    expect(processed.body.status).toBe('Resolved');

    const metrics = await request(app).get('/api/dashboard');
    expect(metrics.body.automaticallyProcessed).toBeGreaterThan(0);
    expect(metrics.body.humanReview).toBeGreaterThan(0);
  });

  it('issues a JWT for the demo manager account', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'manager@resolveai.demo', password: 'demo-manager' });
    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe('manager');
    expect(response.body.token).toBeTruthy();
  });

  it('detects hallucinated references in Supervisor QA', async () => {
    const created = await request(app).post('/api/tickets').send({
      subject: 'Delayed order check',
      customerName: 'Aarav Mehta',
      email: 'aarav@example.com',
      description: 'Checking order status.'
    });
    await request(app).post(`/api/tickets/${created.body.id}/classify`);
    await request(app).post(`/api/tickets/${created.body.id}/investigate`);
    const supervised = await request(app).post(`/api/tickets/${created.body.id}/supervise`);
    expect(supervised.status).toBe(200);
    expect(supervised.body.supervisor.decision).toBe('REJECTED');
  });

  it('requires manager approval and an idempotency key for simulated actions', async () => {
    await request(app).post('/api/tickets/TCK-1006/process');
    const approvals = await request(app).get('/api/approvals');
    const approval = approvals.body.find((item) => item.ticketId === 'TCK-1006');
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'manager@resolveai.demo', password: 'demo-manager' });
    const authorization = { Authorization: `Bearer ${login.body.token}` };

    await request(app)
      .patch(`/api/approvals/${approval._id}`)
      .set(authorization)
      .send({ status: 'Approved' })
      .expect(200);

    const first = await request(app)
      .post(`/api/approvals/${approval._id}/actions`)
      .set(authorization)
      .send({ action: 'replacement_request', idempotencyKey: 'test-action-1006' });
    expect(first.status).toBe(201);
    expect(first.body.simulated).toBe(true);

    const repeat = await request(app)
      .post(`/api/approvals/${approval._id}/actions`)
      .set(authorization)
      .send({ action: 'replacement_request', idempotencyKey: 'test-action-1006' });
    expect(repeat.body.duplicate).toBe(true);

    const logs = await request(app).get('/api/audit-logs').set(authorization);
    expect(logs.body.some((log) => log.action === 'replacement_request')).toBe(true);
  });
});
