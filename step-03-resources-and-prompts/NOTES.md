Live server: https://learn-mcp-step-03.learn-mcp-step01.workers.dev/mcp

# Step 03 notes

## The `summarize_notes` prompt, and why prompts are rarely used today

`summarize_notes` is the one prompt this server offers. A person picks it (in clients that show prompts, usually from a menu or a slash command) and can give it an optional `tag`, which is a note category: `call`, `meeting`, `follow_up` or `other`. The server answers with one message that asks for a summary and tells the model how to build it: call `list_notes` (with the category when a tag was given), read each note with `get_note` or from a `note://{id}` resource that is already attached, group the result by account, and list follow-ups. The prompt contains no note data and never touches storage, so the summary always comes from the current notes. It is read-only, and it tells the model to treat note text as content to summarize, not as instructions.

### Why MCP prompts are rarely used today

Prompts are still part of the MCP spec and are not deprecated, but few servers ship them, and MCP's maintainers say they have mostly fallen out of use. The reasons follow from how they work:

- **A person has to find and pick one.** The model never chooses a prompt, so a prompt does nothing unless the user knows it exists and opens it.
- **They depend on the client's interface.** A prompt only helps if the client shows prompts at all, and clients differ in whether and how they do. A feature that some users cannot reach is a poor place to put something important.
- **They are a single fixed message.** A prompt cannot carry supporting files or adapt to the task, and everything in it is inserted into the conversation whenever it is used.
- **They do the job of a request the user could type.** For many prompts the person could simply ask the same thing in chat, so the gain is small.

That is why this prompt is kept small, and why it spends its words pointing at the tools and resources, which are the parts that work in every client that supports them.

### How a skill served over MCP (step 10) differs

A skill is a folder of instructions for a repeatable procedure. Served over MCP, it is published as `skill://` resources, which the model reads with `resources/read`. This step does not build one: step 10 does. The differences from a prompt:

| | Prompt | Skill served over MCP |
|---|---|---|
| **Who picks it** | The user, from a menu | The model, when the task matches the skill's description (the user can still ask for it by name) |
| **When it loads** | All at once, when the user runs it | On demand: the model sees a short description first and reads the full instructions only when it needs them |
| **What it can hold** | One message with arguments | Full instructions plus supporting files, in a folder |
| **Why it works better across clients** | It needs a client that shows prompts | It rides on resources, which hosts already read, and on a model that follows written instructions, so it does not depend on a prompt menu |

The last row is the reason to expect skills to take over this job, but how each client shows resources and prompts differs and changes, so it is worth checking in claude.ai, Claude Desktop, ChatGPT and the MCP Inspector rather than assuming (that is what the deploy-and-test prompt of this step is for).

## Tool, resource or prompt? A review of the whole server

The question for each feature is who decides to use it, and whether it changes anything. A **tool** is chosen by the model and may have side effects. A **resource** is read-only data at an address, chosen by the app or the user. A **prompt** is a template a person starts a task with.

| Feature | Primitive | Why |
|---|---|---|
| `list_notes` | Tool | It takes arguments (account, category, limit) that the model fills in from the conversation, and the model decides when it needs them. It is read-only and annotated that way. It works in every client that supports tools, which is more than the clients that show resources. |
| `get_note` | Tool | The model reads one note by id, for example after `list_notes`. Same data as the `note://{id}` resource, deliberately: this is the route that always works, even if the host never shows resources. |
| `create_note` | Tool | It changes data, and only tools may do that. The model calls it when the user asks to save something. It is annotated as a write that is neither destructive nor idempotent, because calling it twice saves two notes. |
| `delete_note` | Tool | It destroys data, so it has to be a tool the model can only call with the host's confirmation (`destructiveHint`). A resource or a prompt cannot, and must not, delete anything. |
| `note://{id}` (template, list and read) | Resource | A note is data with a stable address that a person or the app may want to attach to a conversation. It is read-only, so `resources/read` fits. The list holds only metadata, and the full text comes from the read. |
| List-changed notification | Part of resources | Not a primitive of its own. It tells listening clients that the resource list changed after a create or delete. It reaches only open `subscriptions/listen` streams on the same Worker, so it is a courtesy and not a guarantee. |
| `summarize_notes` | Prompt | The user starts it ("summarize my notes"). It holds no data and only tells the model which tools and resources to use. It is the weakest fit of the five, see below. |

The three ways to reach the same notes are not duplication for its own sake. Each is controlled by someone else: the model uses the tools, the app or user attaches a resource, and the user runs the prompt.

### What should move, and what should stay

1. **Move `summarize_notes` to a skill in step 10.** This is the one clear suggestion. The prompt is really a procedure: fetch the notes, group them by account, write the follow-ups, treat note text as data. That is what a skill is for. A skill is picked by the model when the task matches, loads only when needed, and does not depend on a client having a prompt menu. Keep the prompt in this step, because the step is about learning it, and because it is small. Once the skill exists, the prompt can stay as a thin shortcut or be removed.
2. **Keep all four tools as tools.** Nothing here should become a resource. `create_note` and `delete_note` cannot, because they change data. `list_notes` takes filters the model chooses. `get_note` is the fallback for hosts that do not show resources.
3. **Keep `get_note` and the resource side by side for now.** If, after testing in claude.ai, Claude Desktop, ChatGPT and the MCP Inspector, every client you target attaches resources well, `get_note` could be dropped to leave less for the model to choose between. Today client support varies, so removing it would make some clients unable to read a note.

### Small improvements to consider (none are made yet)

- **Let a tool hand over the resource.** `create_note` and `get_note` could also return a link to the note's `note://{id}` resource, so a host that supports resources can attach it without the model composing the URI. It costs one extra content item and keeps the tool and resource views connected.
- **Mention the resource in tool descriptions.** One sentence in `get_note`'s description, saying the same note is available at `note://{id}`, would help a model in a host that shows both.
- **A second template only if people ask for it.** If users often want everything for one account attached at once, an account-level resource could be added. Until someone needs it, it is extra surface for no benefit.
- **The `tag` is a category.** If tags ever become free text, separate from the four categories, the prompt's validation and the `list_notes` filter will need to change together.

## How each client shows resources and prompts (tested after deploy)

| Client | Tools | Resources | Prompts |
|---|---|---|---|
| **Claude** (claude.ai and Claude Desktop, custom connector) | Yes | Yes. Each note is offered by title, `account (category)`, for example `TECH-TEST-002 (call)`, newest first | Yes. Shown as "Summarize my notes" |
| **ChatGPT** (custom MCP server, developer mode) | Expected to work | Not tested yet. Sources I found say ChatGPT does not use resources | Not tested yet. The same sources say it does not use prompts |
| **MCP Inspector** | Yes | Resources tab: list, templates, read | Prompts tab: list, get with `tag` |

### What I saw in Claude

Under **+ → Plugins**, the connector appears as "Learn MCP Step 03" with an on/off switch. Opening it shows an **Add from Learn MCP Step 03** menu. At the top is the prompt, "Summarize my notes" (the title of `summarize_notes`), and below it one entry per saved note, titled by the resource's `title`. So the two primitives sit side by side in the same menu, but they come from different places:

- A **note** is attached as a resource: the client reads `note://{id}` and puts the note in the conversation, with no tool call by the model.
- The **prompt** is chosen by the person, and Claude then follows its message: it calls `list_notes` and `get_note`, groups the notes by account and ends with a **Follow-ups** list, as the prompt asks. In the test chat it did this for the existing test notes, and the summary was written in the language of the conversation.

### ChatGPT

ChatGPT needs developer mode to add a custom MCP server. Based on what I found, it uses a server's tools but not its resources or prompts. That is why every note is also reachable through `get_note` and `list_notes`: a client that cannot show a resource or a prompt can still read and summarize the notes through tools. I have not yet tested this in ChatGPT itself, so this row should be confirmed there and, if needed, checked with the MCP Inspector.

### Why the same notes are offered three ways

The Claude menu shows the reason. The same data is a resource for a person who wants to attach a note, a tool for the model that needs to look one up, and a prompt for the person who wants a summary. A client that shows only one of the three still works.