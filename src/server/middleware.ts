import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { ensureInitialized } from './bootstrap.ts';
import { isAtLeast13, isAtLeast18, verifySessionToken } from './crypto.ts';
import type { UserRow } from './serializers.ts';

export interface AuthRequest extends Request {
  currentUser?: UserRow;
  authMethod?: 'bearer' | 'cookie' | 'firebase';
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(prefix: string, maxRequests: number, windowMs: number) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const userPart = req.currentUser?.id ? `u:${req.currentUser.id}` : `ip:${ip}`;
    const key = `${prefix}:${userPart}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
    }
    bucket.count += 1;
    return next();
  };
}

export async function initDatabaseMiddleware(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    await ensureInitialized();
    next();
  } catch (error) {
    console.error('Initialization failed:', error);
    res.status(503).json({ error: 'Service initializing. Please try again in a moment.' });
  }
}

export async function optionalAuth(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      const session = verifySessionToken(token);
      if (session) {
        const [u] = await db.select().from(users).where(eq(users.id, session.userId));
        if (u && u.status === 'ACTIVE') {
          req.currentUser = u;
          req.authMethod = 'bearer';
        }
        return next();
      }

      // Fallback: check if Firebase ID Token
      if (req.headers['x-auth-provider'] === 'firebase') {
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          const [u] = await db.select().from(users).where(eq(users.uid, decoded.uid));
          if (u && u.status === 'ACTIVE') {
            req.currentUser = u;
            req.authMethod = 'firebase';
          }
        } catch {
          // Invalid token ignored in optionalAuth
        }
      }
      return next();
    }

    // Check HttpOnly Remember Me cookie if present
    const cookieToken = (req.cookies as Record<string, string> | undefined)?.coinpoll_session;
    if (cookieToken) {
      const session = verifySessionToken(cookieToken);
      if (session) {
        // CSRF protection for cookie-authenticated state-changing mutations
        const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
        if (isMutation) {
          const hasCustomHeader = req.headers['x-requested-with'] === 'CoinPoll';
          const origin = req.headers.origin;
          const host = req.headers['x-forwarded-host'] || req.headers.host;
          const originMatchesHost =
            typeof origin === 'string' && typeof host === 'string' && origin.includes(host);
          if (!hasCustomHeader && !originMatchesHost) {
            return res.status(403).json({ error: 'Forbidden: Invalid request origin.' });
          }
        }
        const [u] = await db.select().from(users).where(eq(users.id, session.userId));
        if (u && u.status === 'ACTIVE') {
          req.currentUser = u;
          req.authMethod = 'cookie';
        }
      }
    }
    return next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    return next();
  }
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  if (req.currentUser.status === 'BANNED') {
    return res.status(403).json({ error: 'Your account has been permanently banned.' });
  }
  if (req.currentUser.status === 'SUSPENDED') {
    return res.status(403).json({ error: 'Your account is currently suspended.' });
  }
  return next();
}

export function requireVerified(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  if (req.currentUser.status !== 'ACTIVE') {
    return res.status(403).json({ error: 'Your account is not active.' });
  }
  return next();
}

export function requireAdult18Plus(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  if (req.currentUser.status !== 'ACTIVE') {
    return res.status(403).json({ error: 'Your account is not active.' });
  }
  if (!isAtLeast13(req.currentUser.dateOfBirth).valid) {
    return res.status(403).json({
      error: 'Age Verification Required: Only users aged 13 or older can access this feature.',
      code: 'AGE_13_REQUIRED',
    });
  }
  return next();
}

export function requireOwner(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.currentUser.role !== 'OWNER') {
    return res.status(403).json({ error: 'Forbidden: Main Owner access required.' });
  }
  if (req.currentUser.mustChangePassword) {
    return res.status(403).json({
      error: 'You must change your initial Owner password before accessing administrative controls.',
      code: 'MUST_CHANGE_PASSWORD',
    });
  }
  return next();
}
