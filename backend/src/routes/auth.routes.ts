import { Router, Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
} from '../validators/schemas';
import {
  changeUserPassword,
  listUserSessions,
  loginUser,
  logoutSession,
  refreshAuthSession,
  requestPasswordReset,
  resetPasswordWithToken,
  revokeUserSession,
} from '../services/auth.service';
import { sendSuccess } from '../utils/response';
import { ForbiddenError } from '../utils/errors';

const router = Router();

const REFRESH_COOKIE_NAME = 'hm_refresh_token';

const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please try again later.' },
  },
});

function setRefreshCookie(res: Response, token: string, expiresAt: Date) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    expires: expiresAt,
    path: '/api/v1/auth',
  });
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
  });
}

function verifySameOrigin(req: Request, _res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && env.corsOriginList.length > 0 && !env.corsOriginList.includes(origin)) {
    return next(new ForbiddenError('Cross-origin refresh blocked'));
  }
  return next();
}

router.post('/login', authLimiter, validateRequest({ body: loginSchema }), async (req, res, next) => {
  try {
    const result = await loginUser({
      email: req.body.email,
      password: req.body.password,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
    return sendSuccess(
      res,
      {
        accessToken: result.accessToken,
        user: result.user,
      },
      'Logged in successfully',
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/refresh', verifySameOrigin, async (req, res, next) => {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken || '';
    const result = await refreshAuthSession({
      rawRefreshToken,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
    return sendSuccess(
      res,
      {
        accessToken: result.accessToken,
        user: result.user,
      },
      'Session refreshed',
    );
  } catch (err) {
    clearRefreshCookie(res);
    return next(err);
  }
});

router.post('/logout', verifySameOrigin, async (req, res, next) => {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    await logoutSession(rawRefreshToken, req.user?.id);
    clearRefreshCookie(res);
    return sendSuccess(res, { loggedOut: true }, 'Logged out successfully');
  } catch (err) {
    return next(err);
  }
});

router.get('/me', authenticate, async (req, res) => {
  return sendSuccess(res, { user: req.user });
});

router.post(
  '/change-password',
  authenticate,
  validateRequest({ body: changePasswordSchema }),
  async (req, res, next) => {
    try {
      await changeUserPassword({
        userId: req.user!.id,
        currentPassword: req.body.currentPassword,
        newPassword: req.body.newPassword,
      });
      clearRefreshCookie(res);
      return sendSuccess(res, { changed: true }, 'Password changed successfully. Please log in again.');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/forgot-password',
  authLimiter,
  validateRequest({ body: forgotPasswordSchema }),
  async (req, res, next) => {
    try {
      const result = await requestPasswordReset(req.body.email);
      return sendSuccess(res, result, 'If that email exists, password reset instructions have been issued.');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/reset-password',
  authLimiter,
  validateRequest({ body: resetPasswordSchema }),
  async (req, res, next) => {
    try {
      await resetPasswordWithToken({
        token: req.body.token,
        newPassword: req.body.newPassword,
      });
      return sendSuccess(res, { reset: true }, 'Password has been reset successfully');
    } catch (err) {
      return next(err);
    }
  },
);

router.get('/sessions', authenticate, async (req, res, next) => {
  try {
    const sessions = await listUserSessions(req.user!.id);
    return sendSuccess(res, sessions);
  } catch (err) {
    return next(err);
  }
});

router.delete('/sessions/:id', authenticate, async (req, res, next) => {
  try {
    await revokeUserSession(req.user!.id, req.params.id);
    return sendSuccess(res, { revoked: true }, 'Session revoked');
  } catch (err) {
    return next(err);
  }
});

export default router;

