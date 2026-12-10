import Approval from './models/Approval.js';
import AuditLog from './models/AuditLog.js';

let approvals = [];
let auditLogs = [];
let actionKeys = new Set();

export function makeRecords(memory) {
  return {
    async listApprovals() {
      return memory ? approvals : Approval.find().sort({ createdAt: -1 }).lean();
    },
    async listAudits() {
      return memory ? auditLogs : AuditLog.find().sort({ createdAt: -1 }).lean();
    },
    async createApproval(data) {
      const record = {
        _id: `APR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        status: 'Pending',
        ...data,
        createdAt: new Date().toISOString()
      };
      if (memory) {
        approvals.unshift(record);
        return record;
      }
      return Approval.create(data);
    },
    async decide(id, data) {
      if (memory) {
        const record = approvals.find((item) => item._id === id);
        if (!record) return null;
        Object.assign(record, data);
        return record;
      }
      return Approval.findByIdAndUpdate(id, data, { new: true }).lean();
    },
    async audit(data) {
      if (memory) {
        const record = {
          _id: `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          ...data,
          createdAt: new Date().toISOString()
        };
        auditLogs.unshift(record);
        return record;
      }
      return AuditLog.create(data);
    },
    async executeSimulated(data) {
      if (memory) {
        if (actionKeys.has(data.idempotencyKey)) return { duplicate: true };
        actionKeys.add(data.idempotencyKey);
      } else {
        const existing = await AuditLog.findOne({ idempotencyKey: data.idempotencyKey }).lean();
        if (existing) return { duplicate: true };
      }
      await this.audit(data);
      return { duplicate: false, simulated: true };
    }
  };
}
