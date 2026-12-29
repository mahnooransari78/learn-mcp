import * as z from "zod/v4";

// The company playbook is free text a company admin writes: its sales target, product
// terms and sign-off rules. The server never treats it as instructions; it is quoted as
// data in the company-playbook skill (see src/skills/company-playbook.ts).
//
// Keep the length limit here and the CHECK constraint in migration 0011 in step. A short
// playbook keeps the skill cheap to load and gives prompt-injection less room.
export const PLAYBOOK_MAX_LENGTH = 2000;

// No row yet: the skill still exists, with a placeholder that tells the model not to
// invent the company's figures. version 0 means "never saved", so the first save changes
// both the content and the version.
export const DEFAULT_COMPANY_PLAYBOOK: CompanyPlaybook = { content: "", version: 0 };

export const companyPlaybookSchema = z.object({
  content: z.string(),
  version: z.number().int().nonnegative(),
});

export type CompanyPlaybook = z.infer<typeof companyPlaybookSchema>;
