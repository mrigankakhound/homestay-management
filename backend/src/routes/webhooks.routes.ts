import { Router, Request, Response } from 'express';
import { logger } from '../config/logger';
import {
  processMetaWebhookPayload,
  verifyMetaWebhookSignature,
  verifyMetaWebhookSubscription,
} from '../services/notifications/whatsappWebhook.service';

const router = Router();

// Meta Webhook Subscription Verification (GET)
router.get('/whatsapp', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'] ? String(req.query['hub.mode']) : undefined;
  const token = req.query['hub.verify_token'] ? String(req.query['hub.verify_token']) : undefined;
  const challenge = req.query['hub.challenge'] ? String(req.query['hub.challenge']) : undefined;

  const result = verifyMetaWebhookSubscription({ mode, token, challenge });
  if (!result.verified) {
    logger.warn({ mode }, 'Rejected Meta WhatsApp webhook verification request');
    return res.status(403).send('Forbidden');
  }

  return res.status(200).send(result.challenge);
});

// Meta Webhook Status & Event Receiver (POST)
router.post('/whatsapp', async (req: Request, res: Response) => {
  const signature = req.header('X-Hub-Signature-256') || req.header('x-hub-signature-256');
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    logger.warn('Rejected Meta WhatsApp webhook due to invalid X-Hub-Signature-256');
    return res.status(401).json({
      success: false,
      error: { code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid webhook signature' },
    });
  }

  try {
    const summary = await processMetaWebhookPayload(req.body);
    return res.status(200).json({ success: true, data: summary });
  } catch (err) {
    logger.error({ err }, 'Error processing Meta WhatsApp webhook payload');
    return res.status(500).json({
      success: false,
      error: { code: 'WEBHOOK_PROCESSING_ERROR', message: 'Failed to process webhook payload' },
    });
  }
});

export default router;
