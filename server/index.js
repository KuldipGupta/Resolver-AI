import 'dotenv/config';
import mongoose from 'mongoose';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { createApp } from './app.js';

const port = Number(process.env.PORT || 5000);
const useMemoryStore = process.env.USE_MEMORY_STORE !== 'false';

if (!useMemoryStore) {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required when USE_MEMORY_STORE=false');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB');
}

const app = createApp({ useMemoryStore });
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: process.env.CLIENT_ORIGIN || true }
});
app.set('io', io);

io.on('connection', (socket) =>
  socket.emit('agent:progress', { status: 'connected', at: new Date().toISOString() })
);

httpServer.listen(port, () =>
  console.log(`ResolveAI API listening on ${port} (${useMemoryStore ? 'memory demo store' : 'MongoDB'})`)
);
