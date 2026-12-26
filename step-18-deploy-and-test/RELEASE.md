# Release and rollback procedures: Stockroom sales assistant (step 18)

This file is the operational rollback reference extracted from `RELEASE_CHECKLIST.md` section 6. It does not duplicate release versioning, rollout, or pre-release gate procedures; those remain in `RELEASE_CHECKLIST.md` and `REVIEW.md`.

**Current status:** the staging-only replacement-version recovery drill is `PASS` (completed 2026-12-22, staging only). Production has not been deployed, and this procedure does not approve production. Original direct rollback to the staging v3 version remains `BLOCKED` by Cloudflare error `10220` after the `ENTERPRISE_APP_DATABASE_URL` secret change. A DRAFT release plan for candidate `C` is in [`RELEASE_PLAN.md`](RELEASE_PLAN.md) (not approved); it includes the first-release no-previous-version/rollback limitation and the remaining production gates. On 2026-12-26 the release owner accepted the first-release no-rollback limitation with fix-forward recovery (or an owner-approved replacement version built under current production bindings); the release plan and production approval remain unapproved/unrecorded.

## Safety rules

- Practice and rollback drills run **only on staging** using `--worker learn-mcp-step-18-staging`; never run a rollback drill against production.
- Never add `--bypass-deployment-checks` or any force option. If a deployment check fails, stop and record the exact error.
- Do not change secrets, databases, or cloud configuration during a drill unless the release owner has explicitly approved that change.
- Never print secret values, tokens, credentials, auth headers, or database connection strings. Record hosts and resource names only.
- On Windows PowerShell 5.1, escape JSON and header double quotes as `\"` inside single-quoted arguments; unescaped double quotes are stripped.
- A deployment-level reason must be recorded in `VERIFICATION.md`/`NOTES.md` because `cf workers deployments create` has no `--message` flag in `cf` 1.1.0.

## Emergency production rollback

Use this procedure only after production exists and a release must be reverted. For the first production release there is no previous production version, so this rollback procedure has no target; that limitation is recorded in the DRAFT release plan [`RELEASE_PLAN.md`](RELEASE_PLAN.md) section 2 and was accepted by the release owner on 2026-12-26 with recovery by fix-forward or an owner-approved replacement version built under current production bindings. The release plan itself remains DRAFT/unapproved and production is not deployed.

1. Stop the rollout and notify the release owner.
2. Identify the last known-good production version ID:

   ```bash
   npx cf workers deployments list --worker learn-mcp-step-18-production
   ```

3. Deploy that version at 100%:

   ```bash
   npx cf workers deployments create --worker learn-mcp-step-18-production \
     --strategy percentage \
     --versions '[{"version_id":"<previous-good-version-id>","percentage":100}]'
   ```

   Use the Cloudflare Dashboard's Workers versions/deployments rollback UI as an alternative. The installed Wrangler 4.171.1 also supports:

   ```bash
   npx wrangler rollback <version-id> --name learn-mcp-step-18-production -m "<reason>"
   ```

   Confirm the command targets the production Worker and not the development configuration. Record the reason separately because `cf workers deployments create` does not accept `--message`.

4. Check database compatibility. A Worker rollback does not roll back Neon or D1. If a migration is not backward-compatible, roll back code only if the old version can still serve; otherwise fix forward or restore from the documented backup plan. Never run destructive SQL without owner approval.
5. Check secrets. A secret changed after the old version was deployed can block rollback. Never bypass deployment checks or use any force option; stop, record the exact error, and use a supported recovery path (a replacement version built under the current bindings with owner approval, or fix forward).
6. Verify `/mcp` sign-in and one read-only tool against production. Watch logs and traces for recovery and confirm the error spike stops.
7. Record the incident time, version IDs, cause, rollback command/result, and follow-up in `VERIFICATION.md`, `NOTES.md`, and `REVIEW.md` findings if it was a release defect.

## Practice rollback on staging

**Status (2026-12-22): `PASS` (staging only).**

The release owner approved the staging-only replacement-version recovery drill for Steps 1-4 (approval recorded in `VERIFICATION.md` section 8; owner `Mahnoor Ansari`, approval message received `2026-12-21T17:55Z UTC`). The approved drill was:

1. Add the replacement version at 0% while v4 stays at 100%.
2. Test the replacement through `Cloudflare-Workers-Version-Overrides` and prove the actual serving version in Workers Logs.
3. Promote the replacement to 100% and verify a fresh OAuth sign-in plus read-only tool call.
4. Restore v4 to 100% through the normal supported deployment process and verify again.

No bypass, secret change, schema/migration change, or cloud configuration change was approved; normal staging auth/OAuth rows created by the drill account were expected and are recorded in `VERIFICATION.md` section 8. All four steps completed and passed; see the replacement-version drill below for exact evidence.

### Error 10220 limitation

Normal rollback to the original staging v3 version `b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d` is rejected by Cloudflare with error `10220` because `ENTERPRISE_APP_DATABASE_URL` changed after v3 was deployed. The replacement-version drill does **not** remove this limitation and did not bypass deployment checks.

Cloudflare rejected the old version because its recorded bindings no longer match the current environment. The supported recovery path in this repository was to upload a replacement version containing the exact approved v3 executable code with the current v4 bindings/secrets inherited. If a direct rollback to an older version is blocked for the same reason, do not force or bypass the check; either use a replacement version built under the current bindings (with owner approval) or fix forward. For production, plan secret rotation and rollback-target compatibility before rollout so this limitation does not strand the release. For the first production release there is no prior version to roll back to; the owner accepted on 2026-12-26 that recovery is fix-forward or an owner-approved replacement version built under current production bindings (see [`RELEASE_PLAN.md`](RELEASE_PLAN.md) section 2).

## Staging replacement-version recovery drill (PASS)

**Approval status:** `APPROVED TO RUN`; **execution status:** `PASS` (staging only). The owner approved the replacement-version recovery drill as a staging-only substitute for the blocked direct v3 rollback. Full evidence is in `VERIFICATION.md` section 8 and `RELEASE_CHECKLIST.md` section 6.

### Replacement version composition

- Replacement version ID: `b9a13168-0485-42cf-b9e5-a5a529e21a6d`
- Tag: `restore-approved-v3-code`
- Executable modules: 13/13 match v3 version `b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d`
- Bindings: 12/12 match v4 version `773ae18b-865a-4604-aa77-5c841565883a`.
- Secret bindings: 3/3 inherited `secret_text` bindings (`BETTER_AUTH_SECRET`, `ENTERPRISE_APP_DATABASE_URL`, `MCP_CONFIRMATION_SECRET`); values are never printed.
- Compatibility date: `2026-12-17`.

### Step 0 - read-only baseline

Record the baseline before any live action:

```powershell
git rev-parse --short HEAD
git status --short --untracked-files=no
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
npx cf workers versions get b9a13168-0485-42cf-b9e5-a5a529e21a6d --worker learn-mcp-step-18-staging -q
```

Expected: clean tracked tree; latest deployment has only v4 `773ae18b-865a-4604-aa77-5c841565883a` at 100%; replacement version exists in version history but is in no deployment; 13/13 modules match v3, 12/12 bindings match v4, and 3 inherited `secret_text` bindings are present (do not print values).

Executed baseline `2026-12-21T18:04:31Z UTC`: HEAD `ea855c2`, tracked tree clean, latest deployment `d7239c77-3523-483b-9b09-757aa3ccbb3f` showed v4 `773ae18b-865a-4604-aa77-5c841565883a`:100. `versions get b9a13168-0485-42cf-b9e5-a5a529e21a6d --worker learn-mcp-step-18-staging -q` exited 0: version number 5, tag `restore-approved-v3-code`, compatibility date `2026-12-17`, 12 bindings, 3 `secret_text` bindings; replacement was in no deployment.

### Step 1 - add replacement at 0% while v4 stays at 100%

```powershell
npx cf workers deployments create --worker learn-mcp-step-18-staging `
  --strategy percentage `
  --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100},{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":0}]'
```

Record the returned deployment ID and verify the deployment configuration:

```powershell
npx cf workers deployments get <NEW_DEPLOYMENT_ID> --worker learn-mcp-step-18-staging -q
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
```

Expected: latest deployment shows v4 at `100` and replacement at `0`; percentages sum to 100. Executed `2026-12-21T18:05:04Z-18:05:13Z UTC` (exit 0): deployment `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` created `2026-12-21T18:05:12.656215Z`, source `cf_cli`, strategy `percentage`; `deployments get` and `deployments list` showed v4 `773ae18b-865a-4604-aa77-5c841565883a`:100 and replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d`:0. **Step 1 complete.**

### Step 2 - test the replacement through version overrides (PASS)

Executed `2026-12-22T05:18:37Z-05:19:10Z UTC`. **Owner-approved method amendment:** the original plan proposed using MCP Inspector for Step 2, but MCP Inspector was rejected by the Worker's OAuth redirect-URI allowlist with `invalid_redirect_uri` because its callback is not an allowlisted redirect URI. The owner approved using a temporary custom-header OAuth+MCP client outside the repository instead. That client registered a public OAuth client whose `redirect_uris` contains only the allowlisted Claude callback `https://claude.ai/api/mcp/auth_callback`, intercepted the authorize redirect client-side with manual redirect handling (reading `code` and `state` from `Location` without contacting `claude.ai`), and exchanged the code at the token endpoint with the same redirect URI. Step 2 created the throwaway staging admin test account through normal sign-up, sign-in, and consent; Steps 3 and 4 reused the same account without new registration, sign-up, or consent (credentials, authorization codes/state, tokens, and auth headers not printed). Staging side effects: normal auth/OAuth rows in staging D1 (verified read-only) and expected best-effort `audit_log` writes in staging Neon (not directly queried); no production data or schema/migrations were changed, and details are in `VERIFICATION.md` section 8. The client called `list_my_companies` on `POST https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp` with:

```text
Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging="b9a13168-0485-42cf-b9e5-a5a529e21a6d"
```

on every request. The tool call returned HTTP 200/success (role `admin`, tier `shared`); `cf-ray: a6dcab2c6d6af9e7-MCT`. Workers Logs matched the ray, `$workers.scriptName = learn-mcp-step-18-staging`, `$workers.scriptVersion.id = b9a13168-0485-42cf-b9e5-a5a529e21a6d`, outcome `ok`, path `/mcp`, status 200, `mcp-method = tools/call`; all 10/10 targeted OAuth/MCP/request rays matched the replacement and no ignored-override retry occurred. Deployment stayed `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` (v4 100%, replacement 0%). A normal no-override `GET /` at `2026-12-22T05:19:10Z` (`cf-ray: a6dcab8a0c81f9cd-MCT`) logged on v4 `773ae18b-865a-4604-aa77-5c841565883a`. **Step 2 complete.**

Reference probe command:

```powershell
curl.exe -i "https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/" `
  -H 'Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging=\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\"'
```

Verify the actual serving version in Workers Logs/Observability for each test request (`$workers.scriptName = "learn-mcp-step-18-staging"` and `$workers.scriptVersion.id = "b9a13168-0485-42cf-b9e5-a5a529e21a6d"`), correlating by `$metadata.rayId`, request ID, timestamp, and outcome. Logs can take 15-60 seconds to ingest. An HTTP success without the matching version ID is not a pass.

### Step 3 - promote the replacement to 100% (PASS)

Executed `2026-12-22T05:22:07Z-05:23:34Z UTC` after successful Step 2.

```powershell
npx cf workers deployments create --worker learn-mcp-step-18-staging `
  --strategy percentage `
  --versions '[{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":100}]'
```

Record the returned deployment ID, verify the percentages, then repeat `/mcp` OAuth sign-in plus one read-only tool and confirm Workers Logs show `$workers.scriptVersion.id = "b9a13168-0485-42cf-b9e5-a5a529e21a6d"`:

```powershell
npx cf workers deployments get <PROMOTION_DEPLOYMENT_ID> --worker learn-mcp-step-18-staging -q
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
```

Expected: latest deployment shows replacement at `100` serving normal traffic (v4 absent). Executed evidence: deployment `3fe70369-c429-4ad2-b959-84b164eaa926` created `2026-12-22T05:22:14.101126Z`, source `cf_cli`, strategy `percentage`; `deployments get` and `deployments list` confirmed only replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d`:100. Fresh no-override OAuth sign-in at `2026-12-22T05:23:02Z-05:23:10Z` and one read-only `list_my_companies` call at `2026-12-22T05:23:14.241Z` returned HTTP 200/success (role `admin`, tier `shared`); tool-call `cf-ray: a6dcb1814873f9ef-MCT`. Workers Logs matched the ray, replacement version, outcome `ok`, path `/mcp`, status 200, `mcp-method = tools/call`; all 5/5 OAuth/MCP rays matched the replacement. **Step 3 complete.**

### Step 4 - restore v4 to 100% (PASS)

Executed `2026-12-22T05:23:49Z-05:24:51Z UTC` after successful Step 3.

```powershell
npx cf workers deployments create --worker learn-mcp-step-18-staging `
  --strategy percentage `
  --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100}]'
```

Record the returned deployment ID, verify the percentages, repeat `/mcp` OAuth sign-in plus one read-only tool, and confirm Workers Logs show `$workers.scriptVersion.id = "773ae18b-865a-4604-aa77-5c841565883a"`:

```powershell
npx cf workers deployments get <RESTORE_DEPLOYMENT_ID> --worker learn-mcp-step-18-staging -q
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
```

Expected: latest deployment shows v4 at `100`, replacement absent, and `/mcp` served by v4. This is a normal supported deployment, not the blocked old-version rollback; no secrets change because the replacement and v4 share current staging bindings. Executed evidence: deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` created `2026-12-22T05:23:56.986061Z`, source `cf_cli`, strategy `percentage`; `deployments get` and `deployments list` confirmed only v4 `773ae18b-865a-4604-aa77-5c841565883a`:100 (replacement absent). Fresh no-override OAuth sign-in at `2026-12-22T05:24:25Z-05:24:30Z` and one read-only `list_my_companies` call at `2026-12-22T05:24:34.159Z` returned HTTP 200/success (role `admin`, tier `shared`); tool-call `cf-ray: a6dcb374aba5f9ee-MCT`. Workers Logs matched the ray, v4 version, outcome `ok`, path `/mcp`, status 200, `mcp-method = tools/call`; all 5/5 OAuth/MCP rays matched v4. Final state checked `2026-12-22T05:25:01Z UTC`: HEAD `ea855c2`, tracked tree clean, latest deployment `93050b33-fb42-443d-95dc-2737f8f38bf7`. **Step 4 complete; drill PASS.**

## Generic staging practice-drill template (not executed for current staging state)

The current staging drill is the replacement-version recovery drill above. This template remains available for a future staging drill once a previous version exists that can be restored normally:

1. Confirm staging is reachable and record its current version IDs:

   ```bash
   npx cf workers deployments list --worker learn-mcp-step-18-staging
   npx cf workers versions list --worker learn-mcp-step-18-staging
   ```

   Record the version currently serving traffic as `<PREVIOUS_VERSION_ID>`.

2. Choose a different, known-good staging version as `<DRILL_VERSION_ID>`. If none exists, upload the current build as a harmless drill version and record the returned ID:

   ```bash
   npx cf workers versions create --mode staging \
     --worker learn-mcp-step-18-staging \
     --tag rollback-drill --message "staging rollback drill" \
     --secrets-file <staging-secrets-file>
   ```

3. Send 100% of staging traffic to the drill version:

   ```bash
   npx cf workers deployments create --worker learn-mcp-step-18-staging \
     --strategy percentage \
     --versions '[{"version_id":"<DRILL_VERSION_ID>","percentage":100}]'
   ```

   Verify `/mcp` sign-in and one read-only tool.

4. Roll staging back to `<PREVIOUS_VERSION_ID>` at 100%:

   ```bash
   npx cf workers deployments create --worker learn-mcp-step-18-staging \
     --strategy percentage \
     --versions '[{"version_id":"<PREVIOUS_VERSION_ID>","percentage":100}]'
   ```

   The installed Wrangler also supports:

   ```bash
   npx wrangler rollback <PREVIOUS_VERSION_ID> --name learn-mcp-step-18-staging -m "staging rollback drill"
   ```

   Confirm it targets the staging Worker and not the development configuration.

5. Confirm `npx cf workers deployments list --worker learn-mcp-step-18-staging` shows the previous version serving traffic, and verify `/mcp` sign-in and one read-only tool again.
6. Record the practice rollback (date, version IDs, exact commands, result, duration) in `VERIFICATION.md` and `NOTES.md`.
7. Only after a production rollout exists, rehearse the rollback command path against the real production version IDs in a dry run/review; never execute a production rollback as a drill.
