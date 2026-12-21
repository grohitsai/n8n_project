const HTML_ENTITIES = Object.freeze({
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
});

const WORLDWIDE_PATTERNS = [
  /\bworldwide\b/i,
  /\banywhere\b/i,
  /\bglobal\b/i,
  /\bwork from anywhere\b/i,
  /\bno location restriction/i,
  /\bremote\s*[-–—]?\s*worldwide\b/i,
  /\bremote\s*[-–—]?\s*global\b/i,
  /\bremote\s*[-–—]?\s*anywhere\b/i,
];

const INDIA_ELIGIBLE_PATTERNS = [
  /\bhyderabad\b/i,
  /\bindia\b/i,
  /\bist\b/i,
  /\bapac\b/i,
  /\basia\b/i,
  /\basiapacific\b/i,
  /\basia[\s-]+pacific\b/i,
  /\bsouth asia\b/i,
];

const REGION_RESTRICTION_PATTERNS = [
  /\busa?\s+only\b/i,
  /\bunited states\s+only\b/i,
  /\bonly\s+(?:in\s+)?(?:the\s+)?usa?\b/i,
  /\bu\.?s\.?\s*(?:citizens?|residents?|based|timezone)?\s+only\b/i,
  /\buk\s+only\b/i,
  /\bunited kingdom\s+only\b/i,
  /\bgermany\s+only\b/i,
  /\bdeutschland\s+only\b/i,
  /\beu\s+only\b/i,
  /\beurope\s+only\b/i,
  /\beuropean union\s+only\b/i,
  /\bemea\s+only\b/i,
  /\bcanada\s+only\b/i,
  /\baustralia\s+only\b/i,
  /\blatam\s+only\b/i,
  /\blatin america\s+only\b/i,
  /\bnorth america\s+only\b/i,
  /\bamericas\s+only\b/i,
  /\b(?:must|need to)\s+(?:reside|be located|be based|live)\s+in\s+(?:the\s+)?(?:us|usa|united states|uk|united kingdom|germany|canada|eu|europe|australia)\b/i,
  /\b(?:authorized|authorised)\s+to\s+work\s+in\s+(?:the\s+)?(?:us|usa|united states|uk|united kingdom|germany|canada|eu|europe|australia)\b/i,
  /^(?:us|usa|united states|uk|united kingdom|germany|canada|eu|europe|emea|latam|north america|australia|france|spain|netherlands|poland|brazil|mexico)(?:\s*[/,|-]\s*(?:us|usa|united states|uk|united kingdom|germany|canada|eu|europe|emea|latam|north america|australia|france|spain|netherlands|poland|brazil|mexico))*$/i,
];

const ENTRY_LEVEL_PATTERNS = [
  /\bentry[\s-]+level\b/i,
  /\bfresher\b/i,
  /\bjunior\b/i,
  /\bjr\.?(?=\s|$)/i,
  /\bintern(?:ship)?\b/i,
  /\btrainee\b/i,
  /\bgraduate\b/i,
  /\bnew grad\b/i,
  /\bassociate\b/i,
  /\b0[\s–-]+(?:1|2)\s+years?\b/i,
];

const SENIOR_LEVEL_PATTERNS = [
  /\bsenior\b/i,
  /\bsr\.?(?=\s|$)/i,
  /\bstaff\b/i,
  /\bprincipal\b/i,
  /\blead\b/i,
  /\barchitect\b/i,
  /\bdirector\b/i,
  /\bvp\b/i,
  /\bvice president\b/i,
  /\bhead of\b/i,
  /\bengineering manager\b/i,
  /\bmanager\b/i,
];

const NON_TECH_TITLE_PATTERNS = [
  /\baccount executive\b/i,
  /\bsales\b/i,
  /\bbusiness development\b/i,
  /\bmarketing\b/i,
  /\brecruiter\b/i,
  /\btalent acquisition\b/i,
  /\bhuman resources\b/i,
  /\bcustomer support\b/i,
  /\bcustomer success\b/i,
  /\bbookkeeper\b/i,
  /\baccountant\b/i,
  /\bfinance\b/i,
  /\blegal\b/i,
  /\bcounsel\b/i,
  /\bcopywriter\b/i,
  /\bcontent writer\b/i,
  /\bnurse\b/i,
  /\bdoctor\b/i,
  /\btherapist\b/i,
  /\bexecutive assistant\b/i,
];

const ROLE_STOP_WORDS = new Set([
  "developer",
  "engineer",
  "engineering",
  "development",
  "software",
  "programmer",
  "specialist",
  "analyst",
  "level",
]);

function stripHtml(value) {
  if (typeof value !== "string" || value === "") {
    return "";
  }

  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/gi, (entity) => {
      return HTML_ENTITIES[entity.toLowerCase()] ?? " ";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSearchText(value) {
  if (typeof value !== "string") {
    return "";
  }

  return stripHtml(value)
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeToken(value) {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTerm(haystack, term) {
  if (!haystack || !term) {
    return false;
  }

  const normalizedTerm = normalizeToken(term);
  if (!normalizedTerm) {
    return false;
  }

  const variants = new Set([normalizedTerm]);
  if (normalizedTerm.endsWith(".js")) {
    const base = normalizedTerm.slice(0, -3).trim();
    if (base) {
      variants.add(`${base}js`);
      if (base === "node") {
        variants.add("node");
      }
    }
  }
  if (normalizedTerm === "rest apis") {
    variants.add("rest api");
    variants.add("restful api");
    variants.add("restful apis");
  }
  if (normalizedTerm === "full stack") {
    variants.add("fullstack");
    variants.add("full-stack");
  }

  for (const variant of variants) {
    const pattern = escapeRegExp(variant).replace(/\\ /g, "[\\s-]+");
    const regex = new RegExp(`(^|[^a-z0-9])${pattern}([^a-z0-9]|$)`, "i");
    if (regex.test(haystack)) {
      return true;
    }
  }

  return false;
}

function matchesAny(text, patterns) {
  if (!text) {
    return false;
  }
  return patterns.some((pattern) => pattern.test(text));
}

function extractStringList(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item) => typeof item === "string" && item.trim() !== "")
    .map((item) => item.trim());
}

function parseTimestamp(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return null;
    }
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") {
      return null;
    }
    const time = Date.parse(trimmed);
    return Number.isFinite(time) ? time : null;
  }

  return null;
}

export function getJobTimestamp(job) {
  if (!job || typeof job !== "object") {
    return null;
  }

  const published = parseTimestamp(job.publishedAt);
  if (published !== null) {
    return published;
  }

  return parseTimestamp(job.createdAt);
}

function getJobStableKey(job) {
  if (!job || typeof job !== "object") {
    return "";
  }
  if (typeof job.id === "string" && job.id.trim() !== "") {
    return job.id;
  }
  if (typeof job.externalId === "string" && job.externalId.trim() !== "") {
    return `${job.source ?? ""}:${job.externalId}`;
  }
  return typeof job.applyUrl === "string" ? job.applyUrl : "";
}

function extractRoleKeywords(roles) {
  const keywords = new Set();

  for (const role of roles) {
    const normalized = normalizeToken(role);
    if (!normalized) {
      continue;
    }

    const parts = normalized.split(" ").filter(Boolean);
    const meaningful = parts.filter(
      (part) => part.length >= 2 && !ROLE_STOP_WORDS.has(part),
    );

    if (meaningful.length >= 2) {
      keywords.add(meaningful.join(" "));
    }
    for (const part of meaningful) {
      if (part.length >= 3 || part === "ai") {
        keywords.add(part);
      }
    }
  }

  return [...keywords];
}

function isExplicitlyRestrictedLocation(rawLocation) {
  if (!rawLocation) {
    return false;
  }

  const trimmed = rawLocation.trim();
  if (trimmed === "") {
    return false;
  }

  // Explicitly allow jobs that mention India/Hyderabad/APAC or global eligibility.
  if (
    matchesAny(trimmed, INDIA_ELIGIBLE_PATTERNS) ||
    matchesAny(trimmed, WORLDWIDE_PATTERNS)
  ) {
    return false;
  }

  return matchesAny(trimmed, REGION_RESTRICTION_PATTERNS);
}

function scoreRoles(profile, titleText, tagsText, descText) {
  const roles = extractStringList(profile.preferredRoles);
  if (roles.length === 0) {
    return { score: 0, matched: [] };
  }

  let score = 0;
  const matched = [];
  let titleMatchedExact = false;

  for (const role of roles) {
    const normalizedRole = normalizeToken(role);
    if (containsTerm(titleText, normalizedRole)) {
      if (!titleMatchedExact) {
        score += 30;
        titleMatchedExact = true;
      } else {
        score += 6;
      }
      matched.push(role);
    } else if (
      containsTerm(tagsText, normalizedRole) ||
      containsTerm(descText, normalizedRole)
    ) {
      score += 12;
      matched.push(role);
    }
  }

  if (!titleMatchedExact) {
    const keywords = extractRoleKeywords(roles);
    let keywordPoints = 0;
    for (const keyword of keywords) {
      if (containsTerm(titleText, keyword)) {
        keywordPoints += 8;
        matched.push(keyword);
      }
    }
    score += Math.min(keywordPoints, 20);
  }

  return { score: Math.min(score, 36), matched };
}

function scoreSkills(profile, titleText, tagsText, descText) {
  const skills = extractStringList(profile.skills);
  if (skills.length === 0) {
    return { score: 0, matched: [] };
  }

  let score = 0;
  const matched = [];
  const headerText = `${titleText} ${tagsText}`.trim();

  for (const skill of skills) {
    if (containsTerm(headerText, skill)) {
      score += 6;
      matched.push(skill);
    } else if (containsTerm(descText, skill)) {
      score += 3;
      matched.push(skill);
    }
  }

  return { score: Math.min(score, 30), matched };
}

function scoreDomains(profile, headerText, descText) {
  const domains = extractStringList(profile.preferredDomains);
  if (domains.length === 0) {
    return { score: 0, matched: [] };
  }

  let score = 0;
  const matched = [];

  for (const domain of domains) {
    if (containsTerm(headerText, domain) || containsTerm(descText, domain)) {
      score += 6;
      matched.push(domain);
    }
  }

  return { score: Math.min(score, 15), matched };
}

function scoreLocation(job, profile) {
  const preferredLocations = extractStringList(profile.preferredLocations);
  if (preferredLocations.length === 0) {
    return { score: 0, restricted: false, reason: "no_preference" };
  }

  const wantsRemote = preferredLocations.some(
    (loc) => normalizeToken(loc) === "remote",
  );
  const specificLocations = preferredLocations.filter(
    (loc) => normalizeToken(loc) !== "remote",
  );

  const rawLocation = typeof job.location === "string" ? job.location.trim() : "";
  const normalizedLocation = normalizeSearchText(rawLocation);
  const hasRemoteFlag = job.remote === true;

  // Check explicit non-matching region restrictions FIRST so remote: true is
  // never interpreted as worldwide eligibility.
  if (isExplicitlyRestrictedLocation(rawLocation)) {
    return { score: -15, restricted: true, reason: "region_restricted" };
  }

  for (const location of specificLocations) {
    if (containsTerm(normalizedLocation, location)) {
      return { score: 20, restricted: false, reason: "preferred_city" };
    }
  }

  if (
    wantsRemote &&
    matchesAny(rawLocation, INDIA_ELIGIBLE_PATTERNS)
  ) {
    return { score: 16, restricted: false, reason: "india_eligible" };
  }

  if (wantsRemote && matchesAny(rawLocation, WORLDWIDE_PATTERNS)) {
    return { score: 12, restricted: false, reason: "worldwide_remote" };
  }

  if (wantsRemote && containsTerm(normalizedLocation, "remote")) {
    return { score: 10, restricted: false, reason: "remote_location" };
  }

  // Only grant a soft remote signal when location is absent/unspecified.
  if (wantsRemote && normalizedLocation === "" && hasRemoteFlag) {
    return { score: 4, restricted: false, reason: "remote_flag_only" };
  }

  // Neutral when location is missing or ambiguous.
  return { score: 0, restricted: false, reason: "neutral" };
}

function scoreEmploymentType(job, profile, titleText, descText) {
  const preferredTypes = extractStringList(profile.employmentTypes).map(
    normalizeToken,
  );
  if (preferredTypes.length === 0) {
    return { score: 0, matched: [] };
  }

  const jobTypes = extractStringList(job.employmentTypes).map(normalizeToken);
  const matched = [];
  let score = 0;

  if (jobTypes.length > 0) {
    for (const type of jobTypes) {
      if (preferredTypes.includes(type)) {
        matched.push(type);
        score = Math.max(score, type === "internship" ? 14 : 10);
      }
    }

    if (matched.length > 0) {
      return { score, matched };
    }

    // Soft penalty only when structured type clearly conflicts with preferences.
    return { score: -6, matched: [] };
  }

  // Fallback for persisted jobs whose structured employmentTypes were not stored.
  if (
    preferredTypes.includes("internship") &&
    /\bintern(?:ship)?\b/i.test(titleText)
  ) {
    return { score: 14, matched: ["internship"] };
  }

  if (
    preferredTypes.includes("full time") &&
    containsTerm(titleText, "full time")
  ) {
    return { score: 10, matched: ["full time"] };
  }

  if (
    preferredTypes.includes("internship") &&
    /\binternship\b/i.test(descText)
  ) {
    return { score: 6, matched: ["internship"] };
  }

  return { score: 0, matched: [] };
}

function hasHighYearsRequirement(descText) {
  const regex = /\b(\d+)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience\b/gi;
  let match = regex.exec(descText);
  while (match !== null) {
    const years = Number(match[1]);
    if (Number.isFinite(years) && years >= 4) {
      return true;
    }
    match = regex.exec(descText);
  }
  return false;
}

function scoreExperienceLevel(job, profile, titleText, tagsText, descText) {
  const preferredLevel = normalizeToken(profile.experienceLevel);
  if (!preferredLevel) {
    return { score: 0, reason: "no_preference" };
  }

  const structuredLevel = normalizeToken(job.experienceLevel);
  const hasStructuredEntry = matchesAny(structuredLevel, ENTRY_LEVEL_PATTERNS);
  const hasStructuredSenior = matchesAny(structuredLevel, SENIOR_LEVEL_PATTERNS);
  const hasTitleEntry = matchesAny(titleText, ENTRY_LEVEL_PATTERNS);
  const hasTitleSenior = matchesAny(titleText, SENIOR_LEVEL_PATTERNS);
  const hasTagsEntry = matchesAny(tagsText, ENTRY_LEVEL_PATTERNS);

  if (preferredLevel === "entry") {
    if (hasStructuredEntry || hasTitleEntry || hasTagsEntry) {
      return { score: 18, reason: "entry_match" };
    }
    if (hasStructuredSenior || hasTitleSenior) {
      return { score: -20, reason: "senior_mismatch" };
    }
    if (matchesAny(descText, ENTRY_LEVEL_PATTERNS)) {
      return { score: 6, reason: "entry_in_description" };
    }
    if (hasHighYearsRequirement(descText)) {
      return { score: -10, reason: "high_years_requirement" };
    }
    return { score: 0, reason: "neutral" };
  }

  if (preferredLevel === "senior" || preferredLevel === "lead") {
    if (hasStructuredSenior || hasTitleSenior) {
      return { score: 14, reason: "senior_match" };
    }
    if (hasTitleEntry) {
      return { score: -12, reason: "entry_mismatch" };
    }
    return { score: 0, reason: "neutral" };
  }

  return { score: 0, reason: "neutral" };
}

export function scoreJobRelevance(job, profile) {
  if (!job || typeof job !== "object" || !profile || typeof profile !== "object") {
    return {
      score: 0,
      signals: {
        roleScore: 0,
        skillScore: 0,
        domainScore: 0,
        locationScore: 0,
        employmentTypeScore: 0,
        experienceScore: 0,
        nonTechPenalty: 0,
      },
    };
  }

  const titleText = normalizeSearchText(job.title);
  const tagsText = normalizeSearchText(extractStringList(job.tags).join(" "));
  const headerText = `${titleText} ${tagsText}`.trim();
  const descText = normalizeSearchText(job.description);

  const roleResult = scoreRoles(profile, titleText, tagsText, descText);
  const skillResult = scoreSkills(profile, titleText, tagsText, descText);
  const domainResult = scoreDomains(profile, headerText, descText);
  const locationResult = scoreLocation(job, profile);
  const employmentTypeResult = scoreEmploymentType(
    job,
    profile,
    titleText,
    descText,
  );
  const experienceResult = scoreExperienceLevel(
    job,
    profile,
    titleText,
    tagsText,
    descText,
  );

  const isNonTechTitle =
    matchesAny(titleText, NON_TECH_TITLE_PATTERNS) &&
    roleResult.score === 0 &&
    skillResult.score === 0;
  const nonTechPenalty = isNonTechTitle ? -18 : 0;

  const score =
    roleResult.score +
    skillResult.score +
    domainResult.score +
    locationResult.score +
    employmentTypeResult.score +
    experienceResult.score +
    nonTechPenalty;

  return {
    score,
    signals: {
      roleScore: roleResult.score,
      skillScore: skillResult.score,
      domainScore: domainResult.score,
      locationScore: locationResult.score,
      employmentTypeScore: employmentTypeResult.score,
      experienceScore: experienceResult.score,
      nonTechPenalty,
    },
  };
}

export function compareJobsByRelevance(a, b, profile) {
  if (profile) {
    const scoreA = scoreJobRelevance(a, profile).score;
    const scoreB = scoreJobRelevance(b, profile).score;
    if (scoreA !== scoreB) {
      return scoreB - scoreA;
    }
  }

  const timeA = getJobTimestamp(a);
  const timeB = getJobTimestamp(b);
  if (timeA !== timeB) {
    if (timeA === null) {
      return 1;
    }
    if (timeB === null) {
      return -1;
    }
    return timeB - timeA;
  }

  const keyA = getJobStableKey(a);
  const keyB = getJobStableKey(b);
  if (keyA !== keyB) {
    return keyA.localeCompare(keyB);
  }

  return 0;
}

export function rankJobsByProfile(jobs, profile) {
  if (!Array.isArray(jobs)) {
    throw new TypeError("jobs must be an array.");
  }

  if (jobs.length <= 1) {
    return [...jobs];
  }

  return jobs
    .map((job, index) => ({
      job,
      index,
      score: profile ? scoreJobRelevance(job, profile).score : 0,
      timestamp: getJobTimestamp(job),
    }))
    .sort((left, right) => {
      if (left.score !== right.score) {
        return right.score - left.score;
      }

      if (left.timestamp !== right.timestamp) {
        if (left.timestamp === null) {
          return 1;
        }
        if (right.timestamp === null) {
          return -1;
        }
        return right.timestamp - left.timestamp;
      }

      return left.index - right.index;
    })
    .map((entry) => entry.job);
}
