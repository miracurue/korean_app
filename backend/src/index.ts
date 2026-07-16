import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import adminRoutes from './routes/admin.js';
import adminMediaRoutes from './routes/admin-media.js';
import adminUserRoutes from './routes/admin-users.js';
import dramaRoutes from './routes/dramas.js';
import musicRoutes from './routes/music.js';
import poemRoutes from './routes/poems.js';
import quoteRoutes from './routes/quotes.js';
import { pool } from './db/connection.js';
import cors from 'cors';
import authRoutes from './routes/auth.js';
import dictionaryRoutes from './routes/dictionary.js';
import vocabularyRoutes from './routes/vocabulary.js';
import { authMiddleware, adminOnly } from './middleware/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const app = express();
const PORT = process.env.PORT || 3001;

// Parse JSON bodies (10MB limit for large translations)
app.use(express.json({ limit: '10mb' }));

// CORS — allow the frontend (Vite dev :3000 / nginx prod) to call the backend (:3001)
app.use(cors({ origin: process.env.CORS_ORIGIN || '*', credentials: true }));

// Serve static media files from the public directory
app.use('/media', express.static(path.join(__dirname, '../public/media')));

// Admin API routes — all require authenticated admin
app.use('/api/admin', authMiddleware, adminOnly, adminRoutes);
app.use('/api/admin', authMiddleware, adminOnly, adminMediaRoutes);
app.use('/api/admin/users', authMiddleware, adminOnly, adminUserRoutes);

// Public drama API routes
app.use('/api/dramas', dramaRoutes);

// Auth API: register / login / me
app.use('/api/auth', authRoutes);

// Public dictionary search (no auth required)
app.use('/api/dictionary', dictionaryRoutes);

// Per-user vocabulary (SRS list) — all routes require auth
app.use('/api/vocabulary', vocabularyRoutes);

// Public content API routes (music, poems, quotes)
app.use('/api/music', musicRoutes);
app.use('/api/poems', poemRoutes);
app.use('/api/quotes', quoteRoutes);

// Health check endpoint (includes DB connectivity)
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'connected', timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({
      status: 'degraded',
      db: 'disconnected',
      error: String(err),
      timestamp: new Date().toISOString(),
    });
  }
});

// Global error handler — ensures all errors return JSON, not HTML
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled error:', err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Internal server error', details: err.message });
});

app.listen(PORT, async () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
  console.log(`Media files served from: /media`);
  console.log(`Admin API: /api/admin`);

  // Verify DB connection on startup
  try {
    await pool.query('SELECT 1');
    console.log(
      `Database: connected (${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || 'korean_app'})`,
    );
  } catch (err) {
    console.error(`Database: CONNECTION FAILED — ${err}`);
    console.error('Check that PostgreSQL is running and .env is configured correctly.');
  }
});
