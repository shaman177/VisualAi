/**
 * Parametric dimensions for the Fanel Mikser stainless-steel hopper mixer.
 * Unit convention: 1 Three.js unit = 1 meter, normalized so frameOuterWidth = 1.000.
 * Coordinate system: origin (0, 0, 0) on the floor directly beneath frame center.
 *   +X: right (hopper / rightPumpUnit / controlSwitchBox)
 *   +Y: up (0 = floor)
 *   +Z: front (controlSwitchBox / rightPumpUnit louvers / upper discharge outlet)
 *
 * All values are derived from orthographic CAD views (fanel_mikser_005.png, fanel_mikser_006.png)
 * and verified against studio renders (large.png .. large (5).png).
 */
export const DIMS = {
  // Primary frame envelope
  frameWidth: 1.0,
  frameDepth: 0.6774,
  frameTopHeight: 0.7997,
  footHeight: 0.012,
  get totalHeight() {
    return this.frameTopHeight + this.footHeight; // 0.8117
  },
  tube: 0.0303,

  // Leveling feet
  footRadius: 0.0145,
  footStemRadius: 0.006,
  footStemHeight: 0.005,

  // Bottom perimeter and cross-bars
  bottomClearanceBelowRail: 0.0382,
  get bottomRailBottomY() {
    return this.footHeight + this.bottomClearanceBelowRail; // 0.0532
  },
  get bottomRailCenterY() {
    return this.bottomRailBottomY + this.tube * 0.5; // 0.06835
  },
  get bottomRailTopY() {
    return this.bottomRailBottomY + this.tube; // 0.0835
  },

  // Base cross-bar positions
  leftOuterCrossBarX: -0.43,
  leftInnerCrossBarX: -0.205,
  rightInnerCrossBarX: 0.258,
  rightRearCrossBarZ: -0.04,

  // Upper frame rails & front-left gusset plate
  topRailHeight: 0.0355,
  trayWallHeight: 0.0316,
  trayFloorDepth: 0.025,
  trayOuterWidth: 1.0606, // overhangs 1 tube width on -X and +X
  get trayOuterDepth() {
    return this.frameDepth; // flush front and back
  },
  get trayTopY() {
    return this.totalHeight; // 0.8147
  },
  get trayBottomY() {
    return this.trayTopY - this.trayWallHeight; // 0.7831
  },
  get trayFloorY() {
    return this.trayTopY - this.trayFloorDepth; // 0.7897
  },
  get topRailCenterY() {
    return this.trayBottomY - this.topRailHeight * 0.5;
  },
  get topRailBottomY() {
    return this.trayBottomY - this.topRailHeight;
  },
  trayWallThickness: 0.014,
  leftGussetWidth: 0.098,
  leftGussetHeight: 0.04,
  leftGussetThickness: 0.006,

  // Inverted conical hopper
  hopperCenterX: 0.1924,
  hopperCenterZ: 0.0,
  hopperRadius: 0.2338,
  hopperWallThickness: 0.004,
  hopperCollarBottomY: 0.663, // visible collar bottom where cone begins
  hopperOutletY: 0.305, // cone apex / bottom flange
  hopperOutletRadius: 0.0276,

  // Horizontal manifold & vertical discharge pipe centerlines
  manifoldCenterY: 0.175,
  manifoldCenterZ: 0.0,
  manifoldPipeRadius: 0.0178,
  venturiNeckRadius: 0.0128,
  verticalPipeX: -0.1422,
  verticalPipeRadius: 0.0191,
  upperReturnPipeY: 0.684,
  upperReturnFrontZ: 0.294,

  // Tri-clamp / flange dimensions
  ferruleRadius: 0.0265,
  ferruleThickness: 0.007,
  clampRingRadius: 0.031,
  clampRingWidth: 0.012,
  gasketRadius: 0.025,
  gasketThickness: 0.004,

  // Left Pump Unit (motor axis along X, volute on +X)
  leftPump: {
    shroudMinX: -0.446,
    shroudMaxX: -0.194,
    shroudDepth: 0.185,
    shroudBottomY: 0.107,
    shroudTopY: 0.2969,
    riserHeight: 0.0369,
    plateThickness: 0.008,
    voluteCenterX: -0.1422,
    voluteRadius: 0.062,
    voluteDepthX: 0.044,
    louverCount: 6,
  },

  // Right Pump Unit (motor axis along Z, louvers on +Z front, volute on -Z rear)
  rightPump: {
    shroudMinX: 0.305,
    shroudMaxX: 0.4697,
    shroudFrontZ: 0.302,
    shroudLengthZ: 0.238,
    shroudBottomY: 0.0927,
    shroudTopY: 0.2706,
    standoffHeight: 0.0092,
    plateThickness: 0.007,
    plateMarginX: 0.022,
    voluteCenterZ: -0.016,
    voluteRadius: 0.072,
    voluteLengthZ: 0.145,
    louverCount: 5,
  },

  // Control Switch Box (front face of front-right leg)
  controlBox: {
    width: 0.0751,
    height: 0.1357,
    depth: 0.022,
    centerX: 0.4315,
    topY: 0.782,
  },
} as const;

export type SubAssemblyName =
  | "tubularFrame"
  | "hopperAndTray"
  | "leftPumpUnit"
  | "rightPumpUnit"
  | "sanitaryPiping"
  | "controlSwitchBox";

export const EXPLODE_OFFSETS: Record<SubAssemblyName, [number, number, number]> = {
  tubularFrame: [0, -0.35, 0],
  hopperAndTray: [0, 0.45, 0],
  leftPumpUnit: [-0.45, 0, 0],
  rightPumpUnit: [0.45, 0, 0],
  sanitaryPiping: [0, 0.12, 0.35],
  controlSwitchBox: [0.3, 0.25, 0.35],
};
