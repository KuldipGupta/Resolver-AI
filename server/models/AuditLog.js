import mongoose from 'mongoose';
const schema = new mongoose.Schema({ actor: String, action: String, ticketId: String, approvalId: String, idempotencyKey: { type: String, index: true, sparse: true }, detail: mongoose.Schema.Types.Mixed }, { timestamps: true, versionKey: false });
export default mongoose.model('AuditLog', schema);
