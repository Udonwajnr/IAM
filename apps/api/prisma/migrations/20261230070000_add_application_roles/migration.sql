-- CreateTable
CREATE TABLE "application_roles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_permissions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_role_permissions" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "application_role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "end_user_role_assignments" (
    "end_user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "end_user_role_assignments_pkey" PRIMARY KEY ("end_user_id","role_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "application_roles_application_id_key_key" ON "application_roles"("application_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "application_roles_organization_id_application_id_id_key" ON "application_roles"("organization_id", "application_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "application_permissions_application_id_key_key" ON "application_permissions"("application_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "application_permissions_organization_id_application_id_id_key" ON "application_permissions"("organization_id", "application_id", "id");

-- CreateIndex
CREATE INDEX "application_role_permissions_organization_id_application_id_idx" ON "application_role_permissions"("organization_id", "application_id", "permission_id");

-- CreateIndex
CREATE INDEX "end_user_role_assignments_organization_id_end_user_id_appli_idx" ON "end_user_role_assignments"("organization_id", "end_user_id", "application_id");

-- CreateIndex
CREATE INDEX "end_user_role_assignments_organization_id_application_id_ro_idx" ON "end_user_role_assignments"("organization_id", "application_id", "role_id");

-- AddForeignKey
ALTER TABLE "application_roles" ADD CONSTRAINT "application_roles_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "application_permissions" ADD CONSTRAINT "application_permissions_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "application_role_permissions" ADD CONSTRAINT "application_role_permissions_role_fkey" FOREIGN KEY ("organization_id", "application_id", "role_id") REFERENCES "application_roles"("organization_id", "application_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "application_role_permissions" ADD CONSTRAINT "application_role_permissions_permission_fkey" FOREIGN KEY ("organization_id", "application_id", "permission_id") REFERENCES "application_permissions"("organization_id", "application_id", "id") ON DELETE NO ACTION ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_role_assignments" ADD CONSTRAINT "end_user_role_assignments_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_role_assignments" ADD CONSTRAINT "end_user_role_assignments_role_fkey" FOREIGN KEY ("organization_id", "application_id", "role_id") REFERENCES "application_roles"("organization_id", "application_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Rules that Prisma cannot express, the same as for roles and permissions.
ALTER TABLE "application_roles"
  ADD CONSTRAINT "application_roles_key_check"
  CHECK ("key" ~ '^[a-z][a-z0-9_-]*$');
ALTER TABLE "application_permissions"
  ADD CONSTRAINT "application_permissions_key_check"
  CHECK ("key" ~ '^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$');
