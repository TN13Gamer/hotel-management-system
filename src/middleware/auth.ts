import crypto from 'node:crypto';
import { Context, Next } from 'hono';
import { env } from '../config/env.js';
import { AuthUser, UserRole } from '../domain/types.js';
import { DomainError } from '../domain/booking.state-machine.js';

export type AppEnv = {
  Variables: {
    user?: AuthUser;
    requestId: string;
  };
};

interface JwtPayload extends AuthUser {
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

export function signToken(user: AuthUser, ttlSeconds = 60 * 60 * 12): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload: JwtPayload = { ...user, iat: now, exp: now + ttlSeconds };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): AuthUser {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new DomainError(401, 'INVALID_TOKEN', 'Malformed authentication token');
  }
  const [header, body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new DomainError(401, 'INVALID_TOKEN', 'Invalid token signature');
  }

  const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as JwtPayload;
  if (decoded.exp < Math.floor(Date.now() / 1000)) {
    throw new DomainError(401, 'TOKEN_EXPIRED', 'Session token has expired');
  }

  return {
    id: decoded.id,
    username: decoded.username,
    fullName: decoded.fullName,
    role: decoded.role,
    email: decoded.email,
  };
}

export function requireAuth() {
  return async (c: Context<AppEnv>, next: Next) => {
    const authHeader = c.req.header('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      throw new DomainError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization header');
    }
    const token = authHeader.slice(7).trim();
    const user = verifyToken(token);
    c.set('user', user);
    await next();
  };
}

export function requireRoles(roles: UserRole[]) {
  return async (c: Context<AppEnv>, next: Next) => {
    const user = c.get('user');
    if (!user) {
      throw new DomainError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (!roles.includes(user.role)) {
      throw new DomainError(403, 'FORBIDDEN', `Role '${user.role}' is not permitted to perform this action`);
    }
    await next();
  };
}
