import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { AppError, UnauthorizedError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function signAccessToken(userId: string, roleCode: string): string {
  return jwt.sign({ sub: userId, role: roleCode, type: 'access' }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('hex');
}

export async function loginUser(params: {
  email: string;
  password: string;
  userAgent?: string;
  ipAddress?: string;
}) {
  const email = params.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      role: {
        include: {
          permissions: { include: { permission: true } },
        },
      },
    },
  });

  if (!user || !user.isActive) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const valid = await bcrypt.compare(params.password, user.passwordHash);
  if (!valid) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const accessToken = signAccessToken(user.id, user.role.code);
  const rawRefresh = generateRefreshToken();
  const refreshExpiresAt = new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(rawRefresh),
        userAgent: params.userAgent ?? null,
        ipAddress: params.ipAddress ?? null,
        expiresAt: refreshExpiresAt,
      },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    await recordAuditLog(
      {
        userId: user.id,
        action: 'AUTH_LOGIN',
        entityType: 'User',
        entityId: user.id,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      },
      tx,
    );
  });

  return {
    accessToken,
    refreshToken: rawRefresh,
    refreshExpiresAt,
    user: {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      mobile: user.mobile,
      roleCode: user.role.code,
      roleName: user.role.name,
      permissions: user.role.permissions.map((rp) => rp.permission.code),
    },
  };
}

export async function refreshAuthSession(params: {
  rawRefreshToken: string;
  userAgent?: string;
  ipAddress?: string;
}) {
  if (!params.rawRefreshToken) {
    throw new UnauthorizedError('Missing refresh token');
  }

  const tokenHash = hashToken(params.rawRefreshToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          role: {
            include: {
              permissions: { include: { permission: true } },
            },
          },
        },
      },
    },
  });

  if (!stored) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  // Reuse detection: if an already revoked refresh token is presented, revoke all active tokens for user
  if (stored.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { userId: stored.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw new UnauthorizedError('Refresh token reuse detected. Please log in again.');
  }

  if (stored.expiresAt < new Date() || !stored.user.isActive) {
    throw new UnauthorizedError('Refresh token expired or account inactive');
  }

  const newRawRefresh = generateRefreshToken();
  const newRefreshHash = hashToken(newRawRefresh);
  const newExpiresAt = new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000);
  const accessToken = signAccessToken(stored.user.id, stored.user.role.code);

  await prisma.$transaction(async (tx) => {
    await tx.refreshToken.update({
      where: { id: stored.id },
      data: {
        revokedAt: new Date(),
        replacedBy: newRefreshHash,
      },
    });
    await tx.refreshToken.create({
      data: {
        userId: stored.user.id,
        tokenHash: newRefreshHash,
        userAgent: params.userAgent ?? null,
        ipAddress: params.ipAddress ?? null,
        expiresAt: newExpiresAt,
      },
    });
  });

  return {
    accessToken,
    refreshToken: newRawRefresh,
    refreshExpiresAt: newExpiresAt,
    user: {
      id: stored.user.id,
      fullName: stored.user.fullName,
      email: stored.user.email,
      mobile: stored.user.mobile,
      roleCode: stored.user.role.code,
      roleName: stored.user.role.name,
      permissions: stored.user.role.permissions.map((rp) => rp.permission.code),
    },
  };
}

export async function logoutSession(rawRefreshToken?: string, userId?: string) {
  if (rawRefreshToken) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(rawRefreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  if (userId) {
    await recordAuditLog({
      userId,
      action: 'AUTH_LOGOUT',
      entityType: 'User',
      entityId: userId,
    });
  }
}

export async function changeUserPassword(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}) {
  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) {
    throw new UnauthorizedError('User not found');
  }
  const matches = await bcrypt.compare(params.currentPassword, user.passwordHash);
  if (!matches) {
    throw new AppError('Current password is incorrect', 400, 'INVALID_PASSWORD');
  }
  const newHash = await bcrypt.hash(params.newPassword, 12);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: newHash },
    });
    // Revoke existing refresh tokens after password change
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditLog(
      {
        userId: user.id,
        action: 'AUTH_PASSWORD_CHANGED',
        entityType: 'User',
        entityId: user.id,
      },
      tx,
    );
  });
}

export async function requestPasswordReset(email: string) {
  const normalized = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalized } });
  if (!user || !user.isActive) {
    // Return uniform response without leaking whether email exists
    return { requested: true };
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt,
    },
  });

  // In production, integrate an SMTP/transactional email provider here.
  if (env.NODE_ENV !== 'production') {
    logger.info(
      { resetUrl: `${env.APP_URL}/reset-password?token=${rawToken}`, userId: user.id },
      'Password reset token generated (development log)',
    );
  }

  return {
    requested: true,
    ...(env.NODE_ENV === 'development' || env.NODE_ENV === 'test' ? { devResetToken: rawToken } : {}),
  };
}

export async function resetPasswordWithToken(params: { token: string; newPassword: string }) {
  const tokenHash = hashToken(params.token);
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new AppError('Reset token is invalid or expired', 400, 'INVALID_RESET_TOKEN');
  }

  const newHash = await bcrypt.hash(params.newPassword, 12);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });
    await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash: newHash },
    });
    await tx.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditLog(
      {
        userId: record.userId,
        action: 'AUTH_PASSWORD_RESET',
        entityType: 'User',
        entityId: record.userId,
      },
      tx,
    );
  });
}

export async function listUserSessions(userId: string) {
  return prisma.refreshToken.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      userAgent: true,
      ipAddress: true,
      createdAt: true,
      expiresAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function revokeUserSession(userId: string, sessionId: string) {
  await prisma.refreshToken.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

