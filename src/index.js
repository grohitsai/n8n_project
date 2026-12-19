
import "dotenv/config";
import prisma from "./config/database.js";

async function main() {
  try {
    await prisma.$connect();
    console.log("PostgreSQL connected successfully!");

    const jobs = await prisma.job.count();
    console.log("Current jobs in database:", jobs);
  } catch (error) {
    console.error("Database connection failed:", error.message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
