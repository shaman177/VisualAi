import React, { useEffect, useMemo } from "react";
import * as THREE from "three";
import { DIMS } from "./dimensions";
import { SubAssemblyProps } from "./HopperAndTray";
import { InstancedPartGroup, InstanceTransform, mergeTransformedGeometries } from "./geometryUtils";

/**
 * Left Pump Unit:
 * - U-arch motor shroud, merged base plate + risers, merged volute/adapter/ports
 * - Instanced rear (-X) cooling louvers and instanced corner mounting hex bolts
 */
export const LeftPumpUnit: React.FC<SubAssemblyProps> = ({ pivot, materials, mat, detailed }) => {
  const lp = DIMS.leftPump;
  const widthX = lp.shroudMaxX - lp.shroudMinX;
  const heightY = lp.shroudTopY - lp.shroudBottomY;
  const halfZ = lp.shroudDepth * 0.5;
  const lowerH = heightY - halfZ;
  const manifoldY = DIMS.manifoldCenterY - pivot[1];
  const voluteX = lp.voluteCenterX - pivot[0];
  const riserH = lp.shroudBottomY - pivot[1] - lp.plateThickness;
  const plateY = lp.shroudBottomY - pivot[1] - lp.plateThickness * 0.5;
  const riserY = riserH * 0.5;
  const riserSpanX = widthX * 0.42;

  const {
    shroudGeo,
    baseMountGeo,
    voluteGroupGeo,
    clampRingGeo,
    louverGeo,
    louverInstances,
    boltGeo,
    boltInstances,
  } = useMemo(() => {
    // 1. Extruded U-arch shroud
    const shape = new THREE.Shape();
    shape.moveTo(-halfZ, 0);
    shape.lineTo(halfZ, 0);
    shape.lineTo(halfZ, lowerH);
    shape.absarc(0, lowerH, halfZ, 0, Math.PI, false);
    shape.lineTo(-halfZ, 0);
    shape.closePath();

    const sGeo = new THREE.ExtrudeGeometry(shape, {
      depth: widthX,
      bevelEnabled: detailed,
      bevelThickness: detailed ? 0.002 : 0,
      bevelSize: detailed ? 0.002 : 0,
      bevelSegments: 2,
      curveSegments: 28,
    });
    sGeo.rotateY(Math.PI * 0.5);
    sGeo.translate(-widthX * 0.5, lp.shroudBottomY - pivot[1], 0);

    // 2. Merged base plate + twin risers
    const baseGeo = mergeTransformedGeometries([
      {
        geometry: new THREE.BoxGeometry(widthX + 0.012, lp.plateThickness, lp.shroudDepth + 0.022),
        position: [0, plateY, 0],
      },
      {
        geometry: new THREE.BoxGeometry(0.024, riserH, lp.shroudDepth + 0.018),
        position: [-riserSpanX, riserY, 0],
      },
      {
        geometry: new THREE.BoxGeometry(0.024, riserH, lp.shroudDepth + 0.018),
        position: [riserSpanX, riserY, 0],
      },
    ]);

    // 3. Merged volute + adapter + axial suction + tangential conical discharge
    const volGeo = mergeTransformedGeometries([
      {
        geometry: new THREE.CylinderGeometry(0.044, 0.052, 0.026, 24),
        position: [widthX * 0.5 + 0.012, manifoldY, 0],
        rotation: [0, 0, Math.PI * 0.5],
      },
      {
        geometry: new THREE.CylinderGeometry(lp.voluteRadius, lp.voluteRadius, lp.voluteDepthX, 28),
        position: [voluteX, manifoldY, 0],
        rotation: [0, 0, Math.PI * 0.5],
      },
      {
        geometry: new THREE.CylinderGeometry(DIMS.manifoldPipeRadius, DIMS.manifoldPipeRadius, 0.032, 20),
        position: [voluteX + lp.voluteDepthX * 0.5 + 0.015, manifoldY, 0],
        rotation: [0, 0, Math.PI * 0.5],
      },
      {
        geometry: new THREE.CylinderGeometry(DIMS.verticalPipeRadius, 0.011, 0.072, 20),
        position: [voluteX, manifoldY + lp.voluteRadius * 0.8 + 0.034, 0],
      },
    ]);

    // 4. Merged chrome accents (V-band clamp + top discharge ferrule)
    const cParts = [
      {
        geometry: new THREE.CylinderGeometry(lp.voluteRadius + 0.005, lp.voluteRadius + 0.005, 0.016, 28),
        position: [voluteX - lp.voluteDepthX * 0.45, manifoldY, 0] as [number, number, number],
        rotation: [0, 0, Math.PI * 0.5] as [number, number, number],
      },
    ];
    if (detailed) {
      cParts.push({
        geometry: new THREE.CylinderGeometry(DIMS.ferruleRadius, DIMS.ferruleRadius, DIMS.ferruleThickness, 20),
        position: [voluteX, manifoldY + lp.voluteRadius * 0.8 + 0.071, 0],
        rotation: [0, 0, 0],
      });
    }
    const cGeo = mergeTransformedGeometries(cParts);

    // 5. Instanced louvers + corner bolts
    const lGeo = new THREE.BoxGeometry(0.006, 0.004, lp.shroudDepth * 0.48);
    const lInst: InstanceTransform[] = Array.from({ length: lp.louverCount }).map((_, i) => ({
      position: [-widthX * 0.5 - 0.003, lp.shroudBottomY - pivot[1] + heightY * (0.34 + i * 0.068), 0],
      rotation: [0, 0, -0.35],
    }));

    const bGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.005, 6);
    const bInst: InstanceTransform[] = [
      [-widthX * 0.46, -lp.shroudDepth * 0.48],
      [widthX * 0.46, -lp.shroudDepth * 0.48],
      [-widthX * 0.46, lp.shroudDepth * 0.48],
      [widthX * 0.46, lp.shroudDepth * 0.48],
    ].map(([bx, bz]) => ({
      position: [bx, plateY + lp.plateThickness * 0.5 + 0.0025, bz],
    }));

    return {
      shroudGeo: sGeo,
      baseMountGeo: baseGeo,
      voluteGroupGeo: volGeo,
      clampRingGeo: cGeo,
      louverGeo: lGeo,
      louverInstances: lInst,
      boltGeo: bGeo,
      boltInstances: bInst,
    };
  }, [halfZ, lowerH, widthX, heightY, lp, pivot, detailed, manifoldY, voluteX, plateY, riserH, riserY, riserSpanX]);

  useEffect(() => {
    return () => {
      shroudGeo.dispose();
      baseMountGeo.dispose();
      voluteGroupGeo.dispose();
      clampRingGeo.dispose();
    };
  }, [shroudGeo, baseMountGeo, voluteGroupGeo, clampRingGeo]);

  return (
    <group>
      <mesh geometry={shroudGeo} castShadow receiveShadow material={mat(materials.shroudStainless)} />
      <mesh geometry={baseMountGeo} castShadow receiveShadow material={mat(materials.brushedStainless)} />
      <mesh geometry={voluteGroupGeo} castShadow receiveShadow material={mat(materials.polishedStainless)} />
      <mesh geometry={clampRingGeo} castShadow receiveShadow material={mat(materials.chromeAccent)} />

      {/* Recessed louver dark cavity */}
      <mesh
        position={[-widthX * 0.5 - 0.001, lp.shroudBottomY - pivot[1] + heightY * 0.52, 0]}
        material={mat(materials.louverInterior)}
      >
        <boxGeometry args={[0.004, heightY * 0.48, lp.shroudDepth * 0.52]} />
      </mesh>

      <InstancedPartGroup
        geometry={louverGeo}
        material={mat(materials.shroudStainless)}
        instances={louverInstances}
        receiveShadow={false}
      />

      {detailed && (
        <InstancedPartGroup
          geometry={boltGeo}
          material={mat(materials.chromeAccent)}
          instances={boltInstances}
          receiveShadow={false}
        />
      )}
    </group>
  );
};
