import Ticket from './models/Ticket.js';
import { seedTickets } from './data.js';

let tickets = seedTickets.map((ticket) => ({ ...ticket }));

export function makeStore(useMemoryStore) {
  const memory = Boolean(useMemoryStore);
  return {
    async list(filters = {}) {
      if (!memory) {
        const query = {};
        if (filters.status) query.status = filters.status;
        if (filters.priority) query.priority = filters.priority;
        if (filters.search) {
          query.$or = ['subject', 'customerName', 'email', 'id'].map((field) => ({
            [field]: { $regex: filters.search, $options: 'i' }
          }));
        }
        return Ticket.find(query).sort({ createdAt: -1 }).lean();
      }
      const term = filters.search?.toLowerCase();
      return tickets.filter(
        (ticket) =>
          (!filters.status || ticket.status === filters.status) &&
          (!filters.priority || ticket.priority === filters.priority) &&
          (!term ||
            [ticket.id, ticket.subject, ticket.customerName, ticket.email].some((value) =>
              value.toLowerCase().includes(term)
            ))
      );
    },
    async get(id) {
      return memory ? tickets.find((ticket) => ticket.id === id) : Ticket.findOne({ id }).lean();
    },
    async create(data) {
      const existing = memory ? tickets : await Ticket.find({}, { id: 1 }).lean();
      const id = `TCK-${String(Math.max(1000, ...existing.map((ticket) => Number(ticket.id.slice(4)) || 0)) + 1)}`;
      const ticket = {
        id,
        ...data,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      if (memory) {
        tickets.unshift(ticket);
        return ticket;
      }
      return Ticket.create(ticket);
    },
    async update(id, data) {
      if (memory) {
        const ticket = tickets.find((item) => item.id === id);
        if (!ticket) return null;
        Object.assign(ticket, data, { updatedAt: new Date().toISOString() });
        return ticket;
      }
      return Ticket.findOneAndUpdate({ id }, data, { new: true, runValidators: true }).lean();
    },
    async metrics() {
      const all = memory ? tickets : await Ticket.find().lean();
      const count = (predicate) => all.filter(predicate).length;
      const processed = all.filter((ticket) => Boolean(ticket.workflow || ticket.supervisor));
      const resolvedTickets = all.filter((ticket) => ticket.status === 'Resolved' && ticket.createdAt && ticket.updatedAt);
      const avgHours = resolvedTickets.length
        ? Number(
            (
              resolvedTickets.reduce(
                (sum, t) => sum + Math.max(0, new Date(t.updatedAt) - new Date(t.createdAt)) / 36e5,
                0
              ) / resolvedTickets.length
            ).toFixed(1)
          )
        : 0;
      const failedOrFallback = processed.filter(
        (ticket) =>
          ticket.supervisor?.decision === 'REJECTED' ||
          [ticket.classification, ticket.knowledge, ticket.investigation, ticket.resolution, ticket.supervisor].some(
            (stage) => stage?.status === 'completed_with_fallback'
          )
      ).length;

      return {
        total: all.length,
        open: count((ticket) => ticket.status === 'Open'),
        resolved: count((ticket) => ticket.status === 'Resolved'),
        highPriority: count((ticket) => ['High', 'Critical'].includes(ticket.priority)),
        automaticallyProcessed: count((ticket) => ticket.supervisor?.decision === 'APPROVED'),
        humanReview: count((ticket) => ticket.supervisor?.decision === 'HUMAN_REVIEW'),
        averageResolutionHours: avgHours,
        agentFailureRate: processed.length ? Number((failedOrFallback / processed.length).toFixed(2)) : 0,
        store: memory ? 'memory' : 'mongodb'
      };
    },
    async resetMemory() {
      tickets = seedTickets.map((ticket) => ({ ...ticket }));
    }
  };
}
