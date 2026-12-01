import type { NoteCategory } from "./schemas";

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

const KEY_PREFIX = "note:";
// KV returns at most 1000 keys per list call. One page is plenty for a notes demo;
// business data moves to Postgres in step 5.
const LIST_PAGE_SIZE = 1000;

function keyFor(id: string): string {
  return `${KEY_PREFIX}${id}`;
}

// The store holds a KVNamespace binding and nothing else. It keeps no notes of its own:
// every read and write goes to KV, so any copy of the Worker sees the same data.
// (It is created per request, inside createServer(), like the McpServer itself.)
export class NoteStore {
  private readonly kv: KVNamespace;

  constructor(kv: KVNamespace) {
    this.kv = kv;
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
    await this.kv.put(keyFor(note.id), JSON.stringify(note), { metadata });
    return note;
  }

  async get(id: string): Promise<Note | null> {
    return this.kv.get<Note>(keyFor(id), "json");
  }

  // Returns true if a note existed and was deleted. KV's own delete() says nothing
  // about whether the key existed, so we look first.
  async delete(id: string): Promise<boolean> {
    const existing = await this.get(id);
    if (!existing) return false;
    await this.kv.delete(keyFor(id));
    return true;
  }

  async list(): Promise<NoteListing> {
    const page = await this.kv.list<NoteSummary>({ prefix: KEY_PREFIX, limit: LIST_PAGE_SIZE });
    const notes: NoteSummary[] = [];
    for (const key of page.keys) {
      if (key.metadata) notes.push(key.metadata);
    }
    return { notes, complete: page.list_complete };
  }
}
