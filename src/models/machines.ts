import { DIMS, EXPLODE_OFFSETS } from "./dimensions";

export type MachineId = "fanel_mikser" | "chlf_12_20" | "nis_50_32_160";

export interface CameraPreset {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface SubAssemblyMeta {
  id: string;
  label: string;
  explodeOffset: [number, number, number];
}

export interface MachineDefinition {
  id: MachineId;
  label: string;
  subtitleFallback: string;
  kind: "procedural" | "glb";
  modelUrl?: string;
  subAssemblies: SubAssemblyMeta[];
  cameraPresets: Record<string, CameraPreset>;
  orthoZoom: { front: number; side: number };
  shadowConfig: { scale: number; far: number };
}

export const MACHINES: Record<MachineId, MachineDefinition> = {
  fanel_mikser: {
    id: "fanel_mikser",
    label: "Fanel Mikser",
    subtitleFallback: "Parametric 3D Assembly",
    kind: "procedural",
    subAssemblies: [
      { id: "tubularFrame", label: "Tubular Frame", explodeOffset: EXPLODE_OFFSETS.tubularFrame },
      { id: "hopperAndTray", label: "Hopper & Drip Tray", explodeOffset: EXPLODE_OFFSETS.hopperAndTray },
      { id: "leftPumpUnit", label: "Left Pump Unit", explodeOffset: EXPLODE_OFFSETS.leftPumpUnit },
      { id: "rightPumpUnit", label: "Right Pump Unit", explodeOffset: EXPLODE_OFFSETS.rightPumpUnit },
      { id: "sanitaryPiping", label: "Sanitary Piping", explodeOffset: EXPLODE_OFFSETS.sanitaryPiping },
      { id: "controlSwitchBox", label: "Control Switch Box", explodeOffset: EXPLODE_OFFSETS.controlSwitchBox },
    ],
    cameraPresets: {
      default: { pos: [-1.25, 1.28, 1.85], target: [0.0, 0.44, 0.0], fov: 32 },
      front: { pos: [0.0, 0.42, 2.75], target: [0.0, 0.41, 0.0], fov: 22 },
      side: { pos: [2.75, 0.42, 0.0], target: [0.0, 0.41, 0.0], fov: 22 },
      iso_fl: { pos: [-1.04, 1.32, 1.68], target: [0.0, 0.41, 0.0], fov: 29 },
      iso_fr: { pos: [1.48, 1.38, 1.46], target: [0.0, 0.41, 0.0], fov: 30 },
      iso_bl: { pos: [-1.04, 1.28, -1.68], target: [0.0, 0.41, 0.0], fov: 29 },
      iso_br: { pos: [1.28, 1.34, -1.56], target: [0.0, 0.41, 0.0], fov: 29 },
      ortho_front: { pos: [0.0, 0.41, 4.0], target: [0.0, 0.41, 0.0], fov: 22 },
      ortho_side: { pos: [4.0, 0.41, 0.0], target: [0.0, 0.41, 0.0], fov: 22 },
    },
    orthoZoom: { front: 750, side: 900 },
    shadowConfig: { scale: 3.2, far: DIMS.totalHeight * 1.4 },
  },

  chlf_12_20: {
    id: "chlf_12_20",
    label: "CHLF(T)12-20",
    subtitleFallback: "Multistage Centrifugal Pump",
    kind: "glb",
    modelUrl: "/models/chlf-t-12-20.glb",
    subAssemblies: [
      { id: "mountingBase", label: "Mounting Base", explodeOffset: [0, -0.09, 0] },
      { id: "pumpCasing", label: "Pump Head & Casing", explodeOffset: [0.14, 0.02, 0] },
      { id: "portPlugs", label: "Port Plugs & Fittings", explodeOffset: [0.24, 0.02, 0] },
      { id: "electricMotor", label: "Electric Motor", explodeOffset: [-0.14, 0.02, 0] },
    ],
    cameraPresets: {
      default: { pos: [-0.42, 0.36, 0.62], target: [0.0, 0.11, 0.0], fov: 30 },
      front: { pos: [0.0, 0.12, 0.95], target: [0.0, 0.12, 0.0], fov: 22 },
      side: { pos: [0.95, 0.12, 0.0], target: [0.0, 0.12, 0.0], fov: 22 },
      iso_fl: { pos: [-0.36, 0.38, 0.56], target: [0.0, 0.11, 0.0], fov: 29 },
      iso_fr: { pos: [0.46, 0.38, 0.52], target: [0.0, 0.11, 0.0], fov: 29 },
      iso_bl: { pos: [-0.36, 0.36, -0.56], target: [0.0, 0.11, 0.0], fov: 29 },
      iso_br: { pos: [0.42, 0.36, -0.52], target: [0.0, 0.11, 0.0], fov: 29 },
      ortho_front: { pos: [0.0, 0.12, 1.5], target: [0.0, 0.12, 0.0], fov: 22 },
      ortho_side: { pos: [1.5, 0.12, 0.0], target: [0.0, 0.12, 0.0], fov: 22 },
    },
    orthoZoom: { front: 1850, side: 2200 },
    shadowConfig: { scale: 1.2, far: 0.4 },
  },

  nis_50_32_160: {
    id: "nis_50_32_160",
    label: "NIS(F)50-32-160 (0.55)",
    subtitleFallback: "End-Suction Centrifugal Pump",
    kind: "glb",
    modelUrl: "/models/nis-f-50-32-160.glb",
    subAssemblies: [
      { id: "baseFrame", label: "Mounting Base Frame", explodeOffset: [0, -0.13, 0] },
      { id: "adapterBracket", label: "Lantern Adapter Bracket", explodeOffset: [0.02, 0.05, 0] },
      { id: "pumpVolute", label: "Pump Volute Casing", explodeOffset: [0.18, 0.03, 0] },
      { id: "electricMotor", label: "Electric Motor", explodeOffset: [-0.18, 0.03, 0] },
    ],
    cameraPresets: {
      default: { pos: [-0.56, 0.48, 0.82], target: [0.0, 0.16, 0.0], fov: 30 },
      front: { pos: [0.0, 0.18, 1.25], target: [0.0, 0.18, 0.0], fov: 22 },
      side: { pos: [1.25, 0.18, 0.0], target: [0.0, 0.18, 0.0], fov: 22 },
      iso_fl: { pos: [-0.48, 0.5, 0.75], target: [0.0, 0.17, 0.0], fov: 29 },
      iso_fr: { pos: [0.6, 0.5, 0.68], target: [0.0, 0.17, 0.0], fov: 29 },
      iso_bl: { pos: [-0.48, 0.48, -0.75], target: [0.0, 0.17, 0.0], fov: 29 },
      iso_br: { pos: [0.56, 0.48, -0.68], target: [0.0, 0.17, 0.0], fov: 29 },
      ortho_front: { pos: [0.0, 0.18, 2.0], target: [0.0, 0.18, 0.0], fov: 22 },
      ortho_side: { pos: [2.0, 0.18, 0.0], target: [0.0, 0.18, 0.0], fov: 22 },
    },
    orthoZoom: { front: 1450, side: 1700 },
    shadowConfig: { scale: 1.5, far: 0.6 },
  },
};

export const MACHINE_LIST: MachineDefinition[] = [
  MACHINES.fanel_mikser,
  MACHINES.chlf_12_20,
  MACHINES.nis_50_32_160,
];
