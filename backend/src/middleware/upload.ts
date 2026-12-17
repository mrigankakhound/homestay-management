import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { env } from '../config/env';
import { AppError } from '../utils/errors';

const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR);
const receiptsDir = path.join(uploadRoot, 'receipts');
const logosDir = path.join(uploadRoot, 'logos');

for (const dir of [uploadRoot, receiptsDir, logosDir]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function makeStorage(targetDir: string) {
  return multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, targetDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
      const randomName = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${ext}`;
      cb(null, randomName);
    },
  });
}

export const uploadReceipt = multer({
  storage: makeStorage(receiptsDir),
  limits: {
    fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      return cb(new AppError('Only JPEG, PNG, WebP, or PDF files are allowed', 400, 'INVALID_FILE_TYPE'));
    }
    return cb(null, true);
  },
});

export const uploadLogo = multer({
  storage: makeStorage(logosDir),
  limits: {
    fileSize: 2 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
      return cb(new AppError('Only JPEG, PNG, or WebP images are allowed for logos', 400, 'INVALID_FILE_TYPE'));
    }
    return cb(null, true);
  },
});

