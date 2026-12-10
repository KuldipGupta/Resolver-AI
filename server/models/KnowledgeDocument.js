import mongoose from 'mongoose';
const chunkSchema = new mongoose.Schema({ index: Number, content: String, terms: [String] }, { _id: false });
const schema = new mongoose.Schema({ name: { type: String, required: true }, mimeType: String, status: { type: String, enum: ['processed', 'failed'], default: 'processed' }, chunks: [chunkSchema] }, { timestamps: true, versionKey: false });
export default mongoose.model('KnowledgeDocument', schema);
