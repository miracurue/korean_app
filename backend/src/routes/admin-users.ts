import { Router, Request, Response } from 'express';
import { query } from '../db/connection.js';

const router = Router();

// ============================================================
// Types
// ============================================================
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
  isBanned: boolean;
  createdAt: string;
}

interface UserWithVocab extends PublicUser {
  vocabularyCount: number;
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    role: row.is_admin ? 'admin' : 'user',
    isBanned: row.is_banned,
    createdAt: row.created_at,
  };
}

// ============================================================
// GET /api/admin/users — List all users with vocabulary count
// ============================================================
router.get('/', async (_req: Request, res: Response) => {
  try {
    const result = await query(
      `SELECT
        u.id, u.email, u.is_admin, u.is_banned, u.created_at,
        COUNT(uv.id)::int AS vocabulary_count
       FROM users u
       LEFT JOIN user_vocabulary uv ON uv.user_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at DESC`,
    );

    const items: UserWithVocab[] = result.rows.map((row) => {
      const userRow = row as unknown as UserRow & { vocabulary_count: number };
      return {
        ...toPublicUser(userRow),
        vocabularyCount: userRow.vocabulary_count ?? 0,
      };
    });

    res.json({ items });
  } catch (err) {
    console.error('GET /api/admin/users error:', err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// ============================================================
// PATCH /api/admin/users/:id/role — Promote/demote admin role
// Body: { role: 'admin' | 'user' }
// ============================================================
router.patch('/:id/role', async (req: Request, res: Response) => {
  const { id } = req.params;
  const { role } = req.body as { role?: unknown };

  if (role !== 'admin' && role !== 'user') {
    res.status(400).json({ error: "role must be 'admin' or 'user'" });
    return;
  }

  try {
    const result = await query(
      'UPDATE users SET is_admin = $1 WHERE id = $2 RETURNING id, email, is_admin, is_banned, created_at',
      [role === 'admin', id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const user = result.rows[0] as unknown as UserRow;
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    console.error('PATCH /api/admin/users/:id/role error:', err);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

// ============================================================
// PATCH /api/admin/users/:id/ban — Ban/unban user
// Body: { isBanned: boolean }
// ============================================================
router.patch('/:id/ban', async (req: Request, res: Response) => {
  const { id } = req.params;
  const { isBanned } = req.body as { isBanned?: unknown };

  if (typeof isBanned !== 'boolean') {
    res.status(400).json({ error: 'isBanned must be a boolean' });
    return;
  }

  try {
    const result = await query(
      'UPDATE users SET is_banned = $1 WHERE id = $2 RETURNING id, email, is_admin, is_banned, created_at',
      [isBanned, id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const user = result.rows[0] as unknown as UserRow;
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    console.error('PATCH /api/admin/users/:id/ban error:', err);
    res.status(500).json({ error: 'Failed to update ban status' });
  }
});

// ============================================================
// DELETE /api/admin/users/:id — Delete user
// Prevents self-deletion of the admin making the request
// ============================================================
router.delete('/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  const adminId = req.userId; // Set by authMiddleware

  if (id === adminId) {
    res.status(400).json({ error: 'Нельзя удалить собственный аккаунт' });
    return;
  }

  try {
    const result = await query('DELETE FROM users WHERE id = $1 RETURNING id, email', [id]);

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ success: true, deleted: result.rows[0] });
  } catch (err) {
    console.error('DELETE /api/admin/users/:id error:', err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

export default router;
