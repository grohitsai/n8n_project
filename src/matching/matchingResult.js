import { z } from "zod";

export const MATCH_RECOMMENDATIONS = Object.freeze([
  "STRONG_MATCH",
  "POTENTIAL_MATCH",
  "LOW_MATCH",
]);

const skillList = z.array(z.string().trim().min(1));

export const matchingResultSchema = z
  .object({
    score: z.number().int().min(0).max(100),
    matchedSkills: skillList,
    missingSkills: skillList,
    explanation: z.string().trim().min(1).max(2000),
    recommendation: z.enum(MATCH_RECOMMENDATIONS),
  })
  .strict();

export const MATCHING_RESULT_JSON_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    score: { type: "integer" },
    matchedSkills: {
      type: "array",
      items: { type: "string" },
    },
    missingSkills: {
      type: "array",
      items: { type: "string" },
    },
    explanation: { type: "string" },
    recommendation: {
      type: "string",
      enum: [...MATCH_RECOMMENDATIONS],
    },
  },
  required: [
    "score",
    "matchedSkills",
    "missingSkills",
    "explanation",
    "recommendation",
  ],
  additionalProperties: false,
});
