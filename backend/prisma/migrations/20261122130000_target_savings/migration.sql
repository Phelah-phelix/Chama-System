ALTER TABLE "Contribution"
ADD COLUMN "savingsType" TEXT NOT NULL DEFAULT 'GENERAL',
ADD COLUMN "targetSavingsId" INTEGER;

CREATE TABLE "TargetSavings" (
    "id" SERIAL NOT NULL,
    "groupId" INTEGER NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "targetAmount" DOUBLE PRECISION NOT NULL,
    "targetDate" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TargetSavings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SavingsWithdrawal" (
    "id" SERIAL NOT NULL,
    "groupId" INTEGER NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "targetSavingsId" INTEGER,
    "amount" DOUBLE PRECISION NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavingsWithdrawal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TargetSavings_groupId_idx" ON "TargetSavings"("groupId");
CREATE INDEX "TargetSavings_membershipId_idx" ON "TargetSavings"("membershipId");
CREATE INDEX "TargetSavings_groupId_membershipId_idx" ON "TargetSavings"("groupId", "membershipId");
CREATE INDEX "SavingsWithdrawal_groupId_idx" ON "SavingsWithdrawal"("groupId");
CREATE INDEX "SavingsWithdrawal_membershipId_idx" ON "SavingsWithdrawal"("membershipId");
CREATE INDEX "SavingsWithdrawal_targetSavingsId_idx" ON "SavingsWithdrawal"("targetSavingsId");
CREATE INDEX "Contribution_targetSavingsId_idx" ON "Contribution"("targetSavingsId");

ALTER TABLE "TargetSavings"
ADD CONSTRAINT "TargetSavings_groupId_fkey"
FOREIGN KEY ("groupId") REFERENCES "Group"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TargetSavings"
ADD CONSTRAINT "TargetSavings_membershipId_fkey"
FOREIGN KEY ("membershipId") REFERENCES "Membership"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SavingsWithdrawal"
ADD CONSTRAINT "SavingsWithdrawal_groupId_fkey"
FOREIGN KEY ("groupId") REFERENCES "Group"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SavingsWithdrawal"
ADD CONSTRAINT "SavingsWithdrawal_membershipId_fkey"
FOREIGN KEY ("membershipId") REFERENCES "Membership"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SavingsWithdrawal"
ADD CONSTRAINT "SavingsWithdrawal_targetSavingsId_fkey"
FOREIGN KEY ("targetSavingsId") REFERENCES "TargetSavings"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Contribution"
ADD CONSTRAINT "Contribution_targetSavingsId_fkey"
FOREIGN KEY ("targetSavingsId") REFERENCES "TargetSavings"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
