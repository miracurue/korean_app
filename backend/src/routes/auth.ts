import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db/connection.js';
import { authMiddleware, signToken } from '../middleware/auth.js';

const router = Router();

const BCRYPT_ROUNDS = 10;

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  is_admin: boolean;
  is_banned: boolean;
  created_at: string;
}

interface PublicUser {
  id: string;
  email: string;
  role: 'admin' | 'user';
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    role: row.is_admin ? 'admin' : 'user',
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ============================================================
// POST /api/auth/register — create account, return JWT + user
// Body: { email: string, password: string }
// ============================================================
router.post('/register', async (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: unknown; password?: unknown };

  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'email and password are required strings' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    res.status(400).json({ error: 'Invalid email format' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters long' });
    return;
  }

  try {
    const existing = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    // Bootstrap admin: if email matches ADMIN_EMAIL env var, grant admin role
    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const isAdminByEmail = adminEmail !== undefined && normalizedEmail === adminEmail;

    const result = await query(
      `INSERT INTO users (email, password_hash, is_admin)
       VALUES ($1, $2, $3)
       RETURNING id, email, password_hash, is_admin, is_banned, created_at`,
      [normalizedEmail, passwordHash, isAdminByEmail],
    );
    const user = result.rows[0] as unknown as UserRow;

    const token = signToken({
      sub: user.id,
      email: user.email,
      role: user.is_admin ? 'admin' : 'user',
    });

    res.status(201).json({ token, user: toPublicUser(user) });
  } catch (err) {
    console.error('POST /api/auth/register error:', err);
    res.status(500).json({ error: 'Failed to register user' });
  }
});

// ============================================================
// POST /api/auth/login — authenticate, return JWT + user
// Body: { email: string, password: string }
// ============================================================
router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: unknown; password?: unknown };

  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'email and password are required' });
    return;
  }

  try {
    const normalizedEmail = email.trim().toLowerCase();
    const result = await query(
      'SELECT id, email, password_hash, is_admin, is_banned, created_at FROM users WHERE email = $1',
      [normalizedEmail],
    );

    if (result.rows.length === 0) {
      // Same message for invalid email / wrong password to prevent user enumeration
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const user = result.rows[0] as unknown as UserRow;

    // Check if user is banned
    if (user.is_banned) {
      res.status(403).json({ error: 'Аккаунт заблокирован администратором' });
      return;
    }

    const passwordMatches = await bcrypt.compare(password, user.password_hash);
    if (!passwordMatches) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const token = signToken({
      sub: user.id,
      email: user.email,
      role: user.is_admin ? 'admin' : 'user',
    });

    res.json({ token, user: toPublicUser(user) });
  } catch (err) {
    console.error('POST /api/auth/login error:', err);
    res.status(500).json({ error: 'Failed to login' });
  }
});

// ============================================================
// GET /api/auth/me — current user profile + vocabulary count
// Requires: Authorization: Bearer <token>
// ============================================================
router.get('/me', authMiddleware, async (req: Request, res: Response) => {
  try {
    const userId = req.userId as string;

    const userResult = await query(
      'SELECT id, email, is_admin, is_banned, created_at FROM users WHERE id = $1',
      [userId],
    );
    if (userResult.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const user = userResult.rows[0] as unknown as UserRow;

    const vocabResult = await query(
      'SELECT COUNT(*)::int AS count FROM user_vocabulary WHERE user_id = $1',
      [userId],
    );
    const vocabularyCount = vocabResult.rows[0]?.count ?? 0;

    res.json({
      user: toPublicUser(user),
      vocabularyCount,
    });
  } catch (err) {
    console.error('GET /api/auth/me error:', err);
    res.status(500).json({ error: 'Failed to fetch current user' });
  }
});

export default router;
