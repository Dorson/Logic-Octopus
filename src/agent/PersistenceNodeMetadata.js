/**
 * Binary persistence codec for graph metadata that controls safe MDL contraction.
 *
 * Format v5 stores this block between fp and the SDR payload. Version v4 did not
 * store these fields; callers must treat v4 nodes as metadata-incomplete.
 */

export function writeNodeMergeMetadata(packer, node) {
  const nodeModality = node?.modality;
  const sdrModality = node?.sdr?.modality;
  const modality = nodeModality ?? sdrModality ?? 0;
  const modalityNumber = Number(modality);
  const modalityValid = typeof modality === "number" &&
    Number.isInteger(modalityNumber) && modalityNumber >= 0 &&
    modalityNumber <= 0xffffffff;
  const modalityConsistent = nodeModality === undefined || nodeModality === null ||
    sdrModality === undefined || sdrModality === null || nodeModality === sdrModality;
  const flagsNumber = Number(node?.flags);
  const flagsValid = typeof node?.flags === "number" &&
    Number.isInteger(flagsNumber) && flagsNumber >= 0 &&
    flagsNumber <= 0xffffffff;
  const requiredFieldsPresent = flagsValid &&
    typeof node?.isCore === "boolean" &&
    (nodeModality !== undefined && nodeModality !== null ||
      sdrModality !== undefined && sdrModality !== null);
  const metadataComplete = node?.mergeMetadataComplete === true &&
    Array.isArray(node?.structuredVerbs) &&
    requiredFieldsPresent && modalityValid && modalityConsistent;
  const safeModality = modalityValid
    ? Math.trunc(modalityNumber) >>> 0
    : 0;

  packer.writeUint32(safeModality);
  packer.writeUint32((Number(node?.flags) || 0) >>> 0);
  packer.writeUint8(node?.isCore === true ? 1 : 0);
  packer.writeString(typeof node?.wordEquivalent === "string" ? node.wordEquivalent : "");
  packer.writeStringArray(Array.isArray(node?.structuredVerbs)
    ? node.structuredVerbs.map(value => String(value))
    : []);
  // Preserve fail-closed status through subsequent v5 export/import cycles.
  packer.writeUint8(metadataComplete ? 1 : 0);
}

export function readNodeMergeMetadata(unpacker, formatVersion) {
  if (formatVersion < 5) {
    // v4 omitted merge-safety metadata. This is deliberately fail-closed:
    // legacy-imported nodes remain readable but are excluded from MDL merges.
    return {
      modality: 0,
      flags: 0,
      isCore: false,
      wordEquivalent: undefined,
      structuredVerbs: [],
      mergeMetadataComplete: false,
    };
  }

  return {
    modality: unpacker.readUint32(),
    flags: unpacker.readUint32(),
    isCore: unpacker.readUint8() === 1,
    wordEquivalent: unpacker.readString() || undefined,
    structuredVerbs: unpacker.readStringArray(),
    mergeMetadataComplete: unpacker.readUint8() === 1,
  };
}

/**
 * Normalizes an IndexedDB-hydrated node and determines whether the record
 * contains enough merge metadata to participate in MDL contraction.
 *
 * Older DB records contain only the SDR bit array (not its modality) and may
 * predate persisted node flags/isCore. Such nodes stay readable but fail closed.
 */
export function normalizeHydratedNodeMetadata(node) {
  if (!node || typeof node !== "object") return node;

  const rawModality = node.modality;
  const modalityNumber = Number(rawModality);
  const modalityValid = typeof rawModality === "number" &&
    Number.isInteger(modalityNumber) && modalityNumber >= 0 &&
    modalityNumber <= 0xffffffff;
  const flagsNumber = Number(node.flags);
  const flagsValid = typeof node.flags === "number" &&
    Number.isInteger(flagsNumber) && flagsNumber >= 0 &&
    flagsNumber <= 0xffffffff;
  const requiredFieldsPresent = flagsValid &&
    typeof node.isCore === "boolean" &&
    modalityValid;
  const metadataComplete = node.mergeMetadataComplete === true &&
    Array.isArray(node.structuredVerbs) &&
    requiredFieldsPresent;

  node.modality = modalityValid ? modalityNumber : 0;
  if (node.sdr) node.sdr.modality = node.modality;
  node.flags = Number.isFinite(Number(node.flags)) ? Number(node.flags) >>> 0 : 0;
  node.isCore = node.isCore === true;
  node.structuredVerbs = Array.isArray(node.structuredVerbs)
    ? node.structuredVerbs.map(value => String(value))
    : [];
  node.mergeMetadataComplete = metadataComplete;

  return node;
}

// Backward-compatible descriptive alias for consumers that hydrate IndexedDB rows.
export const normalizeIndexedDBNodeMetadata = normalizeHydratedNodeMetadata;
