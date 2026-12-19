ALTER TABLE "Group"
ADD COLUMN "loanTerms" TEXT NOT NULL DEFAULT 'Loan requests require group leader approval, paid contributions, and repayment within the agreed term. Requests are limited to three times paid contributions and the group funds currently available. Each member may have one pending request.';

ALTER TABLE "Loan"
ADD COLUMN "termsAcceptedAt" TIMESTAMP(3),
ADD COLUMN "termsAcceptedText" TEXT;
