import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {Membership, Role} from '../app/core/domain/models';
import {Permission, hasPermission} from '../app/core/domain/permissions';
import {getDb, saveDb} from './db';

const EPHEMERAL_SECRET = randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env['SESSION_SECRET'] || EPHEMERAL_SECRET;
}

export class ApiHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface SessionPayload {
  email: string;
  depot_id: string;
  role: Role;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  auth?: SessionPayload;
  membership?: Membership;
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>): {
  token: string;
  expiresAt: string;
} {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const full: SessionPayload = {...payload, exp};
  const encoded = Buffer.from(JSON.stringify(full), 'utf-8').toString('base64url');
  const sig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    if (!payload.email || !payload.depot_id || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new ApiHttpError(401, 'UNAUTHORIZED', 'Session expirée ou manquante. Veuillez vous reconnecter.'));
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    next(new ApiHttpError(401, 'SESSION_INVALID', 'Votre session a expiré. Veuillez vous reconnecter.'));
    return;
  }
  const db = getDb();
  const membership = db.memberships.find(
    (m) =>
      !m.is_deleted &&
      m.is_active &&
      m.depot_id === payload.depot_id &&
      m.user_email.toLowerCase() === payload.email.toLowerCase(),
  );
  if (!membership) {
    next(new ApiHttpError(403, 'MEMBERSHIP_INACTIVE', 'Accès à ce dépôt révoqué ou inactif.'));
    return;
  }
  req.auth = {...payload, role: membership.role};
  req.membership = membership;
  next();
}

export function requirePermission(permission: Permission) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new ApiHttpError(401, 'UNAUTHORIZED', 'Authentification requise.'));
      return;
    }
    if (!hasPermission(req.auth.role, permission)) {
      next(
        new ApiHttpError(
          403,
          'FORBIDDEN',
          'Votre rôle ne vous autorise pas à effectuer cette action.',
        ),
      );
      return;
    }
    next();
  };
}

// Simple sliding window rate limiter per IP + route bucket
const rateBuckets = new Map<string, number[]>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.ip || 'local'}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    if (rateBuckets.size > 5000) {
      for (const [k, stamps] of rateBuckets.entries()) {
        if (stamps.every((t) => now - t >= windowMs)) {
          rateBuckets.delete(k);
        }
      }
    }
    const list = (rateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
    const remaining = Math.max(0, maxRequests - list.length - 1);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    if (list.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      next(
        new ApiHttpError(
          429,
          'RATE_LIMITED',
          'Trop de requêtes effectuées rapidement. Patientez quelques secondes.',
        ),
      );
      return;
    }
    list.push(now);
    rateBuckets.set(key, list);
    next();
  };
}

// Daily AI quota per user (20 requests/day)
const aiDailyUsage = new Map<string, {day: string; count: number}>();

export function checkAiQuota(email: string, maxPerDay = 20): void {
  const day = new Date().toISOString().slice(0, 10);
  const key = email.toLowerCase();
  const current = aiDailyUsage.get(key);
  if (current && current.day === day && current.count >= maxPerDay) {
    throw new ApiHttpError(
      429,
      'AI_QUOTA_EXCEEDED',
      `Limite quotidienne atteinte (${maxPerDay} requêtes IA par jour). Réessayez demain.`,
    );
  }
}

export function incrementAiQuota(email: string, maxPerDay = 20): void {
  const day = new Date().toISOString().slice(0, 10);
  const key = email.toLowerCase();
  const current = aiDailyUsage.get(key);
  if (!current || current.day !== day) {
    aiDailyUsage.set(key, {day, count: 1});
    return;
  }
  if (current.count >= maxPerDay) {
    throw new ApiHttpError(
      429,
      'AI_QUOTA_EXCEEDED',
      `Limite quotidienne atteinte (${maxPerDay} requêtes IA par jour). Réessayez demain.`,
    );
  }
  current.count += 1;
  aiDailyUsage.set(key, current);
}

export function checkAndIncrementAiQuota(email: string, maxPerDay = 20): void {
  checkAiQuota(email, maxPerDay);
  incrementAiQuota(email, maxPerDay);
}

export function writeAuditLog(params: {
  depot_id: string;
  user_email: string;
  action: string;
  entity: string;
  entity_id: string;
  before: unknown;
  after: unknown;
  device?: string;
}): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.auditLogs.unshift({
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    depot_id: params.depot_id,
    user_email: params.user_email,
    action: params.action,
    entity: params.entity,
    entity_id: params.entity_id,
    before: params.before,
    after: params.after,
    device: params.device || 'Navigateur Web',
    date: now,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  });
  if (db.auditLogs.length > 500) {
    db.auditLogs.length = 500;
  }
  saveDb();
}
