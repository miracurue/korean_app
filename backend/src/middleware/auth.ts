import { Request, Response, NextFunction } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';

// ============================================================
// Расширение Express Request полями аутентификации
// ============================================================
declare module 'express-serve-static-core' {
  interface Request {
    /** UUID пользователя из JWT (sub) */
    userId?: string;
    /** Email пользователя из JWT */
    userEmail?: string;
    /** true если роль в токене — admin */
    userIsAdmin?: boolean;
  }
}

// ============================================================
// JWT payload contract
// ============================================================
export interface AuthJwtPayload extends JwtPayload {
  /** UUID пользователя (он же users.id) */
  sub: string;
  email: string;
  role: 'admin' | 'user';
}

// ============================================================
// JWT secret resolution: env var with dev fallback + warning
// ============================================================
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === 'production') {
    console.error('FATAL: JWT_SECRET is not set in production environment!');
  }
  console.warn(
    'WARNING: JWT_SECRET is not set — using insecure dev fallback. Set JWT_SECRET in .env for production.',
  );
  return 'dev-insecure-secret-change-me';
}

// ============================================================
// Sign a new JWT for a user
// ============================================================
export function signToken(payload: { sub: string; email: string; role: 'admin' | 'user' }): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '7d' });
}

// ============================================================
// authMiddleware — strict: requires valid Bearer JWT
// On failure → 401 JSON. On success → populates req.userId/userEmail/userIsAdmin
// ============================================================
export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res
      .status(401)
      .json({ error: 'Authorization header missing or malformed (expected: Bearer <token>)' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = jwt.verify(token, getJwtSecret()) as AuthJwtPayload;
    if (!payload.sub) {
      res.status(401).json({ error: 'Invalid token payload: missing sub' });
      return;
    }
    req.userId = payload.sub;
    req.userEmail = payload.email;
    req.userIsAdmin = payload.role === 'admin';
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// ============================================================
// optionalAuth — soft: populates req.user* if a valid token is present,
// but never fails the request when token is absent or invalid.
// Use for routes that work for anonymous users but can personalize for authed ones.
// ============================================================
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next();
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = jwt.verify(token, getJwtSecret()) as AuthJwtPayload;
    if (payload.sub) {
      req.userId = payload.sub;
      req.userEmail = payload.email;
      req.userIsAdmin = payload.role === 'admin';
    }
  } catch {
    // Ignore invalid token for optional auth — proceed anonymously
  }
  next();
}

// ============================================================
// adminOnly — guard requiring authed admin. MUST run after authMiddleware.
// 401 if not authenticated, 403 if authenticated but not admin.
// ============================================================
export function adminOnly(req: Request, res: Response, next: NextFunction): void {
  if (!req.userId) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (!req.userIsAdmin) {
    res.status(403).json({ error: 'Administrator access required' });
    return;
  }
  next();
}
