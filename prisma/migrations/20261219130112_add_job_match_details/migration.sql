-- AlterTable
ALTER TABLE "JobMatch" ADD COLUMN     "matchedSkills" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "missingSkills" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "model" TEXT,
ADD COLUMN     "recommendation" TEXT NOT NULL DEFAULT 'LOW_MATCH';
