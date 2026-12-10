import 'dotenv/config';
import mongoose from 'mongoose';
import Ticket from './models/Ticket.js';
import { seedTickets } from './data.js';
import { makeKnowledgeStore } from './knowledge.js';

if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required to seed MongoDB');

await mongoose.connect(process.env.MONGODB_URI);
await Ticket.deleteMany({});
await Ticket.insertMany(seedTickets);
await makeKnowledgeStore(false).ensureDefaults();
console.log(`Seeded ${seedTickets.length} tickets and default policy documents`);
await mongoose.disconnect();
