import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { QualityPass } from "./MachineAssembly";
import { MachineDefinition } from "./machines";
import {
  createHighlightMaterial,
  createMachineMaterials,
  HighlightTone,
  MachineMaterials,
} from "./materials";

type MaterialKey = keyof Omit<MachineMaterials, "dispose">;

interface ExtractedMesh {
  key: string;
  geometry: THREE.BufferGeometry;
  materialKey: MaterialKey;
}

interface ExtractedGroup {
  id: string;
  explodeOffset: [number, number, number];
  meshes: ExtractedMesh[];
}

export interface DbPartSpec {
  component_id: string;
  label: string;
  explode_vector: [number, number, number];
}

export interface StepMachineAssemblyProps {
  machine: MachineDefinition;
  parts?: DbPartSpec[];
  modelUrl?: string | null;
  pass?: QualityPass;
  explode?: number;
  selectedGroup?: string | null;
  hiddenGroups?: Record<string, boolean>;
  isolatedGroup?: string | null;
  highlights?: Record<string, HighlightTone>;
  onSelectGroup?: (name: string | null) => void;
  onHoverGroup?: (name: string | null) => void;
  onDrawCallCount?: (calls: number) => void;
}

const VALID_MATERIAL_KEYS = new Set<MaterialKey>([
  "brushedStainless",
  "polishedStainless",
  "shroudStainless",
  "rubberBlack",
  "louverInterior",
  "chromeAccent",
]);

function resolveMaterialKey(mesh: THREE.Mesh): MaterialKey {
  const userDataKey = mesh.userData?.materialKey as MaterialKey | undefined;
  if (userDataKey && VALID_MATERIAL_KEYS.has(userDataKey)) {
    return userDataKey;
  }
  const parts = mesh.name.split("__");
  const candidate = parts[parts.length - 1] as MaterialKey;
  if (VALID_MATERIAL_KEYS.has(candidate)) {
    return candidate;
  }
  return "brushedStainless";
}

export const StepMachineAssembly: React.FC<StepMachineAssemblyProps> = ({
  machine,
  parts,
  modelUrl,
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
  const { gl } = useThree();
  const gltf = useGLTF(modelUrl || machine.modelUrl!);
  const groupRefs = useRef<Record<string, THREE.Group | null>>({});
  const lastDrawCallsRef = useRef<number>(-1);

  const isBlockoutColors = pass === "blockout" || pass === "structure" || pass === "form";

  const materials = useMemo(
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

  const extractedGroups: ExtractedGroup[] = useMemo(() => {
    gltf.scene.updateMatrixWorld(true);
    const partSpecs: Array<{ id: string; explodeOffset: [number, number, number] }> =
      parts && parts.length > 0
        ? parts.map((p) => ({
            id: p.component_id,
            explodeOffset:
              Array.isArray(p.explode_vector) && p.explode_vector.length === 3
                ? p.explode_vector
                : [0, 0, 0],
          }))
        : machine.subAssemblies.map((sub) => ({
            id: sub.id,
            explodeOffset: sub.explodeOffset,
          }));

    return partSpecs.map((sub) => {
      const node =
        gltf.scene.children.find((obj) => obj.name === sub.id) ??
        gltf.scene.getObjectByName(sub.id);
      const meshes: ExtractedMesh[] = [];
      if (node) {
        let idx = 0;
        node.traverse((child) => {
          if (child instanceof THREE.Mesh && child.geometry) {
            meshes.push({
              key: `${sub.id}-${idx++}`,
              geometry: child.geometry,
              materialKey: resolveMaterialKey(child),
            });
          }
        });
      }
      return {
        id: sub.id,
        explodeOffset: sub.explodeOffset,
        meshes,
      };
    });
  }, [gltf.scene, machine, parts]);

  useFrame((state, delta) => {
    if (faultMatRef.current) {
      faultMatRef.current.emissiveIntensity =
        0.45 + 0.45 * (0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 5.0));
    }
    const alpha = 1 - Math.exp(-12 * Math.min(delta, 0.1));
    for (const grpMeta of extractedGroups) {
      const grp = groupRefs.current[grpMeta.id];
      if (!grp) continue;
      const [ox, oy, oz] = grpMeta.explodeOffset;
      grp.position.x = THREE.MathUtils.lerp(grp.position.x, ox * explode, alpha);
      grp.position.y = THREE.MathUtils.lerp(grp.position.y, oy * explode, alpha);
      grp.position.z = THREE.MathUtils.lerp(grp.position.z, oz * explode, alpha);
    }
    if (onDrawCallCount && gl.info.render.calls !== lastDrawCallsRef.current) {
      lastDrawCallsRef.current = gl.info.render.calls;
      onDrawCallCount(gl.info.render.calls);
    }
  });

  const handleGroupClick = (name: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (onSelectGroup) {
      onSelectGroup(selectedGroup === name ? null : name);
    }
  };

  const handleGroupOver = (name: string) => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (onHoverGroup) onHoverGroup(name);
  };

  const handleGroupOut = () => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (onHoverGroup) onHoverGroup(null);
  };

  const isVisible = (name: string): boolean => {
    if (isolatedGroup !== null) return isolatedGroup === name;
    if (hiddenGroups && hiddenGroups[name]) return false;
    return true;
  };

  return (
    <group name={`${machine.id}Root`}>
      {extractedGroups.map((grp) => {
        const selected = selectedGroup === grp.id;
        const tone = highlights?.[grp.id];
        return (
          <group
            key={grp.id}
            ref={(el) => {
              groupRefs.current[grp.id] = el;
            }}
            name={grp.id}
            visible={isVisible(grp.id)}
            onClick={handleGroupClick(grp.id)}
            onPointerOver={handleGroupOver(grp.id)}
            onPointerOut={handleGroupOut()}
          >
            {grp.meshes.map((m) => (
              <mesh
                key={m.key}
                name={grp.id}
                geometry={m.geometry}
                material={
                  selected
                    ? highlightMats.selected
                    : tone
                    ? highlightMats[tone]
                    : materials[m.materialKey]
                }
                castShadow
                receiveShadow
              />
            ))}
          </group>
        );
      })}
    </group>
  );
};
