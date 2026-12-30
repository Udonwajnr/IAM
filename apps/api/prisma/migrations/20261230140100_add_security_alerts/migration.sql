-- CreateEnum
CREATE TYPE "security_alert_status" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateTable
CREATE TABLE "security_alerts" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "rule" VARCHAR(50) NOT NULL,
    "severity" "audit_severity" NOT NULL,
    "status" "security_alert_status" NOT NULL DEFAULT 'OPEN',
    "subject_type" VARCHAR(100) NOT NULL,
    "subject_id" VARCHAR(255) NOT NULL,
    "event_count" INTEGER NOT NULL,
    "first_event_at" TIMESTAMPTZ(3) NOT NULL,
    "last_event_at" TIMESTAMPTZ(3) NOT NULL,
    "last_event_id" UUID NOT NULL,
    "detected_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledged_at" TIMESTAMPTZ(3),
    "acknowledged_by_user_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_user_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "security_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "security_alerts_organization_id_status_id_idx" ON "security_alerts"("organization_id", "status", "id" DESC);

-- CreateIndex
CREATE INDEX "security_alerts_last_event_id_idx" ON "security_alerts"("last_event_id");

-- CreateIndex
CREATE INDEX "security_alerts_acknowledged_by_user_id_idx" ON "security_alerts"("acknowledged_by_user_id");

-- CreateIndex
CREATE INDEX "security_alerts_resolved_by_user_id_idx" ON "security_alerts"("resolved_by_user_id");

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_last_event_id_fkey" FOREIGN KEY ("last_event_id") REFERENCES "audit_events"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_acknowledged_by_user_id_fkey" FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- One alert that still needs attention for each thing a rule can find. More
-- events of the same kind add to it.
CREATE UNIQUE INDEX "security_alerts_unresolved_idx"
  ON "security_alerts"("organization_id", "rule", "subject_type", "subject_id") NULLS NOT DISTINCT
  WHERE "status" <> 'RESOLVED';

ALTER TABLE "security_alerts"
  ADD CONSTRAINT "security_alerts_event_count_check" CHECK ("event_count" > 0),
  ADD CONSTRAINT "security_alerts_event_times_check" CHECK ("last_event_at" >= "first_event_at"),
  ADD CONSTRAINT "security_alerts_status_check" CHECK (
    ("status" = 'RESOLVED') = ("resolved_at" IS NOT NULL)
    AND ("resolved_at" IS NULL) = ("resolved_by_user_id" IS NULL)
    AND ("acknowledged_at" IS NULL) = ("acknowledged_by_user_id" IS NULL)
    AND ("status" <> 'ACKNOWLEDGED' OR "acknowledged_at" IS NOT NULL)
    AND ("status" <> 'OPEN' OR "acknowledged_at" IS NULL));
