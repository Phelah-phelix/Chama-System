ALTER TABLE "Emergency"
ADD COLUMN "isRequest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "requestedByUserId" INTEGER;

CREATE INDEX "Emergency_groupId_isRequest_idx" ON "Emergency"("groupId", "isRequest");
CREATE INDEX "Emergency_requestedByUserId_idx" ON "Emergency"("requestedByUserId");

ALTER TABLE "Emergency"
ADD CONSTRAINT "Emergency_requestedByUserId_fkey"
FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
