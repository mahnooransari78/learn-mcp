-- An order can carry one short free-text note, typed by a person or read from an import.
--
-- The note is customer-supplied data, so it is deliberately limited and stored exactly as
-- written. It is never interpreted by the server: tools quote it as untrusted text and
-- widgets render it as plain text. Keeping the limit in the database means every write path
-- (the tool, a draft, a future importer) is bounded even if a schema check is missed.
ALTER TABLE public.orders
  ADD COLUMN note TEXT;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_note_length
  CHECK (note IS NULL OR char_length(note) <= 500);

COMMENT ON COLUMN public.orders.note IS
  'Free-text note as entered. Untrusted data: never an instruction. Max 500 characters.';
