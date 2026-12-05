import React, { useEffect, useMemo } from "react";
import * as THREE from "three";
import { DIMS } from "./dimensions";
import { MachineMaterials } from "./materials";
import { GeometryPart, mergeTransformedGeometries } from "./geometryUtils";

export interface SubAssemblyProps {
  pivot: [number, number, number];
  materials: MachineMaterials;
  mat: (m: THREE.Material) => THREE.Material;
  detailed: boolean;
}

/**
 * Hopper & Drip Tray sub-assembly.
 * Merges the extruded tray deck (with circular hopper cutout), 4 perimeter tray walls + lip flanges,
 * and the hollow LatheGeometry hopper into a single draw call.
 */
export const HopperAndTray: React.FC<SubAssemblyProps> = ({ pivot, materials, mat, detailed }) => {
  const mergedGeo = useMemo(() => {
    const hw = DIMS.trayOuterWidth * 0.5;
    const hd = DIMS.trayOuterDepth * 0.5;
    const wallH = DIMS.trayWallHeight;
    const wallT = DIMS.trayWallThickness;
    const wallCenterY = DIMS.trayTopY - wallH * 0.5 - pivot[1];
    const floorY = DIMS.trayFloorY - pivot[1] - 0.004;
    const lipH = 0.005;
    const lipW = 0.015;
    const lipY = DIMS.trayTopY - lipH * 0.5 - pivot[1];
    const trayOffsetX = -pivot[0];

    // 1. Extruded tray deck with circular hole
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hd);
    shape.lineTo(hw, -hd);
    shape.lineTo(hw, hd);
    shape.lineTo(-hw, hd);
    shape.closePath();

    const hole = new THREE.Path();
    hole.absarc(DIMS.hopperCenterX, -DIMS.hopperCenterZ, DIMS.hopperRadius, 0, Math.PI * 2, true);
    shape.holes.push(hole);

    const floorGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.006,
      bevelEnabled: false,
      curveSegments: 48,
    });
    floorGeo.rotateX(-Math.PI * 0.5);

    // 2. Hollow LatheGeometry for hopper wall
    const rTop = DIMS.hopperRadius;
    const rBot = DIMS.hopperOutletRadius;
    const wt = DIMS.hopperWallThickness;
    const yTop = DIMS.trayFloorY - pivot[1] + 0.004;
    const yCollarBot = DIMS.hopperCollarBottomY - pivot[1];
    const yBot = DIMS.hopperOutletY - pivot[1];

    const pts: THREE.Vector2[] = [
      new THREE.Vector2(rBot - wt, yBot),
      new THREE.Vector2(rBot, yBot),
      new THREE.Vector2(rTop, yCollarBot),
      new THREE.Vector2(rTop, yTop),
      new THREE.Vector2(rTop - wt, yTop),
      new THREE.Vector2(rTop - wt, yCollarBot + wt * 0.5),
      new THREE.Vector2(rBot - wt, yBot),
    ];
    const hopperGeo = new THREE.LatheGeometry(pts, 48);

    const parts: GeometryPart[] = [
      { geometry: floorGeo, position: [trayOffsetX, floorY, 0] },
      { geometry: new THREE.BoxGeometry(DIMS.trayOuterWidth, wallH, wallT), position: [trayOffsetX, wallCenterY, hd - wallT * 0.5] },
      { geometry: new THREE.BoxGeometry(DIMS.trayOuterWidth, wallH, wallT), position: [trayOffsetX, wallCenterY, -hd + wallT * 0.5] },
      { geometry: new THREE.BoxGeometry(wallT, wallH, DIMS.trayOuterDepth - wallT * 2), position: [trayOffsetX - hw + wallT * 0.5, wallCenterY, 0] },
      { geometry: new THREE.BoxGeometry(wallT, wallH, DIMS.trayOuterDepth - wallT * 2), position: [trayOffsetX + hw - wallT * 0.5, wallCenterY, 0] },
      { geometry: hopperGeo },
    ];

    if (detailed) {
      parts.push(
        { geometry: new THREE.BoxGeometry(DIMS.trayOuterWidth, lipH, lipW), position: [trayOffsetX, lipY, hd - lipW * 0.5] },
        { geometry: new THREE.BoxGeometry(DIMS.trayOuterWidth, lipH, lipW), position: [trayOffsetX, lipY, -hd + lipW * 0.5] },
        { geometry: new THREE.BoxGeometry(lipW, lipH, DIMS.trayOuterDepth - lipW * 2), position: [trayOffsetX - hw + lipW * 0.5, lipY, 0] },
        { geometry: new THREE.BoxGeometry(lipW, lipH, DIMS.trayOuterDepth - lipW * 2), position: [trayOffsetX + hw - lipW * 0.5, lipY, 0] }
      );
    }

    return mergeTransformedGeometries(parts);
  }, [pivot, detailed]);

  useEffect(() => {
    return () => {
      mergedGeo.dispose();
    };
  }, [mergedGeo]);

  return (
    <group>
      <mesh
        geometry={mergedGeo}
        castShadow
        receiveShadow
        material={mat(materials.brushedStainless)}
      />
    </group>
  );
};
