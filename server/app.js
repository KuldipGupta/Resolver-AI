import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { makeStore } from './store.js';
import { classifyTicket } from './agents/classificationAgent.js';
import { retrieveKnowledge } from './agents/knowledgeAgent.js';
import { makeKnowledgeStore } from './knowledge.js';
import { investigate } from './investigation.js';
import { recommendResolution } from './resolution.js';
import { supervise } from './supervisor.js';
import { runWorkflow } from './workflow.js';
import { authenticate, authorize, login } from './auth.js';
import { makeRecords } from './records.js';

const validStatuses = ['Open', 'In Progress', 'Waiting on Customer', 'Resolved'];
const validPriorities = ['Low', 'Medium', 'High', 'Critical'];

export function createApp({ useMemoryStore = true, io = null } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  const store = makeStore(useMemoryStore);
  const knowledge = makeKnowledgeStore(useMemoryStore);
  const records = makeRecords(useMemoryStore);

  knowledge.ensureDefaults().catch((err) => console.error('Failed to ensure default knowledge docs:', err));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, callback) => callback(null, ['text/plain', 'application/pdf'].includes(file.mimetype))
  });

  app.use(cors({ origin: process.env.CLIENT_ORIGIN || true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(morgan('dev'));
  app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const session = await login(req.body.email || '', req.body.password || '', useMemoryStore);
      if (!session) return res.status(401).json({ error: 'Invalid email or password' });
      res.json(session);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/health', (_req, res) => res.json({ status: 'ok', store: useMemoryStore ? 'memory' : 'mongodb' }));

  app.get('/api/dashboard', async (_req, res, next) => {
    try {
      res.json(await store.metrics());
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/analytics', async (_req, res, next) => {
    try {
      const tickets = await store.list();
      const group = (getter) =>
        Object.fromEntries(
          tickets.reduce((map, ticket) => {
            const key = getter(ticket) || 'Not processed';
            map.set(key, (map.get(key) || 0) + 1);
            return map;
          }, new Map())
        );
      res.json({
        categories: group((ticket) => ticket.category),
        priorities: group((ticket) => ticket.priority),
        supervisor: group((ticket) => ticket.supervisor?.decision),
        humanInterventionRate: tickets.length
          ? tickets.filter((ticket) => ticket.supervisor?.decision === 'HUMAN_REVIEW').length / tickets.length
          : 0
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/approvals', authenticate(false), async (_req, res, next) => {
    try {
      res.json(await records.listApprovals());
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/audit-logs', authenticate(true), authorize('manager', 'admin'), async (_req, res, next) => {
    try {
      res.json(await records.listAudits());
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/knowledge-documents', async (_req, res, next) => {
    try {
      res.json(await knowledge.list());
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/knowledge-documents', upload.single('document'), async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Upload a TXT or PDF file' });
      let text;
      if (req.file.mimetype === 'text/plain') {
        text = req.file.buffer.toString('utf8');
      } else {
        const { PDFParse } = await import('pdf-parse');
        const parser = new PDFParse({ data: req.file.buffer });
        text = (await parser.getText()).text;
        await parser.destroy();
      }
      res.status(201).json(await knowledge.add({ name: req.file.originalname, mimeType: req.file.mimetype, text }));
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/knowledge-documents/:id', async (req, res, next) => {
    try {
      if (!(await knowledge.remove(req.params.id))) return res.status(404).json({ error: 'Document not found' });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/knowledge-search', async (req, res, next) => {
    try {
      if (typeof req.body.query !== 'string' || !req.body.query.trim()) {
        return res.status(400).json({ error: 'query is required' });
      }
      res.json(await knowledge.search(req.body.query));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/tickets', async (req, res, next) => {
    try {
      res.json(
        await store.list({
          search: req.query.search,
          status: req.query.status,
          priority: req.query.priority
        })
      );
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/tickets/:id', async (req, res, next) => {
    try {
      const ticket = await store.get(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      res.json(ticket);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets/:id/classify', async (req, res, next) => {
    try {
      const ticket = await store.get(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      const classification = await classifyTicket(ticket);
      const updated = await store.update(ticket.id, {
        category: classification.category,
        priority: classification.priority,
        classification
      });
      res.json(updated);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets/:id/knowledge', async (req, res, next) => {
    try {
      const ticket = await store.get(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      const knowledgeResult = await retrieveKnowledge(ticket, knowledge);
      res.json(await store.update(ticket.id, { knowledge: knowledgeResult }));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets/:id/investigate', async (req, res, next) => {
    try {
      const ticket = await store.get(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      const investigation = await investigate(ticket);
      res.json(await store.update(ticket.id, { investigation }));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets/:id/resolve', async (req, res, next) => {
    try {
      const ticket = await store.get(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      const resolution = await recommendResolution(ticket, knowledge);
      res.json(await store.update(ticket.id, { resolution }));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets/:id/supervise', async (req, res, next) => {
    try {
      const ticket = await store.get(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      const supervisor = await supervise(ticket);
      res.json(await store.update(ticket.id, { supervisor }));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets/:id/process', async (req, res, next) => {
    try {
      const ticket = await store.get(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      const socketIo = io || app.get('io');
      const progress = (agent, status) =>
        socketIo?.emit('agent:progress', { ticketId: ticket.id, agent, status, at: new Date().toISOString() });
      const result = await runWorkflow(ticket, knowledge, progress);
      const nextStatus =
        result.supervisor.decision === 'APPROVED'
          ? 'Resolved'
          : ticket.status === 'Open'
            ? 'In Progress'
            : ticket.status;
      const updated = await store.update(ticket.id, { ...result, status: nextStatus });
      if (result.supervisor.decision === 'HUMAN_REVIEW') {
        await records.createApproval({
          ticketId: ticket.id,
          decision: result.supervisor.decision,
          recommendation: result.resolution.recommendation,
          recommendedAction: result.resolution.recommendedAction
        });
      }
      res.json(updated);
    } catch (error) {
      next(error);
    }
  });

  app.patch('/api/approvals/:id', authenticate(true), authorize('manager', 'admin'), async (req, res, next) => {
    try {
      const status = req.body.status;
      if (!['Approved', 'Rejected'].includes(status)) {
        return res.status(400).json({ error: 'status must be Approved or Rejected' });
      }
      const approval = await records.decide(req.params.id, {
        status,
        reviewer: req.user.email,
        comment: String(req.body.comment || '').slice(0, 1000)
      });
      if (!approval) return res.status(404).json({ error: 'Approval not found' });
      await store.update(approval.ticketId, {
        status: status === 'Approved' ? 'Resolved' : 'Waiting on Customer'
      });
      await records.audit({
        actor: req.user.email,
        action: `approval_${status.toLowerCase()}`,
        ticketId: approval.ticketId,
        approvalId: String(approval._id)
      });
      res.json(approval);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/approvals/:id/actions', authenticate(true), authorize('manager', 'admin'), async (req, res, next) => {
    try {
      const { action, idempotencyKey } = req.body;
      if (
        !['refund_initiation', 'replacement_request', 'shipment_escalation', 'customer_notification'].includes(action) ||
        !idempotencyKey
      ) {
        return res.status(400).json({ error: 'valid action and idempotencyKey are required' });
      }
      const approval = (await records.listApprovals()).find((item) => String(item._id) === req.params.id);
      if (!approval || approval.status !== 'Approved') {
        return res.status(409).json({ error: 'An approved human decision is required before a simulated action' });
      }
      const result = await records.executeSimulated({
        actor: req.user.email,
        action,
        ticketId: approval.ticketId,
        approvalId: String(approval._id),
        idempotencyKey,
        detail: { simulated: true }
      });
      res.status(result.duplicate ? 200 : 201).json({
        ...result,
        message: result.duplicate
          ? 'No duplicate simulated action was created.'
          : 'Simulated action recorded; no external system was contacted.'
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets', async (req, res, next) => {
    try {
      const { subject, customerName, email, description, priority = 'Medium', category = 'Other' } = req.body;
      if (![subject, customerName, email, description].every((value) => typeof value === 'string' && value.trim())) {
        return res.status(400).json({ error: 'subject, customerName, email and description are required' });
      }
      if (!validPriorities.includes(priority)) return res.status(400).json({ error: 'Invalid priority' });
      res.status(201).json(
        await store.create({
          subject: subject.trim(),
          customerName: customerName.trim(),
          email: email.trim(),
          description: description.trim(),
          priority,
          category,
          status: 'Open'
        })
      );
    } catch (error) {
      next(error);
    }
  });

  app.patch('/api/tickets/:id', async (req, res, next) => {
    try {
      const changes = {};
      if (req.body.status) {
        if (!validStatuses.includes(req.body.status)) return res.status(400).json({ error: 'Invalid status' });
        changes.status = req.body.status;
      }
      if (typeof req.body.subject === 'string' && req.body.subject.trim()) changes.subject = req.body.subject.trim();
      if (typeof req.body.description === 'string' && req.body.description.trim()) {
        changes.description = req.body.description.trim();
      }
      const ticket = await store.update(req.params.id, changes);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      res.json(ticket);
    } catch (error) {
      next(error);
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  const distIndex = path.join(distDir, 'index.html');
  if (fs.existsSync(distIndex)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
      res.sendFile(distIndex);
    });
  }

  app.use((error, _req, res, _next) => {
    console.error(error);
    res.status(500).json({ error: 'Unexpected server error' });
  });

  return app;
}
