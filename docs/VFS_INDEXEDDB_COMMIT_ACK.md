# VFS IndexedDB Commit Acknowledgement

**Status:** isolated API prototype. No current VFS caller uses the strict commit path yet.

## Problem

The ordinary VFS write API updates the in-memory file map, marks the path dirty, and schedules a delayed save. The ordinary save path catches IndexedDB errors and restores dirty paths but resolves its promise. In addition, the standard IndexedDB batch writer may fall back to the in-memory store if transaction creation throws. Consequently, a true return from VFS.write() is an accepted in-memory mutation, not proof of an IndexedDB transaction commit.

## Change

- Add VFS_IDB.commitManyToIndexedDB(), which never falls back to memStore and resolves only after the readwrite transaction's complete event.
- Add VFS_IDB.readCommittedFromIndexedDB(), which reads strictly from IndexedDB and never consults memStore.
- Add VFS.commitPathsToIndexedDB(paths), which serializes with the existing VFS save queue, acquires path locks in deterministic order, snapshots current records, commits them, reads them back from IndexedDB, and compares path/content/modified fields.
- Dirty flags are removed only after the transaction completes and every read-back verifies. On any failure, paths that still exist in the VFS remain dirty and the caller receives a rejection.
- The ordinary write/save API remains unchanged for existing callers.

## Verification

Run:

    npm run test:vfs-commit:logic
    npm run test:vfs-commit:browser
    npm run lint
    npm run build

The real Chromium test exercises IndexedDB transaction completion, strict failure when IndexedDB is unavailable, transaction setup failure, read-back mismatch, binary data, and a concurrent same-path write queued behind an in-flight commit.

## Limits

An IndexedDB transaction complete event plus successful read-back confirms that the browser's IndexedDB object store accepted the record. It is not a physical-disk fsync guarantee and does not prevent browser storage eviction. navigator.storage.persist() is a separate permission/retention mechanism and is not requested by this prototype. No existing tool or memory compaction path is switched to strict commits until this experiment passes and a follow-on integration explicitly opts in.
