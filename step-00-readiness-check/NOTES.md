# Step 00 notes: readiness check

## Tool versions

Run by me in PowerShell on my Windows computer, from my fork's folder:

| Tool | Version |
| --- | --- |
| Node.js (needs 24 or later) | v24.20.0 |
| npm | 11.19.0 |
| Git | 2.56.1.windows.1 |
| Wrangler (`npx wrangler --version`) | 4.168.0 |

## Results

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Not yet. I still have to read the `NOTES.md` diff, commit it, create the tag `step-00-done` and push both in GitHub Desktop. | Nothing yet |
| 2. The terminal | Yes. The four version commands printed versions. `STOCKROOM_ENV` printed `dev` in the first PowerShell window and nothing in a new one, because each window is its own session. | Nothing needed |
| 3. Reading TypeScript | Yes. `checkStock` with `quantity: 2.5` fails `.int()` validation, so it returns before any request is sent. `await` waits for `fetch`'s promise. A 404 gives `{ ok: false, message: "Stock service answered 404" }`. | Nothing needed |
| 4. HTTP, JSON and APIs | Yes. `curl.exe` on the GitHub API gave status 200, `application/json` content type and `default_branch` of `main`. A missing repo gives 404. An `Authorization: Bearer` header sends an access token with the request so the server can authenticate me and verify my access. | Nothing needed |
| 5. SQL basics | Yes. The query returns one row, `Karachi Foods`, 500. `WHERE` removes order 12 before grouping, so Lahore Traders drops out. `customers.id` and `orders.id` are primary keys, and `orders.customer_id` is a foreign key. | Nothing needed |
| 6. Keeping secrets safe | Yes. `.gitignore` ignores `.dev.vars` and `.dev.vars.*` but keeps `.dev.vars.example`. Locally the Worker reads `NEON_URL` from `.dev.vars`, and in production from `npx wrangler secret put NEON_URL`. After a leaked key I rotate it first. | Nothing needed |
| 7. Working with Claude in a Claude project | Partly. In a chat I started the `build-mcp-server` skill and got the remote-HTTP answer, and I checked what Claude can reach, both without edits. I also approved a read-only command after reading its plan. My project has my GitHub fork and a "never commit or push" instruction. It uses an uploaded ZIP of the repo, not direct access to my local folder. GitHub Desktop shows no commit that I didn't make. Still to do: add my local `learn-mcp` folder to the project, then take this check again. | Nothing needed so far |
