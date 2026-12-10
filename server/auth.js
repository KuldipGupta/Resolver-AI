import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from './models/User.js';
const demoUsers = [{ name: 'Support Agent', email: 'agent@resolveai.demo', password: 'demo-agent', role: 'agent' }, { name: 'Support Manager', email: 'manager@resolveai.demo', password: 'demo-manager', role: 'manager' }];
let memoryUsers = [];
const secret = () => process.env.JWT_SECRET || 'development-only-change-me';
export async function ensureDemoUsers(memory) { if (!memory) return; if (!memoryUsers.length) memoryUsers = await Promise.all(demoUsers.map(async (user) => ({ ...user, passwordHash: await bcrypt.hash(user.password, 10) }))); }
export async function login(email, password, memory) { await ensureDemoUsers(memory); const user = memory ? memoryUsers.find((item) => item.email === email.toLowerCase()) : await User.findOne({ email: email.toLowerCase() }).lean(); if (!user || !await bcrypt.compare(password, user.passwordHash)) return null; const safeUser = { id: String(user._id || user.email), name: user.name, email: user.email, role: user.role }; return { user: safeUser, token: jwt.sign(safeUser, secret(), { expiresIn: '8h' }) }; }
export function authenticate(required = false) { return (req, res, next) => { const token = req.headers.authorization?.replace(/^Bearer\s+/i, ''); if (!token) { if (required) return res.status(401).json({ error: 'Authentication required' }); req.user = { id: 'anonymous', role: 'agent', name: 'Demo user' }; return next(); } try { req.user = jwt.verify(token, secret()); return next(); } catch { return res.status(401).json({ error: 'Invalid or expired token' }); } }; }
export const authorize = (...roles) => (req, res, next) => roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'Insufficient role' });
