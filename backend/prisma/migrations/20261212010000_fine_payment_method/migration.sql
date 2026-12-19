ALTER TABLE "Fine" ADD COLUMN "method" TEXT;

UPDATE "Fine"
SET "method" = 'MPESA'
WHERE "status" = 'PAID';
