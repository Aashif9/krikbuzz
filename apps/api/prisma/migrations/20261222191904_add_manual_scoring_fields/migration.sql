-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ExtraType" ADD VALUE 'BYE';
ALTER TYPE "ExtraType" ADD VALUE 'LEG_BYE';

-- AlterTable
ALTER TABLE "balls" ADD COLUMN     "bowler_name" TEXT,
ADD COLUMN     "dismissal_type" TEXT,
ADD COLUMN     "non_striker_name" TEXT,
ADD COLUMN     "striker_name" TEXT;

-- AlterTable
ALTER TABLE "innings" ADD COLUMN     "bowler_name" TEXT,
ADD COLUMN     "non_striker_name" TEXT,
ADD COLUMN     "striker_name" TEXT;
