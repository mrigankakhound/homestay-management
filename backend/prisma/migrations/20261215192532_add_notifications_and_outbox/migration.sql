-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('PENDING', 'SCHEDULED', 'PROCESSING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NotificationEventType" AS ENUM ('BOOKING_CONFIRMED', 'CHECKED_IN', 'PAYMENT_SUCCESS', 'CHECKOUT_REMINDER', 'UPCOMING_CHECKOUT_ALERT', 'OVERDUE_CHECKOUT_ALERT', 'CHECKED_OUT', 'SYSTEM_FAILURE');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'SCHEDULED', 'PROCESSED', 'FAILED', 'CANCELLED');

-- AlterTable
ALTER TABLE "guests" ADD COLUMN     "consent_recorded_at" TIMESTAMPTZ(3),
ADD COLUMN     "consent_source" TEXT,
ADD COLUMN     "default_country_code" TEXT NOT NULL DEFAULT 'IN',
ADD COLUMN     "promotional_opt_in" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "whatsapp_opt_out" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "property_settings" ADD COLUMN     "telegram_notifications_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "whatsapp_notifications_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "notification_template_configs" (
    "id" UUID NOT NULL,
    "template_key" TEXT NOT NULL,
    "meta_template_name" TEXT NOT NULL,
    "language_code" TEXT NOT NULL DEFAULT 'en',
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_approved" BOOLEAN NOT NULL DEFAULT false,
    "has_header" BOOLEAN NOT NULL DEFAULT false,
    "header_param_count" INTEGER NOT NULL DEFAULT 0,
    "body_param_count" INTEGER NOT NULL,
    "has_button" BOOLEAN NOT NULL DEFAULT false,
    "button_param_count" INTEGER NOT NULL DEFAULT 0,
    "param_mapping" JSONB NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_template_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_events" (
    "id" UUID NOT NULL,
    "event_type" "NotificationEventType" NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "scheduled_for" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "bull_job_id" TEXT,
    "processed_at" TIMESTAMPTZ(3),
    "last_attempt_at" TIMESTAMPTZ(3),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_notifications" (
    "id" UUID NOT NULL,
    "guest_id" UUID,
    "booking_id" UUID,
    "stay_id" UUID,
    "payment_id" UUID,
    "template_name" TEXT NOT NULL,
    "language_code" TEXT NOT NULL DEFAULT 'en',
    "recipient_phone" TEXT NOT NULL,
    "template_params" JSONB,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "meta_message_id" TEXT,
    "scheduled_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "error_code" TEXT,
    "error_message" TEXT,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 3,
    "idempotency_key" TEXT NOT NULL,
    "provider_response" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "whatsapp_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telegram_notifications" (
    "id" UUID NOT NULL,
    "event_type" "NotificationEventType" NOT NULL,
    "booking_id" UUID,
    "stay_id" UUID,
    "payment_id" UUID,
    "chat_id" TEXT NOT NULL,
    "message_text" TEXT NOT NULL,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "telegram_message_id" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),
    "error_code" TEXT,
    "error_message" TEXT,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "telegram_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'META_WHATSAPP',
    "meta_message_id" TEXT,
    "event_status" "NotificationDeliveryStatus",
    "event_timestamp" TIMESTAMPTZ(3),
    "payload_hash" TEXT NOT NULL,
    "raw_payload" JSONB NOT NULL,
    "processed" BOOLEAN NOT NULL DEFAULT false,
    "error_detail" TEXT,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_template_configs_template_key_key" ON "notification_template_configs"("template_key");

-- CreateIndex
CREATE UNIQUE INDEX "notification_events_idempotency_key_key" ON "notification_events"("idempotency_key");

-- CreateIndex
CREATE INDEX "notification_events_status_scheduled_for_idx" ON "notification_events"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "notification_events_aggregate_type_aggregate_id_idx" ON "notification_events"("aggregate_type", "aggregate_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_notifications_meta_message_id_key" ON "whatsapp_notifications"("meta_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_notifications_idempotency_key_key" ON "whatsapp_notifications"("idempotency_key");

-- CreateIndex
CREATE INDEX "whatsapp_notifications_status_scheduled_at_idx" ON "whatsapp_notifications"("status", "scheduled_at");

-- CreateIndex
CREATE INDEX "whatsapp_notifications_booking_id_idx" ON "whatsapp_notifications"("booking_id");

-- CreateIndex
CREATE INDEX "whatsapp_notifications_stay_id_idx" ON "whatsapp_notifications"("stay_id");

-- CreateIndex
CREATE INDEX "whatsapp_notifications_payment_id_idx" ON "whatsapp_notifications"("payment_id");

-- CreateIndex
CREATE INDEX "whatsapp_notifications_guest_id_idx" ON "whatsapp_notifications"("guest_id");

-- CreateIndex
CREATE UNIQUE INDEX "telegram_notifications_idempotency_key_key" ON "telegram_notifications"("idempotency_key");

-- CreateIndex
CREATE INDEX "telegram_notifications_status_created_at_idx" ON "telegram_notifications"("status", "created_at");

-- CreateIndex
CREATE INDEX "telegram_notifications_booking_id_idx" ON "telegram_notifications"("booking_id");

-- CreateIndex
CREATE INDEX "telegram_notifications_stay_id_idx" ON "telegram_notifications"("stay_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_webhook_events_payload_hash_key" ON "notification_webhook_events"("payload_hash");

-- CreateIndex
CREATE INDEX "notification_webhook_events_meta_message_id_idx" ON "notification_webhook_events"("meta_message_id");

-- CreateIndex
CREATE INDEX "notification_webhook_events_received_at_idx" ON "notification_webhook_events"("received_at");

-- AddForeignKey
ALTER TABLE "whatsapp_notifications" ADD CONSTRAINT "whatsapp_notifications_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_notifications" ADD CONSTRAINT "whatsapp_notifications_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_notifications" ADD CONSTRAINT "whatsapp_notifications_stay_id_fkey" FOREIGN KEY ("stay_id") REFERENCES "stays"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_notifications" ADD CONSTRAINT "whatsapp_notifications_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_notifications" ADD CONSTRAINT "telegram_notifications_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_notifications" ADD CONSTRAINT "telegram_notifications_stay_id_fkey" FOREIGN KEY ("stay_id") REFERENCES "stays"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_notifications" ADD CONSTRAINT "telegram_notifications_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
