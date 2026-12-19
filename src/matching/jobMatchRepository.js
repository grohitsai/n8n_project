import prisma from "../config/database.js";

export function createJobMatchRepository(prismaClient = prisma) {
  if (!prismaClient?.jobMatch) {
    throw new TypeError("A Prisma client with a jobMatch model is required.");
  }

  return Object.freeze({
    async findMatchedJobIds(jobIds) {
      if (!Array.isArray(jobIds) || jobIds.length === 0) {
        return new Set();
      }

      const matches = await prismaClient.jobMatch.findMany({
        where: { jobId: { in: jobIds } },
        select: { jobId: true },
      });

      return new Set(matches.map((match) => match.jobId));
    },

    async upsertMatch(jobId, match) {
      const matchedAt = match.matchedAt ?? new Date();
      const matchData = {
        score: match.score,
        explanation: match.explanation,
        matchedSkills: match.matchedSkills,
        missingSkills: match.missingSkills,
        recommendation: match.recommendation,
        model: match.model ?? null,
      };

      return prismaClient.jobMatch.upsert({
        where: { jobId },
        create: {
          jobId,
          ...matchData,
          matchedAt,
        },
        update: {
          ...matchData,
          matchedAt,
        },
      });
    },
  });
}

export const defaultJobMatchRepository = createJobMatchRepository(prisma);

export default defaultJobMatchRepository;
