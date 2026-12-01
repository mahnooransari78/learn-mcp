# A badly designed tool next to a well-designed one

The model never reads the code. It picks a tool, and fills in its arguments, from only
three things: the **name**, the **description** and the **input schema**. This page
compares one deliberately bad tool with the notes toolset that Step 02 actually ships.

- Bad: [`src/examples/bad-note-tool.ts`](src/examples/bad-note-tool.ts). It is never registered, so it is never deployed.
- Good: [`src/tools/`](src/tools/) (`list_notes`, `get_note`, `create_note`, `delete_note`).

## Side by side

| | Bad: `notes` | Good: the four notes tools |
| --- | --- | --- |
| **Name** | `notes`: could mean read, write or anything | `list_notes`, `get_note`, `create_note`, `delete_note`: the verb is in the name |
| **Description** | None | Says what it does, what it returns, what it does not do, and which sibling tool to use instead |
| **Granularity** | One tool does list, get, add and remove, chosen by a text `action` | One tool per action, so one clear purpose each |
| **Input schema** | `action: string`, `data: any`: nothing is limited or explained | Required fields, length limits, a `category` enum, an `id` pattern, a `limit` of 1 to 50, and a description on every field |
| **Annotations** | None, so a host must assume any call might delete data | `readOnlyHint` on the read tools, `destructiveHint` on `delete_note` |
| **Output** | An unlabelled JSON string | A short text summary plus `structuredContent` matching an `outputSchema` |
| **Errors** | `throw new Error("bad action")` | A message that says what was wrong and which tool to call next |

## Why the good version is called correctly more often

1. **The right tool is easy to pick.** "Show me Ali's notes" matches `list_notes`. With
   `notes` the model must guess that `action: "list"` exists, and no text tells it so.
2. **The arguments are easy to get right.** An enum lists the valid categories, so the
   model cannot invent `"urgent"`. With `data: any` it has to guess the field names
   (`account`? `customer`? `title`?), and a wrong guess is only discovered after the call.
3. **Bad calls fail early, with a way forward.** An id that does not match
   `note_` plus 12 characters is rejected by the schema, and a missing note answers
   "use `list_notes` to see the ids that exist". The bad version either accepts nonsense
   or throws an error with no hint.
4. **The host can be safe without asking about everything.** Read tools are marked
   read-only, so hosts can run them without a prompt. Only `delete_note` is marked
   destructive, so that is the call that asks the person to confirm. The bad tool
   mixes both kinds, so a host has to treat every call as risky.
5. **Reads and writes are separate tools.** Anthropic's connector review also requires
   this: documenting "safe versus unsafe" inside one tool's description is not enough.

## What the bad tool would cost Stockroom

A wrong call in front of a customer's staff is the failure Stockroom wants to avoid.
With `notes`, "tidy up the old notes" could reasonably become a `remove` call with no
confirmation step, because nothing tells the host or the model that it deletes data.
