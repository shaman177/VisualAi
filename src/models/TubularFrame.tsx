import React, { useEffect, useMemo } from "react";
import * as THREE from "three";
import { DIMS } from "./dimensions";
import { MachineMaterials } from "./materials";
import { InstancedPartGroup, InstanceTransform, mergeTransformedGeometries } from "./geometryUtils";

interface TubularFrameProps {
  materials: MachineMaterials;
  mat: (m: THREE.Material) => THREE.Material;
  detailed: boolean;
}

/**
 * Tubular Frame sub-assembly:
 * - Merged static square-tube frame (4 legs, 4 top rails, 4 bottom rails, 4 cross-bars, gusset)
 * - Instanced rubber leveling feet and instanced stainless stems
 */
export const TubularFrame: React.FC<TubularFrameProps> = ({ materials, mat, detailed }) => {
  const halfW = DIMS.frameWidth * 0.5;
  const halfD = DIMS.frameDepth * 0.5;
  const t = DIMS.tube;
  const legH = DIMS.trayBottomY - DIMS.footHeight;
  const legCenterY = DIMS.footHeight + legH * 0.5;
  const legX = halfW - t * 0.5;
  const legZ = halfD - t * 0.5;
  const rubberH = DIMS.footHeight - DIMS.footStemHeight;

  const { mergedFrameGeo, footGeo, stemGeo, footInstances, stemInstances } = useMemo(() => {
    const parts = [
      // 4 vertical legs
      [-legX, legZ],
      [legX, legZ],
      [-legX, -legZ],
      [legX, -legZ],
    ].map(([x, z]) => ({
      geometry: new THREE.BoxGeometry(t, legH, t),
      position: [x, legCenterY, z] as [number, number, number],
    }));

    // 4 top perimeter rails
    parts.push(
      { geometry: new THREE.BoxGeometry(DIMS.frameWidth - t * 2, DIMS.topRailHeight, t), position: [0, DIMS.topRailCenterY, legZ] },
      { geometry: new THREE.BoxGeometry(DIMS.frameWidth - t * 2, DIMS.topRailHeight, t), position: [0, DIMS.topRailCenterY, -legZ] },
      { geometry: new THREE.BoxGeometry(t, DIMS.topRailHeight, DIMS.frameDepth - t * 2), position: [-legX, DIMS.topRailCenterY, 0] },
      { geometry: new THREE.BoxGeometry(t, DIMS.topRailHeight, DIMS.frameDepth - t * 2), position: [legX, DIMS.topRailCenterY, 0] }
    );

    // 4 bottom perimeter rails
    parts.push(
      { geometry: new THREE.BoxGeometry(DIMS.frameWidth - t * 2, t, t), position: [0, DIMS.bottomRailCenterY, legZ] },
      { geometry: new THREE.BoxGeometry(DIMS.frameWidth - t * 2, t, t), position: [0, DIMS.bottomRailCenterY, -legZ] },
      { geometry: new THREE.BoxGeometry(t, t, DIMS.frameDepth - t * 2), position: [-legX, DIMS.bottomRailCenterY, 0] },
      { geometry: new THREE.BoxGeometry(t, t, DIMS.frameDepth - t * 2), position: [legX, DIMS.bottomRailCenterY, 0] }
    );

    // 3 Z-running cross-bars + 1 short rear-right X cross-bar
    for (const x of [DIMS.leftOuterCrossBarX, DIMS.leftInnerCrossBarX, DIMS.rightInnerCrossBarX]) {
      parts.push({
        geometry: new THREE.BoxGeometry(t, t, DIMS.frameDepth - t * 2),
        position: [x, DIMS.bottomRailCenterY, 0],
      });
    }
    parts.push({
      geometry: new THREE.BoxGeometry(legX - t * 0.5 - DIMS.rightInnerCrossBarX, t, t),
      position: [(DIMS.rightInnerCrossBarX + legX) * 0.5, DIMS.bottomRailCenterY, DIMS.rightRearCrossBarZ],
    });

    // Front-left upper gusset plate
    parts.push({
      geometry: new THREE.BoxGeometry(DIMS.leftGussetWidth, DIMS.leftGussetHeight, DIMS.leftGussetThickness),
      position: [
        -legX + t * 0.5 + DIMS.leftGussetWidth * 0.5,
        DIMS.topRailBottomY - DIMS.leftGussetHeight * 0.5 + 0.012,
        legZ + t * 0.5 - DIMS.leftGussetThickness * 0.5,
      ],
    });

    const fGeo = new THREE.CylinderGeometry(DIMS.footRadius, DIMS.footRadius * 1.03, rubberH, 20);
    const sGeo = new THREE.CylinderGeometry(DIMS.footStemRadius, DIMS.footStemRadius, DIMS.footStemHeight, 12);

    const corners: [number, number][] = [
      [-legX, legZ],
      [legX, legZ],
      [-legX, -legZ],
      [legX, -legZ],
    ];
    const fInst: InstanceTransform[] = corners.map(([x, z]) => ({
      position: [x, rubberH * 0.5, z],
    }));
    const sInst: InstanceTransform[] = corners.map(([x, z]) => ({
      position: [x, rubberH + DIMS.footStemHeight * 0.5, z],
    }));

    return {
      mergedFrameGeo: mergeTransformedGeometries(parts),
      footGeo: fGeo,
      stemGeo: sGeo,
      footInstances: fInst,
      stemInstances: sInst,
    };
  }, [legH, legCenterY, legX, legZ, rubberH, t]);

  useEffect(() => {
    return () => {
      mergedFrameGeo.dispose();
    };
  }, [mergedFrameGeo]);

  return (
    <group>
      <mesh
        geometry={mergedFrameGeo}
        castShadow
        receiveShadow
        material={mat(materials.brushedStainless)}
      />
      <InstancedPartGroup
        geometry={footGeo}
        material={mat(materials.rubberBlack)}
        instances={footInstances}
      />
      {detailed && (
        <InstancedPartGroup
          geometry={stemGeo}
          material={mat(materials.chromeAccent)}
          instances={stemInstances}
        />
      )}
    </group>
  );
};
