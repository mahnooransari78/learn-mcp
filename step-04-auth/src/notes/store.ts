import { type Identity, userPrefix } from "../tenant";
import { NOTE_ID_PATTERN, type NoteCategory } from "./schemas";

export interface NoteSummary {
  id: string;
  account: string;
  category: NoteCategory;
  createdAt: string;
}

export interface Note extends NoteSummary {
  text: string;
}

export interface NewNote {
  account: string;
  text: string;
  category: NoteCategory;
}

export interface NoteListing {
  notes: NoteSummary[];
  // false when the namespace holds more notes than one KV list page returns.
  complete: boolean;
}

// KV returns at most 1000 keys per list call. One page is plenty for a notes demo;
// business data moves to Postgres in step 5.
const LIST_PAGE_SIZE = 1000;

// The store holds a KVNamespace binding and the caller's identity, and nothing else. It keeps
// no notes of its own: every read and write goes to KV, so any copy of the Worker sees the
// same data. (It is created per request, inside createServer(), like the McpServer itself.)
//
// Every key starts with the company and the user: org:<orgId>:user:<userId>:note:<id>.
// The store can only build keys under THAT prefix, so a note id belonging to another user or
// another company simply is not found. The prefix comes from the verified identity, never
// from tool input.
export class NoteStore {
  private readonly kv: KVNamespace;
  private readonly prefix: string;

  constructor(kv: KVNamespace, identity: Pick<Identity, "orgId" | "userId">) {
    this.kv = kv;
    this.prefix = `${userPrefix(identity)}note:`;
  }

  private keyFor(id: string): string {
    return `${this.prefix}${id}`;
  }

  async create(input: NewNote): Promise<Note> {
    const note: Note = {
      id: `note_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
      account: input.account,
      category: input.category,
      createdAt: new Date().toISOString(),
      text: input.text,
    };
    // The summary fields are also stored as KV metadata (limit: 1024 bytes), so
    // list() can return them without reading every note's value.
    const metadata: NoteSummary = {
      id: note.id,
      account: note.account,
      category: note.category,
      createdAt: note.createdAt,
    };
    await this.kv.put(this.keyFor(note.id), JSON.stringify(note), { metadata });
    return note;
  }

  async get(id: string): Promise<Note | null> {
    // An id that is not exactly the shape we generate is "not found", and never becomes
    // part of a key: a ":" in it could otherwise point outside this user's prefix.
    if (!NOTE_ID_PATTERN.test(id)) return null;
    return this.kv.get<Note>(this.keyFor(id), "json");
  }

  // Returns true if a note existed and was deleted. KV's own delete() says nothing
  // about whether the key existed, so we look first.
  async delete(id: string): Promise<boolean> {
    const existing = await this.get(id);
    if (!existing) return false;
    await this.kv.delete(this.keyFor(id));
    return true;
  }

  async list(): Promise<NoteListing> {
    const page = await this.kv.list<NoteSummary>({ prefix: this.prefix, limit: LIST_PAGE_SIZE });
    const notes: NoteSummary[] = [];
    for (const key of page.keys) {
      if (key.metadata) notes.push(key.metadata);
    }
    return { notes, complete: page.list_complete };
  }
}
