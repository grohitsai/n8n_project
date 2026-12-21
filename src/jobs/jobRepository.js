import prisma from "../config/database.js";

export const UNIQUE_CONSTRAINT_ERROR_CODE = "P2002";

export function isUniqueConstraintError(error) {
  return error?.code === UNIQUE_CONSTRAINT_ERROR_CODE;
}

function hasExternalId(job) {
  return typeof job.externalId === "string" && job.externalId.trim() !== "";
}

export function createJobRepository(prismaClient = prisma) {
  if (!prismaClient?.job) {
    throw new TypeError("A Prisma client with a job model is required.");
  }

  async function findExistingJob(job) {
    const conditions = [{ applyUrl: job.applyUrl }];

    if (hasExternalId(job)) {
      conditions.push({
        source: job.source,
        externalId: job.externalId,
      });
    }

    return prismaClient.job.findFirst({
      where: { OR: conditions },
    });
  }

  async function findJobById(jobId) {
    return prismaClient.job.findUnique({
      where: { id: jobId },
    });
  }

  async function findJobsWithoutMatch({ limit, excludeJobIds = [] } = {}) {
    if (Number.isInteger(limit) && limit <= 0) {
      return [];
    }

    const where = { match: { is: null } };
    if (Array.isArray(excludeJobIds) && excludeJobIds.length > 0) {
      where.id = { notIn: excludeJobIds };
    }

    const query = {
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    };

    if (Number.isInteger(limit)) {
      query.take = limit;
    }

    return prismaClient.job.findMany(query);
  }

  async function createJob(job) {
    return prismaClient.job.create({
      data: {
        externalId: hasExternalId(job) ? job.externalId : null,
        title: job.title,
        company: job.company,
        location: job.location ?? null,
        description: job.description ?? null,
        applyUrl: job.applyUrl,
        source: job.source,
        publishedAt: job.publishedAt ? new Date(job.publishedAt) : null,
      },
    });
  }

  return Object.freeze({
    findExistingJob,
    findJobById,
    findJobsWithoutMatch,

    async saveJob(job) {
      const existingJob = await findExistingJob(job);
      if (existingJob) {
        return { status: "duplicate", existingJob };
      }

      try {
        const createdJob = await createJob(job);
        return { status: "inserted", job: createdJob };
      } catch (error) {
        if (!isUniqueConstraintError(error)) {
          throw error;
        }

        const racedJob = await findExistingJob(job).catch(() => null);
        return { status: "duplicate", existingJob: racedJob };
      }
    },
  });
}

export const defaultJobRepository = createJobRepository(prisma);

export default defaultJobRepository;
