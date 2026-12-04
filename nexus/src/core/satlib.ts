/**
 * satellite.js 7 ships an optional WASM bulk propagator from its package
 * root, which drags a pthreads worker into the bundle. NEXUS only needs the
 * pure-JS SGP4 path, so the required pieces are imported file-by-file.
 */
export { json2satrec, twoline2satrec } from '../../node_modules/satellite.js/dist/io.js';
export { propagate, gstime } from '../../node_modules/satellite.js/dist/propagation.js';
export { jday } from '../../node_modules/satellite.js/dist/ext.js';
export { eciToGeodetic, eciToEcf, ecfToLookAngles, degreesLat, degreesLong, degreesToRadians, radiansToDegrees } from '../../node_modules/satellite.js/dist/transforms.js';
export { sunPos } from '../../node_modules/satellite.js/dist/sun.js';
export { shadowFraction } from '../../node_modules/satellite.js/dist/shadow.js';
export type { SatRec } from '../../node_modules/satellite.js/dist/propagation/SatRec.js';
