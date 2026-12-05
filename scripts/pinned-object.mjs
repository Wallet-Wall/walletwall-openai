import { createHash } from "node:crypto";

/** The SHA-512 of the exact bytes, as lowercase hex: the content digest of every SHA-512 pin in upstream.json. */
export const sha512 = (bytes) => createHash("sha512").update(bytes).digest("hex");

/**
 * True only when a pinned upstream object matches both of its pins. `blob(path)` returns the Git object id that the
 * pinned commit's tree records for `path`: source provenance, naming which upstream object is meant. `read(path)`
 * returns that object's bytes, whose SHA-512 must equal the content pin. Each check covers what the other does not, so
 * neither replaces the other. Neither establishes authenticity, alone or together: both values come from this
 * repository's reviewed upstream.json.
 */
export function pinnedObjectMatches({ blob, read }, path, pin) {
  return blob(path) === pin.blob && sha512(read(path)) === pin.sha512;
}
