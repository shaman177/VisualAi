import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { DIMS, EXPLODE_OFFSETS, SubAssemblyName } from "./dimensions";
import type { DbPartSpec } from "./StepMachineAssembly";
import {
  createHighlightMaterial,
  createMachineMaterials,
  HighlightTone,
  MachineMaterials,
} from "./materials";
import { TubularFrame } from "./TubularFrame";
import { HopperAndTray } from "./HopperAndTray";
import { LeftPumpUnit } from "./LeftPumpUnit";
import { RightPumpUnit } from "./RightPumpUnit";
import { SanitaryPiping } from "./SanitaryPiping";
import { ControlSwitchBox } from "./ControlSwitchBox";

export type QualityPass =
  | "blockout"
  | "structure"
  | "form"
  | "material"
  | "lighting"
  | "interaction"
  | "optimization";

export interface MachineAssemblyProps {
  parts?: DbPartSpec[];
  pass?: QualityPass;
  explode?: number; // 0..1
  selectedGroup?: SubAssemblyName | null;
  hiddenGroups?: Record<SubAssemblyName, boolean>;
  isolatedGroup?: SubAssemblyName | null;
  highlights?: Partial<Record<SubAssemblyName, HighlightTone>>;
  onSelectGroup?: (name: SubAssemblyName | null) => void;
  onHoverGroup?: (name: SubAssemblyName | null) => void;
  onDrawCallCount?: (calls: number) => void;
}

const SUBASSEMBLY_PIVOTS: Record<SubAssemblyName, [number, number, number]> = {
  tubularFrame: [0, 0, 0],
  hopperAndTray: [DIMS.hopperCenterX, DIMS.trayFloorY, 0],
  leftPumpUnit: [
    (DIMS.leftPump.shroudMinX + DIMS.leftPump.shroudMaxX) * 0.5,
    DIMS.bottomRailTopY,
    0,
  ],
  rightPumpUnit: [
    (DIMS.rightPump.shroudMinX + DIMS.rightPump.shroudMaxX) * 0.5,
    DIMS.bottomRailTopY,
    DIMS.rightPump.shroudFrontZ - DIMS.rightPump.shroudLengthZ * 0.5,
  ],
  sanitaryPiping: [0, DIMS.manifoldCenterY, 0],
  controlSwitchBox: [
    DIMS.controlBox.centerX,
    DIMS.controlBox.topY - DIMS.controlBox.height * 0.5,
    DIMS.frameDepth * 0.5 + DIMS.controlBox.depth * 0.5,
  ],
};

export const MachineAssembly: React.FC<MachineAssemblyProps> = ({
  parts,
  pass = "optimization",
  explode = 0,
  selectedGroup = null,
  hiddenGroups,
  isolatedGroup = null,
  highlights,
  onSelectGroup,
  onHoverGroup,
  onDrawCallCount,
}) => {
  const explodeOffsetsByPart = useMemo(() => {
    const map: Record<SubAssemblyName, [number, number, number]> = { ...EXPLODE_OFFSETS };
    if (parts) {
      for (const p of parts) {
        if (
          p.component_id in map &&
          Array.isArray(p.explode_vector) &&
          p.explode_vector.length === 3
        ) {
          map[p.component_id as SubAssemblyName] = p.explode_vector;
        }
      }
    }
    return map;
  }, [parts]);
  const { gl } = useThree();
  const rootRef = useRef<THREE.Group>(null);
  const groupRefs = useRef<Partial<Record<SubAssemblyName, THREE.Group | null>>>({});
  const lastDrawCallsRef = useRef<number>(-1);

  const isBlockoutColors = pass === "blockout" || pass === "structure" || pass === "form";
  const detailed = pass !== "blockout" && pass !== "structure";

  const materials: MachineMaterials = useMemo(
    () => createMachineMaterials(isBlockoutColors ? "blockout" : "final"),
    [isBlockoutColors]
  );

  const highlightMats = useMemo(
    () => ({
      selected: createHighlightMaterial(materials.brushedStainless, "selected"),
      hover: createHighlightMaterial(materials.brushedStainless, "hover"),
      emergency: createHighlightMaterial(materials.brushedStainless, "emergency"),
      workorder: createHighlightMaterial(materials.brushedStainless, "workorder"),
      inspection: createHighlightMaterial(materials.brushedStainless, "inspection"),
      fault: createHighlightMaterial(materials.brushedStainless, "fault"),
    }),
    [materials]
  );

  const faultMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useEffect(() => {
    faultMatRef.current = highlightMats.fault;
    return () => {
      faultMatRef.current = null;
      materials.dispose();
      Object.values(highlightMats).forEach((m) => m.dispose());
    };
  }, [materials, highlightMats]);

  useFrame((state, delta) => {
    if (faultMatRef.current) {
      faultMatRef.current.emissiveIntensity =
        0.45 + 0.45 * (0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 5.0));
    }
    const names = Object.keys(SUBASSEMBLY_PIVOTS) as SubAssemblyName[];
    const alpha = 1 - Math.exp(-12 * Math.min(delta, 0.1));
    for (const name of names) {
      const grp = groupRefs.current[name];
      if (!grp) continue;
      const base = SUBASSEMBLY_PIVOTS[name];
      const offset = grp.userData.explodeOffset as [number, number, number];
      const tx = base[0] + offset[0] * explode;
      const ty = base[1] + offset[1] * explode;
      const tz = base[2] + offset[2] * explode;
      grp.position.x = THREE.MathUtils.lerp(grp.position.x, tx, alpha);
      grp.position.y = THREE.MathUtils.lerp(grp.position.y, ty, alpha);
      grp.position.z = THREE.MathUtils.lerp(grp.position.z, tz, alpha);
    }
    if (onDrawCallCount && gl.info.render.calls !== lastDrawCallsRef.current) {
      lastDrawCallsRef.current = gl.info.render.calls;
      onDrawCallCount(gl.info.render.calls);
    }
  });

  const handleGroupClick = (name: SubAssemblyName) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (onSelectGroup) {
      onSelectGroup(selectedGroup === name ? null : name);
    }
  };

  const handleGroupOver = (name: SubAssemblyName) => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (onHoverGroup) onHoverGroup(name);
  };

  const handleGroupOut = () => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (onHoverGroup) onHoverGroup(null);
  };

  const isVisible = (name: SubAssemblyName): boolean => {
    if (isolatedGroup !== null) return isolatedGroup === name;
    if (hiddenGroups && hiddenGroups[name]) return false;
    return true;
  };

  const matFor = (name: SubAssemblyName) => (normalMat: THREE.Material) => {
    if (selectedGroup === name) return highlightMats.selected;
    const tone = highlights?.[name];
    if (tone) return highlightMats[tone];
    return normalMat;
  };

  return (
    <group ref={rootRef} name="machineRoot">
      <group
        ref={(el) => {
          groupRefs.current.tubularFrame = el;
        }}
        name="tubularFrame"
        position={SUBASSEMBLY_PIVOTS.tubularFrame}
        userData={{ explodeOffset: explodeOffsetsByPart.tubularFrame }}
        visible={isVisible("tubularFrame")}
        onClick={handleGroupClick("tubularFrame")}
        onPointerOver={handleGroupOver("tubularFrame")}
        onPointerOut={handleGroupOut()}
      >
        <TubularFrame materials={materials} mat={matFor("tubularFrame")} detailed={detailed} />
      </group>

      <group
        ref={(el) => {
          groupRefs.current.hopperAndTray = el;
        }}
        name="hopperAndTray"
        position={SUBASSEMBLY_PIVOTS.hopperAndTray}
        userData={{ explodeOffset: explodeOffsetsByPart.hopperAndTray }}
        visible={isVisible("hopperAndTray")}
        onClick={handleGroupClick("hopperAndTray")}
        onPointerOver={handleGroupOver("hopperAndTray")}
        onPointerOut={handleGroupOut()}
      >
        <HopperAndTray
          pivot={SUBASSEMBLY_PIVOTS.hopperAndTray}
          materials={materials}
          mat={matFor("hopperAndTray")}
          detailed={detailed}
        />
      </group>

      <group
        ref={(el) => {
          groupRefs.current.leftPumpUnit = el;
        }}
        name="leftPumpUnit"
        position={SUBASSEMBLY_PIVOTS.leftPumpUnit}
        userData={{ explodeOffset: explodeOffsetsByPart.leftPumpUnit }}
        visible={isVisible("leftPumpUnit")}
        onClick={handleGroupClick("leftPumpUnit")}
        onPointerOver={handleGroupOver("leftPumpUnit")}
        onPointerOut={handleGroupOut()}
      >
        <LeftPumpUnit
          pivot={SUBASSEMBLY_PIVOTS.leftPumpUnit}
          materials={materials}
          mat={matFor("leftPumpUnit")}
          detailed={detailed}
        />
      </group>

      <group
        ref={(el) => {
          groupRefs.current.rightPumpUnit = el;
        }}
        name="rightPumpUnit"
        position={SUBASSEMBLY_PIVOTS.rightPumpUnit}
        userData={{ explodeOffset: explodeOffsetsByPart.rightPumpUnit }}
        visible={isVisible("rightPumpUnit")}
        onClick={handleGroupClick("rightPumpUnit")}
        onPointerOver={handleGroupOver("rightPumpUnit")}
        onPointerOut={handleGroupOut()}
      >
        <RightPumpUnit
          pivot={SUBASSEMBLY_PIVOTS.rightPumpUnit}
          materials={materials}
          mat={matFor("rightPumpUnit")}
          detailed={detailed}
        />
      </group>

      <group
        ref={(el) => {
          groupRefs.current.sanitaryPiping = el;
        }}
        name="sanitaryPiping"
        position={SUBASSEMBLY_PIVOTS.sanitaryPiping}
        userData={{ explodeOffset: explodeOffsetsByPart.sanitaryPiping }}
        visible={isVisible("sanitaryPiping")}
        onClick={handleGroupClick("sanitaryPiping")}
        onPointerOver={handleGroupOver("sanitaryPiping")}
        onPointerOut={handleGroupOut()}
      >
        <SanitaryPiping
          pivot={SUBASSEMBLY_PIVOTS.sanitaryPiping}
          materials={materials}
          mat={matFor("sanitaryPiping")}
          detailed={detailed}
        />
      </group>

      <group
        ref={(el) => {
          groupRefs.current.controlSwitchBox = el;
        }}
        name="controlSwitchBox"
        position={SUBASSEMBLY_PIVOTS.controlSwitchBox}
        userData={{ explodeOffset: explodeOffsetsByPart.controlSwitchBox }}
        visible={isVisible("controlSwitchBox")}
        onClick={handleGroupClick("controlSwitchBox")}
        onPointerOver={handleGroupOver("controlSwitchBox")}
        onPointerOut={handleGroupOut()}
      >
        <ControlSwitchBox
          pivot={SUBASSEMBLY_PIVOTS.controlSwitchBox}
          materials={materials}
          mat={matFor("controlSwitchBox")}
          detailed={detailed}
        />
      </group>
    </group>
  );
};
