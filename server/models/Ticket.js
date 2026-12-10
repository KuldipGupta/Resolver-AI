import mongoose from 'mongoose';

const ticketSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true, index: true },
  subject: { type: String, required: true, trim: true, maxlength: 160 },
  customerName: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  category: { type: String, enum: ['Delivery', 'Payment', 'Refund', 'Account', 'Technical Issue', 'Product', 'Other'], default: 'Other' },
  priority: { type: String, enum: ['Low', 'Medium', 'High', 'Critical'], default: 'Medium' },
  status: { type: String, enum: ['Open', 'In Progress', 'Waiting on Customer', 'Resolved'], default: 'Open', index: true },
  description: { type: String, required: true, maxlength: 5000 },
  classification: { category: { type: String, enum: ['Delivery', 'Payment', 'Refund', 'Account', 'Technical Issue', 'Product', 'Other'] }, priority: { type: String, enum: ['Low', 'Medium', 'High', 'Critical'] }, sentiment: String, department: String, summary: String, confidence: Number, source: String, status: String, startedAt: Date, completedAt: Date, providerError: String }
  , knowledge: mongoose.Schema.Types.Mixed
  , investigation: mongoose.Schema.Types.Mixed
  , resolution: mongoose.Schema.Types.Mixed
  , supervisor: mongoose.Schema.Types.Mixed
  , workflow: mongoose.Schema.Types.Mixed
}, { timestamps: true, versionKey: false });

export default mongoose.model('Ticket', ticketSchema);
