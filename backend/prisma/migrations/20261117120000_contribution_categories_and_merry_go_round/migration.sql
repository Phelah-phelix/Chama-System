ALTER TABLE "Contribution"
ADD COLUMN "category" TEXT NOT NULL DEFAULT 'CHAMA',
ADD COLUMN "merryGoRoundId" INTEGER;

CREATE INDEX "Contribution_groupId_category_idx" ON "Contribution"("groupId", "category");

CREATE TABLE "MerryGoRound" (
    "id" SERIAL NOT NULL,
    "groupId" INTEGER NOT NULL,
    "createdByUserId" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MerryGoRound_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MerryGoRoundMember" (
    "id" SERIAL NOT NULL,
    "merryGoRoundId" INTEGER NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "MerryGoRoundMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MerryGoRoundMember_merryGoRoundId_membershipId_key"
ON "MerryGoRoundMember"("merryGoRoundId", "membershipId");

CREATE UNIQUE INDEX "MerryGoRoundMember_merryGoRoundId_position_key"
ON "MerryGoRoundMember"("merryGoRoundId", "position");

CREATE INDEX "MerryGoRoundMember_membershipId_idx" ON "MerryGoRoundMember"("membershipId");
CREATE INDEX "MerryGoRound_groupId_createdAt_idx" ON "MerryGoRound"("groupId", "createdAt");

ALTER TABLE "Contribution"
ADD CONSTRAINT "Contribution_merryGoRoundId_fkey"
FOREIGN KEY ("merryGoRoundId") REFERENCES "MerryGoRound"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "MerryGoRound"
ADD CONSTRAINT "MerryGoRound_groupId_fkey"
FOREIGN KEY ("groupId") REFERENCES "Group"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MerryGoRound"
ADD CONSTRAINT "MerryGoRound_createdByUserId_fkey"
FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MerryGoRoundMember"
ADD CONSTRAINT "MerryGoRoundMember_merryGoRoundId_fkey"
FOREIGN KEY ("merryGoRoundId") REFERENCES "MerryGoRound"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MerryGoRoundMember"
ADD CONSTRAINT "MerryGoRoundMember_membershipId_fkey"
FOREIGN KEY ("membershipId") REFERENCES "Membership"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "LoanPayment" (
    "id" SERIAL NOT NULL,
    "loanId" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'MPESA',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "phone" TEXT,
    "mpesaCheckoutId" TEXT,
    "mpesaReceipt" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoanPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LoanPayment_mpesaCheckoutId_key" ON "LoanPayment"("mpesaCheckoutId");
CREATE INDEX "LoanPayment_loanId_status_idx" ON "LoanPayment"("loanId", "status");

ALTER TABLE "LoanPayment"
ADD CONSTRAINT "LoanPayment_loanId_fkey"
FOREIGN KEY ("loanId") REFERENCES "Loan"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
