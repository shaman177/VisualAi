import React, { useEffect, useMemo } from "react";
import * as THREE from "three";
import { DIMS } from "./dimensions";
import { SubAssemblyProps } from "./HopperAndTray";
import { InstancedPartGroup, InstanceTransform, mergeTransformedGeometries } from "./geometryUtils";

interface TriClampSpec {
  pos: [number, number, number];
  rot: [number, number, number];
  scale?: number;
}

/**
 * Sanitary Piping sub-assembly:
 * - Merged static stainless tubing (horizontal manifold + Venturi + Tee + reducer + vertical pipe + 90° elbow + forward pipe + hanger)
 * - Merged chrome ferrules/valve housing/collars
 * - Instanced tri-clamp rings, instanced elastomer gaskets, and instanced wing-nut fasteners
 */
export const SanitaryPiping: React.FC<SubAssemblyProps> = ({ pivot, materials, mat, detailed }) => {
  const yManifold = 0;
  const yHopperBot = DIMS.hopperOutletY - pivot[1];
  const yValve = yHopperBot - 0.022;
  const yReducerTop = yValve - 0.016;
  const yReducerBot = yManifold + 0.032;
  const yUpper = DIMS.upperReturnPipeY - pivot[1];
  const bendR = 0.045;

  const leftPortX = DIMS.leftPump.voluteCenterX + DIMS.leftPump.voluteDepthX * 0.5 + 0.026;
  const rightPortX = DIMS.rightPump.shroudMinX - 0.012;
  const venturiCenterX = (leftPortX + DIMS.hopperCenterX) * 0.54;

  const vertStartY = DIMS.leftPump.voluteRadius * 0.8 + 0.072;
  const vertEndY = yUpper - bendR;
  const vertLen = Math.max(0.05, vertEndY - vertStartY);

  const horizStartZ = bendR;
  const horizEndZ = DIMS.upperReturnFrontZ;
  const horizLen = horizEndZ - horizStartZ;
  const hangerZ = horizEndZ - 0.048;
  const hangerTopY = DIMS.trayFloorY - pivot[1] - 0.005;
  const hangerLen = hangerTopY - yUpper;

  const {
    mergedPipesGeo,
    mergedChromeGeo,
    clampGeo,
    gasketGeo,
    wingNutGeo,
    clampInstances,
    gasketInstances,
    wingNutInstances,
  } = useMemo(() => {
    const r = DIMS.verticalPipeRadius;
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(DIMS.verticalPipeX, yUpper - bendR, 0),
      new THREE.Vector3(DIMS.verticalPipeX, yUpper, 0),
      new THREE.Vector3(DIMS.verticalPipeX, yUpper, bendR)
    );
    const elbowGeo = new THREE.TubeGeometry(curve, 16, r, 20, false);

    const rp = DIMS.manifoldPipeRadius;
    const rn = DIMS.venturiNeckRadius;
    const venturiGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(rp, -0.045),
        new THREE.Vector2(rn, -0.015),
        new THREE.Vector2(rn, 0.015),
        new THREE.Vector2(rp, 0.045),
      ],
      24
    );

    const pipeParts = [
      {
        geometry: new THREE.CylinderGeometry(rp, rp, Math.max(0.01, venturiCenterX - 0.045 - leftPortX), 24),
        position: [(leftPortX + (venturiCenterX - 0.045)) * 0.5, yManifold, 0] as [number, number, number],
        rotation: [0, 0, Math.PI * 0.5] as [number, number, number],
      },
      {
        geometry: venturiGeo,
        position: [venturiCenterX, yManifold, 0] as [number, number, number],
        rotation: [0, 0, Math.PI * 0.5] as [number, number, number],
      },
      {
        geometry: new THREE.CylinderGeometry(rp, rp, Math.max(0.01, rightPortX - (venturiCenterX + 0.045)), 24),
        position: [(venturiCenterX + 0.045 + rightPortX) * 0.5, yManifold, 0] as [number, number, number],
        rotation: [0, 0, Math.PI * 0.5] as [number, number, number],
      },
      {
        geometry: new THREE.CylinderGeometry(rp, rp, yReducerBot - yManifold, 24),
        position: [DIMS.hopperCenterX, (yManifold + yReducerBot) * 0.5, 0] as [number, number, number],
      },
      {
        geometry: new THREE.CylinderGeometry(DIMS.hopperOutletRadius * 0.85, rp, yReducerTop - yReducerBot, 24),
        position: [DIMS.hopperCenterX, (yReducerBot + yReducerTop) * 0.5, 0] as [number, number, number],
      },
      {
        geometry: new THREE.CylinderGeometry(0.0045, 0.0045, 0.056, 12),
        position: [DIMS.hopperCenterX - 0.048, yValve, 0] as [number, number, number],
        rotation: [0, 0, Math.PI * 0.5] as [number, number, number],
      },
      {
        geometry: new THREE.CylinderGeometry(r, r, vertLen, 24),
        position: [DIMS.verticalPipeX, vertStartY + vertLen * 0.5, 0] as [number, number, number],
      },
      { geometry: elbowGeo },
      {
        geometry: new THREE.CylinderGeometry(r, r, horizLen, 24),
        position: [DIMS.verticalPipeX, yUpper, horizStartZ + horizLen * 0.5] as [number, number, number],
        rotation: [Math.PI * 0.5, 0, 0] as [number, number, number],
      },
      {
        geometry: new THREE.CylinderGeometry(0.007, 0.007, hangerLen, 12),
        position: [DIMS.verticalPipeX, yUpper + hangerLen * 0.5, hangerZ] as [number, number, number],
      },
    ];

    const chromeParts = [
      {
        geometry: new THREE.CylinderGeometry(0.032, 0.032, 0.018, 24),
        position: [DIMS.hopperCenterX, yValve, 0] as [number, number, number],
      },
      {
        geometry: new THREE.CylinderGeometry(DIMS.ferruleRadius * 1.05, DIMS.ferruleRadius * 1.05, DIMS.ferruleThickness * 1.3, 24),
        position: [DIMS.verticalPipeX, yUpper, horizEndZ] as [number, number, number],
        rotation: [Math.PI * 0.5, 0, 0] as [number, number, number],
      },
    ];
    if (detailed) {
      for (const dx of [-0.045, 0.045]) {
        chromeParts.push({
          geometry: new THREE.CylinderGeometry(rp + 0.002, rp + 0.002, 0.005, 24),
          position: [venturiCenterX + dx, yManifold, 0],
          rotation: [0, 0, Math.PI * 0.5],
        });
      }
    }

    const triClamps: TriClampSpec[] = [
      { pos: [DIMS.hopperCenterX, yHopperBot - 0.004, 0], rot: [0, 0, 0], scale: 1.1 },
      { pos: [DIMS.hopperCenterX, yReducerBot, 0], rot: [0, 0, 0] },
      { pos: [leftPortX, yManifold, 0], rot: [0, 0, Math.PI * 0.5] },
      { pos: [rightPortX, yManifold, 0], rot: [0, 0, Math.PI * 0.5] },
      { pos: [DIMS.verticalPipeX, vertStartY, 0], rot: [0, 0, 0] },
      { pos: [DIMS.verticalPipeX, yUpper, hangerZ], rot: [Math.PI * 0.5, 0, 0] },
    ];

    const cGeo = new THREE.CylinderGeometry(DIMS.clampRingRadius, DIMS.clampRingRadius, DIMS.clampRingWidth, 24);
    const gGeo = new THREE.CylinderGeometry(DIMS.clampRingRadius + 0.0008, DIMS.clampRingRadius + 0.0008, DIMS.gasketThickness, 24);
    const wGeo = new THREE.BoxGeometry(0.01, 0.016, 0.006);

    const cInst: InstanceTransform[] = triClamps.map((tc) => ({
      position: tc.pos,
      rotation: tc.rot,
      scale: [tc.scale ?? 1, tc.scale ?? 1, tc.scale ?? 1],
    }));

    const euler = new THREE.Euler();
    const offset = new THREE.Vector3();
    const wInst: InstanceTransform[] = triClamps.map((tc) => {
      const s = tc.scale ?? 1;
      euler.set(...tc.rot);
      offset.set((DIMS.clampRingRadius + 0.006) * s, 0, 0).applyEuler(euler);
      return {
        position: [tc.pos[0] + offset.x, tc.pos[1] + offset.y, tc.pos[2] + offset.z],
        rotation: tc.rot,
        scale: [s, s, s],
      };
    });

    return {
      mergedPipesGeo: mergeTransformedGeometries(pipeParts),
      mergedChromeGeo: mergeTransformedGeometries(chromeParts),
      clampGeo: cGeo,
      gasketGeo: gGeo,
      wingNutGeo: wGeo,
      clampInstances: cInst,
      gasketInstances: cInst,
      wingNutInstances: wInst,
    };
  }, [
    yManifold,
    yHopperBot,
    yValve,
    yReducerTop,
    yReducerBot,
    yUpper,
    leftPortX,
    rightPortX,
    venturiCenterX,
    vertStartY,
    vertLen,
    horizStartZ,
    horizEndZ,
    horizLen,
    hangerZ,
    hangerLen,
    detailed,
  ]);

  useEffect(() => {
    return () => {
      mergedPipesGeo.dispose();
      mergedChromeGeo.dispose();
    };
  }, [mergedPipesGeo, mergedChromeGeo]);

  return (
    <group>
      <mesh geometry={mergedPipesGeo} castShadow receiveShadow material={mat(materials.polishedStainless)} />
      <mesh geometry={mergedChromeGeo} castShadow receiveShadow material={mat(materials.chromeAccent)} />

      {/* Black rubber grip on butterfly valve lever */}
      <mesh
        position={[DIMS.hopperCenterX - 0.082, yValve, 0]}
        rotation={[0, 0, Math.PI * 0.5]}
        castShadow
        material={mat(materials.rubberBlack)}
      >
        <cylinderGeometry args={[0.007, 0.0065, 0.036, 12]} />
      </mesh>

      {/* Open ferrule dark bore */}
      {detailed && (
        <mesh
          position={[DIMS.verticalPipeX, yUpper, horizEndZ + 0.003]}
          rotation={[Math.PI * 0.5, 0, 0]}
          material={mat(materials.louverInterior)}
        >
          <cylinderGeometry args={[DIMS.verticalPipeRadius * 0.8, DIMS.verticalPipeRadius * 0.8, 0.006, 20]} />
        </mesh>
      )}

      {detailed && (
        <>
          <InstancedPartGroup geometry={clampGeo} material={mat(materials.chromeAccent)} instances={clampInstances} />
          <InstancedPartGroup geometry={gasketGeo} material={mat(materials.rubberBlack)} instances={gasketInstances} />
          <InstancedPartGroup geometry={wingNutGeo} material={mat(materials.chromeAccent)} instances={wingNutInstances} />
        </>
      )}
    </group>
  );
};
