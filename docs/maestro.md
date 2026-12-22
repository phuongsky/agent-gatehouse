# Maestro

## State directory bridge (0.2.2, infrastructure only)

HACC can read a Maestro `state/active-session.md` snapshot, read-only. Set `HACC_MAESTRO_STATE_DIR` and `HACC_ALLOWED_MAESTRO_ROOTS`; the file is resolved with `realpath` (symlinks and the allowed roots) before the containment check and capped at 256 KB. The content is stored raw with status `unknown`; the file format is not parsed because it has not been verified against a real Maestro session.
