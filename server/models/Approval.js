import mongoose from 'mongoose';
const schema = new mongoose.Schema({ ticketId: { type: String, required: true, index: true }, status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' }, decision: String, recommendation: String, reviewer: String, comment: String }, { timestamps: true, versionKey: false });
export default mongoose.model('Approval', schema);
