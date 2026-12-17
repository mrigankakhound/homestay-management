import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';

export const WHATSAPP_TEMPLATE_KEYS = {
  BOOKING_CONFIRMATION: 'booking_confirmation',
  CHECKIN_CONFIRMATION: 'checkin_confirmation',
  PAYMENT_RECEIPT: 'payment_receipt',
  CHECKOUT_REMINDER: 'checkout_reminder',
  CHECKOUT_THANKYOU: 'checkout_thankyou',
} as const;

export type WhatsAppTemplateKey =
  (typeof WHATSAPP_TEMPLATE_KEYS)[keyof typeof WHATSAPP_TEMPLATE_KEYS];

export interface DefaultTemplateDefinition {
  templateKey: WhatsAppTemplateKey;
  metaTemplateName: string;
  languageCode: string;
  isEnabled: boolean;
  isApproved: boolean;
  hasHeader: boolean;
  headerParamCount: number;
  bodyParamCount: number;
  hasButton: boolean;
  buttonParamCount: number;
  paramMapping: {
    header: string[];
    body: string[];
    button: string[];
  };
  description: string;
}

export const DEFAULT_WHATSAPP_TEMPLATES: DefaultTemplateDefinition[] = [
  {
    templateKey: WHATSAPP_TEMPLATE_KEYS.BOOKING_CONFIRMATION,
    metaTemplateName: 'booking_confirmation',
    languageCode: 'en',
    isEnabled: true,
    isApproved: false,
    hasHeader: false,
    headerParamCount: 0,
    bodyParamCount: 7,
    hasButton: false,
    buttonParamCount: 0,
    paramMapping: {
      header: [],
      body: [
        'guestName',
        'bookingNumber',
        'roomNumber',
        'bookingType',
        'checkInAt',
        'expectedCheckOutAt',
        'propertyName',
      ],
      button: [],
    },
    description:
      'Sent after booking confirmation commits. Body params: {{1}} Guest Name, {{2}} Booking #, {{3}} Room #, {{4}} Booking Type, {{5}} Check-In, {{6}} Expected Check-Out, {{7}} Property Name.',
  },
  {
    templateKey: WHATSAPP_TEMPLATE_KEYS.CHECKIN_CONFIRMATION,
    metaTemplateName: 'checkin_confirmation',
    languageCode: 'en',
    isEnabled: true,
    isApproved: false,
    hasHeader: false,
    headerParamCount: 0,
    bodyParamCount: 5,
    hasButton: false,
    buttonParamCount: 0,
    paramMapping: {
      header: [],
      body: [
        'guestName',
        'bookingNumber',
        'roomNumber',
        'actualCheckInAt',
        'expectedCheckOutAt',
      ],
      button: [],
    },
    description:
      'Sent after guest check-in commits. Body params: {{1}} Guest Name, {{2}} Booking #, {{3}} Room #, {{4}} Actual Check-In, {{5}} Expected Check-Out.',
  },
  {
    templateKey: WHATSAPP_TEMPLATE_KEYS.PAYMENT_RECEIPT,
    metaTemplateName: 'payment_receipt',
    languageCode: 'en',
    isEnabled: true,
    isApproved: false,
    hasHeader: false,
    headerParamCount: 0,
    bodyParamCount: 7,
    hasButton: false,
    buttonParamCount: 0,
    paramMapping: {
      header: [],
      body: [
        'guestName',
        'bookingNumber',
        'paymentAmount',
        'paymentMethod',
        'paymentReference',
        'paymentDate',
        'remainingBalance',
      ],
      button: [],
    },
    description:
      'Sent once per successful payment. Body params: {{1}} Guest Name, {{2}} Booking #, {{3}} Amount, {{4}} Method, {{5}} Reference, {{6}} Date, {{7}} Remaining Balance.',
  },
  {
    templateKey: WHATSAPP_TEMPLATE_KEYS.CHECKOUT_REMINDER,
    metaTemplateName: 'checkout_reminder',
    languageCode: 'en',
    isEnabled: true,
    isApproved: false,
    hasHeader: false,
    headerParamCount: 0,
    bodyParamCount: 5,
    hasButton: false,
    buttonParamCount: 0,
    paramMapping: {
      header: [],
      body: [
        'guestName',
        'bookingNumber',
        'roomNumber',
        'expectedCheckOutAt',
        'propertyName',
      ],
      button: [],
    },
    description:
      'Scheduled 1 hour before expected checkout. Body params: {{1}} Guest Name, {{2}} Booking #, {{3}} Room #, {{4}} Expected Check-Out, {{5}} Property Name.',
  },
  {
    templateKey: WHATSAPP_TEMPLATE_KEYS.CHECKOUT_THANKYOU,
    metaTemplateName: 'checkout_thankyou',
    languageCode: 'en',
    isEnabled: true,
    isApproved: false,
    hasHeader: false,
    headerParamCount: 0,
    bodyParamCount: 5,
    hasButton: false,
    buttonParamCount: 0,
    paramMapping: {
      header: [],
      body: [
        'guestName',
        'roomNumber',
        'bookingNumber',
        'actualCheckOutAt',
        'propertyName',
      ],
      button: [],
    },
    description:
      'Sent after checkout transaction commits. Body params: {{1}} Guest Name, {{2}} Room #, {{3}} Booking #, {{4}} Actual Check-Out, {{5}} Property Name.',
  },
];

export async function ensureDefaultWhatsAppTemplates(): Promise<void> {
  for (const tpl of DEFAULT_WHATSAPP_TEMPLATES) {
    await prisma.notificationTemplateConfig.upsert({
      where: { templateKey: tpl.templateKey },
      update: {},
      create: {
        templateKey: tpl.templateKey,
        metaTemplateName: tpl.metaTemplateName,
        languageCode: tpl.languageCode,
        isEnabled: tpl.isEnabled,
        isApproved: tpl.isApproved,
        hasHeader: tpl.hasHeader,
        headerParamCount: tpl.headerParamCount,
        bodyParamCount: tpl.bodyParamCount,
        hasButton: tpl.hasButton,
        buttonParamCount: tpl.buttonParamCount,
        paramMapping: tpl.paramMapping as Prisma.InputJsonValue,
        description: tpl.description,
      },
    });
  }
}

export interface BuiltTemplateComponent {
  type: 'header' | 'body' | 'button';
  sub_type?: 'url';
  index?: string;
  parameters: Array<{ type: 'text'; text: string }>;
}

export async function validateAndBuildTemplatePayload(
  templateKey: string,
  contextValues: Record<string, string>,
): Promise<{
  valid: boolean;
  reason?: string;
  metaTemplateName?: string;
  languageCode?: string;
  components?: BuiltTemplateComponent[];
  resolvedParams?: Record<string, string>;
}> {
  await ensureDefaultWhatsAppTemplates();

  const config = await prisma.notificationTemplateConfig.findUnique({
    where: { templateKey },
  });

  if (!config) {
    return {
      valid: false,
      reason: `WhatsApp template '${templateKey}' is not configured in notification settings.`,
    };
  }

  if (!config.isEnabled) {
    return {
      valid: false,
      reason: `WhatsApp template '${config.metaTemplateName}' is disabled by administrator.`,
    };
  }

  if (!config.isApproved) {
    return {
      valid: false,
      reason: `WhatsApp template '${config.metaTemplateName}' is not marked as approved in Meta WhatsApp Manager. Approve the template in Meta Business Suite and mark it approved in Settings.`,
    };
  }

  const mapping = config.paramMapping as {
    header?: string[];
    body?: string[];
    button?: string[];
  };

  const bodyKeys = mapping.body ?? [];
  const headerKeys = mapping.header ?? [];
  const buttonKeys = mapping.button ?? [];

  if (bodyKeys.length !== config.bodyParamCount) {
    return {
      valid: false,
      reason: `Template '${config.metaTemplateName}' parameter mapping count (${bodyKeys.length}) does not match bodyParamCount (${config.bodyParamCount}).`,
    };
  }

  const components: BuiltTemplateComponent[] = [];
  const resolvedParams: Record<string, string> = {};

  const resolveKey = (k: string): string => {
    const val = contextValues[k];
    const sanitized = val !== undefined && val !== null && String(val).trim() !== '' ? String(val).trim() : '-';
    resolvedParams[k] = sanitized;
    return sanitized;
  };

  if (config.hasHeader && config.headerParamCount > 0) {
    if (headerKeys.length !== config.headerParamCount) {
      return {
        valid: false,
        reason: `Template '${config.metaTemplateName}' header mapping count mismatch.`,
      };
    }
    components.push({
      type: 'header',
      parameters: headerKeys.map((k) => ({ type: 'text', text: resolveKey(k) })),
    });
  }

  if (config.bodyParamCount > 0) {
    components.push({
      type: 'body',
      parameters: bodyKeys.map((k) => ({ type: 'text', text: resolveKey(k) })),
    });
  }

  if (config.hasButton && config.buttonParamCount > 0) {
    if (buttonKeys.length !== config.buttonParamCount) {
      return {
        valid: false,
        reason: `Template '${config.metaTemplateName}' button mapping count mismatch.`,
      };
    }
    components.push({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: buttonKeys.map((k) => ({ type: 'text', text: resolveKey(k) })),
    });
  }

  return {
    valid: true,
    metaTemplateName: config.metaTemplateName,
    languageCode: config.languageCode,
    components,
    resolvedParams,
  };
}
