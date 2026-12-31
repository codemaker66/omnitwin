/**
 * The file a room's picture is saved under (surveyed-room-lab.mjs).
 *
 * A typed "3" can be a wall's own id, while the number 3 is the fourth wall ("walls" asks for each wall by
 * its index), so an index says that it is one.
 *
 * @param {string} profile
 * @param {string | number} pose A pose as typed, or a wall's index in the record.
 * @returns {string}
 */
export function roomCaptureName(profile, pose) {
  return typeof pose === "number" ? `${profile}-wall-index-${pose}.png` : `${profile}-${pose}.png`;
}
