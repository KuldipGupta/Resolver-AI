import mongoose from 'mongoose';
const schema = new mongoose.Schema({ name: { type: String, required: true }, email: { type: String, required: true, unique: true, lowercase: true }, passwordHash: { type: String, required: true }, role: { type: String, enum: ['agent', 'manager', 'admin'], default: 'agent' } }, { timestamps: true, versionKey: false });
export default mongoose.model('User', schema);
