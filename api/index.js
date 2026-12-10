import mongoose from 'mongoose';
import { createApp } from '../server/app.js';

const useMemoryStore = process.env.USE_MEMORY_STORE !== 'false';
let appPromise;

async function getApp() {
  if (!useMemoryStore && mongoose.connection.readyState === 0) {
    if (!process.env.MONGODB_URI) {
      throw new Error('MONGODB_URI is required when USE_MEMORY_STORE=false');
    }
    await mongoose.connect(process.env.MONGODB_URI);
  }
  return createApp({ useMemoryStore });
}

export default async function handler(req, res) {
  if (!appPromise) {
    appPromise = getApp().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  const app = await appPromise;
  return app(req, res);
}
