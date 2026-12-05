# Fanel Mikser — Procedural 3D Reconstruction

A React + Vite + TypeScript (`@react-three/fiber`, `@react-three/drei`, `three`) viewer reconstructing the stainless-steel conical hopper mixer (`fanel_mikser`) from the reference CAD drawings and studio renders in `./references/`.

## Quick Start

```bash
npm install
npm run dev
```

Build check:
```bash
npm run build
```

## Project Structure

- `quality-contract.json` — Unit/scale convention (`1 unit = 1 meter`, `frameWidth = 1.000`), target proportions, material calibration values, pass acceptance thresholds, and sub-assembly specs.
- `src/models/dimensions.ts` — Single parametric source of truth (`DIMS`) and per-group `EXPLODE_OFFSETS`.
- `src/models/materials.ts` — Shared PBR stainless-steel and matte elastomer materials calibrated against sampled studio reference pixels, with disposal helpers.
- `src/models/geometryUtils.tsx` — `mergeTransformedGeometries` and `InstancedPartGroup` helpers for static geometry merging and `InstancedMesh` batching.
- `src/models/MachineAssembly.tsx` — Top-level assembly mounting the 6 named `THREE.Group` sub-assemblies (`tubularFrame`, `hopperAndTray`, `leftPumpUnit`, `rightPumpUnit`, `sanitaryPiping`, `controlSwitchBox`) with logical pivots, smooth explode interpolation, and click-to-select highlighting.
- `src/models/TubularFrame.tsx`, `HopperAndTray.tsx`, `LeftPumpUnit.tsx`, `RightPumpUnit.tsx`, `SanitaryPiping.tsx`, `ControlSwitchBox.tsx` — Modular sub-assembly components.
- `src/App.tsx` — Interactive viewport (`OrbitControls`, `Environment preset="studio"`, `ContactShadows`, `Bounds`) and collapsible floating dock (Exploded View slider, Show/Hide & Isolate toggles, Reset Camera & View).
- `verification/` — Per-pass side-by-side comparison screenshots (`reference | render | diff overlay`) and `scores.json` logs across `blockout`, `structure`, `form`, `material`, `lighting`, `interaction`, and `optimization`.

## How to Change Dimensions

Edit constants in `src/models/dimensions.ts` (`DIMS`). Derived coordinates (rail centerlines, tray walls, hopper cone heights, pump base elevations, and pipe span lengths) recompute automatically from `DIMS` getters and sub-assembly layouts.

## Known Deviations from References

1. **Leveling feet**: `fanel_mikser_002..006.png` CAD views show thin square end-pads under the legs, while `large.png..large (5).png` studio renders show cylindrical black rubber leveling feet with metal stems. The model uses the cylindrical rubber leveling feet per the component spec and studio renders.
2. **Butterfly valve handle & rear port cap**: `large (3).png` shows a blue valve lever and black rear port cap on `rightPumpUnit`, whereas `fanel_mikser_002..005.png` and `large (1),(2),(4),(5).png` show a black-grip metallic `-X` lever and open stainless tri-clamp rear ferrule. The model follows the majority CAD + studio consensus.
3. **Occluded internals**: Internal motor rotor/stator cores inside closed shrouds and pump impellers inside closed volutes are `UNSUPPORTED` in the references and omitted.
