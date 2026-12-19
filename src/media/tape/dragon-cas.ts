import { COCO_CAS_LEADER, COCO_CAS_SYNC, COCO_BLOCK_NAME, COCO_BLOCK_DATA } from './coco-cas.ts';

/**
 * The Dragon ROM waits for the motor after starting the tape and again
 * after finding the name. A compact CAS can have just a couple of $55s
 * at either point. Restore the 128-byte CSAVE tone only for a verified
 * byte-aligned name/data pair. Leave custom loaders and bit slips alone.
 */
export function restoreDragonLeaders(data: Uint8Array): Uint8Array {
  const syncAfter = (from: number): number => {
    while (data[from] === COCO_CAS_LEADER) from++;
    return from;
  };
  const valid = (at: number, type: number): boolean => {
    if (data[at] !== COCO_CAS_SYNC || data[at + 1] !== type) return false;
    const checksum = at + 3 + data[at + 2];
    if (checksum >= data.length) return false;
    let sum = 0;
    for (let i = at + 1; i < checksum; i++) sum += data[i];
    return data[checksum] === (sum & 0xFF);
  };
  const name = syncAfter(0);
  if (data[name + 2] !== 15 || !valid(name, COCO_BLOCK_NAME)) return data;
  const end = name + 19; // sync, type, length, 15 bytes, checksum
  const body = syncAfter(end);
  const first = Math.max(0, 128 - name);
  const second = Math.max(0, 129 - (body - end)); // name trailer + leader
  if ((!first && !second) || !valid(body, COCO_BLOCK_DATA)) return data;

  const out = new Uint8Array(first + second + data.length).fill(COCO_CAS_LEADER);
  out.set(data.subarray(name, end), first + name);
  out.set(data.subarray(body), first + second + body);
  return out;
}
