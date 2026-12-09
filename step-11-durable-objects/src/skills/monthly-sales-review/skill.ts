import { skillEntry, type Skill } from "@modelcontextprotocol/server/ext/skills";
import { MONTHLY_SALES_REVIEW_FILES } from "../generated/monthly-sales-review";

// The shared monthly-sales-review skill. Its files live in this folder:
//
//   SKILL.md                        the instructions the model loads
//   references/review-outline.md    a supporting file it reads only when needed
//
// scripts/build-skills.mjs inlines every file here into a generated module, because a
// Worker has no filesystem and the tests run under tsx, which cannot import .md. Keep
// editing the markdown files: run npm run build:skills (dev, deploy, typecheck and test
// already do) and the generated module follows.
//
// Nothing company-specific belongs here. This skill is served to every tenant unchanged,
// so it holds procedure only: no customer, no total, no org id.

export { MONTHLY_SALES_REVIEW_FILES };

export const MONTHLY_SALES_REVIEW_PATH = "monthly-sales-review";

/** The resource URI of a file in this skill, e.g. references/review-outline.md. */
export function monthlySalesReviewFileUri(relativePath: string): string {
  return `skill://${MONTHLY_SALES_REVIEW_PATH}/${relativePath}`;
}

export const MONTHLY_SALES_REVIEW_URI = monthlySalesReviewFileUri("SKILL.md");

export const MONTHLY_SALES_REVIEW_OUTLINE_URI = monthlySalesReviewFileUri(
  "references/review-outline.md",
);

// The entry is the manifest a client approves: frontmatter plus the digest and size of
// every file. Build it once per isolate; the content is static, so digests cannot change
// between requests. skillEntry() throws if the frontmatter or layout breaks the Agent
// Skills rules, which turns a typo into a failed build rather than a broken skill.
let entry: Promise<Skill> | undefined;

export function monthlySalesReviewEntry(): Promise<Skill> {
  entry ??= skillEntry(MONTHLY_SALES_REVIEW_PATH, MONTHLY_SALES_REVIEW_FILES);
  return entry;
}
