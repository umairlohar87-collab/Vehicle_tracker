-- AlterTable
ALTER TABLE "users" ADD COLUMN     "pushToken" TEXT;

-- AlterTable
ALTER TABLE "vehicles" ADD COLUMN     "theftAlertEnabled" BOOLEAN NOT NULL DEFAULT true;
