import React, { useEffect, useMemo } from "react";
import * as THREE from "three";
import { DIMS } from "./dimensions";
import { SubAssemblyProps } from "./HopperAndTray";
import { InstancedPartGroup, InstanceTransform, mergeTransformedGeometries } from "./geometryUtils";

/**
 * Right Pump Unit:
 * - U-arch motor shroud along Z, mounting base plate, merged volute/ports
 * - Instanced front (+Z) louvers, instanced standoff feet, instanced corner hex bolts
 */
export const RightPumpUnit: React.FC<SubAssemblyProps> = ({ pivot, materials, mat, detailed }) => {
  const rp = DIMS.rightPump;
  const widthX = rp.shroudMaxX - rp.shroudMinX;
  const heightY = rp.shroudTopY - rp.shroudBottomY;
  const halfX = widthX * 0.5;
  const lowerH = heightY - halfX;
  const manifoldY = DIMS.manifoldCenterY - pivot[1];
  const voluteZ = rp.voluteCenterZ - pivot[2];
  const standoffY = rp.standoffHeight * 0.5;
  const plateY = rp.standoffHeight + rp.plateThickness * 0.5;
  const plateW = widthX + rp.plateMarginX * 2;
  const plateD = rp.shroudLengthZ + 0.028;

  const {
    shroudGeo,
    voluteGroupGeo,
    chromeRingGeo,
    louverGeo,
    louverInstances,
    standoffGeo,
    standoffInstances,
    boltGeo,
    boltInstances,
  } = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-halfX, 0);
    shape.lineTo(halfX, 0);
    shape.lineTo(halfX, lowerH);
    shape.absarc(0, lowerH, halfX, 0, Math.PI, false);
    shape.lineTo(-halfX, 0);
    shape.closePath();

    const sGeo = new THREE.ExtrudeGeometry(shape, {
      depth: rp.shroudLengthZ,
      bevelEnabled: detailed,
      bevelThickness: detailed ? 0.002 : 0,
      bevelSize: detailed ? 0.002 : 0,
      bevelSegments: 2,
      curveSegments: 28,
    });
    sGeo.translate(0, rp.shroudBottomY - pivot[1], -rp.shroudLengthZ * 0.5);

    const volGeo = mergeTransformedGeometries([
      {
        geometry: new THREE.CylinderGeometry(rp.voluteRadius, rp.voluteRadius, rp.voluteLengthZ, 28),
        position: [0, manifoldY, voluteZ],
        rotation: [Math.PI * 0.5, 0, 0],
      },
      {
        geometry: new THREE.CylinderGeometry(DIMS.manifoldPipeRadius, DIMS.manifoldPipeRadius, 0.055, 20),
        position: [-halfX - 0.01, manifoldY, -pivot[2]],
        rotation: [0, 0, Math.PI * 0.5],
      },
      {
        geometry: new THREE.CylinderGeometry(DIMS.manifoldPipeRadius, DIMS.manifoldPipeRadius, 0.036, 20),
        position: [0, manifoldY, voluteZ - rp.voluteLengthZ * 0.5 - 0.018],
        rotation: [Math.PI * 0.5, 0, 0],
      },
    ]);

    const cGeo = mergeTransformedGeometries([
      {
        geometry: new THREE.CylinderGeometry(rp.voluteRadius + 0.005, rp.voluteRadius + 0.005, 0.016, 28),
        position: [0, manifoldY, voluteZ + rp.voluteLengthZ * 0.36],
        rotation: [Math.PI * 0.5, 0, 0],
      },
      {
        geometry: new THREE.CylinderGeometry(DIMS.ferruleRadius, DIMS.ferruleRadius, DIMS.ferruleThickness, 20),
        position: [0, manifoldY, voluteZ - rp.voluteLengthZ * 0.5 - 0.036],
        rotation: [Math.PI * 0.5, 0, 0],
      },
      {
        geometry: new THREE.TorusGeometry(widthX * 0.32, 0.0012, 8, 28),
        position: [0, rp.shroudBottomY - pivot[1] + heightY * 0.36, rp.shroudLengthZ * 0.5 + 0.001],
        rotation: [0, 0, 0],
      },
    ]);

    const lGeo = new THREE.BoxGeometry(widthX * 0.48, 0.004, 0.006);
    const lInst: InstanceTransform[] = Array.from({ length: rp.louverCount }).map((_, i) => ({
      position: [0, rp.shroudBottomY - pivot[1] + heightY * (0.5 + i * 0.062), rp.shroudLengthZ * 0.5 + 0.003],
      rotation: [0.35, 0, 0],
    }));

    const stGeo = new THREE.CylinderGeometry(0.007, 0.007, rp.standoffHeight, 12);
    const stInst: InstanceTransform[] = [
      [-halfX * 0.65, -rp.shroudLengthZ * 0.36],
      [halfX * 0.65, -rp.shroudLengthZ * 0.36],
      [-halfX * 0.65, rp.shroudLengthZ * 0.36],
      [halfX * 0.65, rp.shroudLengthZ * 0.36],
    ].map(([sx, sz]) => ({
      position: [sx, standoffY, sz],
    }));

    const bGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.005, 6);
    const bInst: InstanceTransform[] = [
      [-plateW * 0.42, -plateD * 0.4],
      [plateW * 0.42, -plateD * 0.4],
      [-plateW * 0.42, plateD * 0.4],
      [plateW * 0.42, plateD * 0.4],
    ].map(([bx, bz]) => ({
      position: [bx - rp.plateMarginX * 0.35, plateY + rp.plateThickness * 0.5 + 0.0025, bz],
    }));

    return {
      shroudGeo: sGeo,
      voluteGroupGeo: volGeo,
      chromeRingGeo: cGeo,
      louverGeo: lGeo,
      louverInstances: lInst,
      standoffGeo: stGeo,
      standoffInstances: stInst,
      boltGeo: bGeo,
      boltInstances: bInst,
    };
  }, [halfX, lowerH, widthX, heightY, rp, pivot, detailed, manifoldY, voluteZ, standoffY, plateY, plateW, plateD]);

  useEffect(() => {
    return () => {
      shroudGeo.dispose();
      voluteGroupGeo.dispose();
      chromeRingGeo.dispose();
    };
  }, [shroudGeo, voluteGroupGeo, chromeRingGeo]);

  return (
    <group>
      <mesh geometry={shroudGeo} castShadow receiveShadow material={mat(materials.shroudStainless)} />
      <mesh
        position={[-rp.plateMarginX * 0.35, plateY, 0]}
        castShadow
        receiveShadow
        material={mat(materials.brushedStainless)}
      >
        <boxGeometry args={[plateW, rp.plateThickness, plateD]} />
      </mesh>
      <mesh geometry={voluteGroupGeo} castShadow receiveShadow material={mat(materials.polishedStainless)} />
      {detailed && (
        <mesh geometry={chromeRingGeo} castShadow receiveShadow material={mat(materials.chromeAccent)} />
      )}

      {/* Recessed louver dark cavity */}
      <mesh
        position={[0, rp.shroudBottomY - pivot[1] + heightY * 0.63, rp.shroudLengthZ * 0.5 + 0.001]}
        material={mat(materials.louverInterior)}
      >
        <boxGeometry args={[widthX * 0.52, heightY * 0.34, 0.004]} />
      </mesh>

      <InstancedPartGroup
        geometry={louverGeo}
        material={mat(materials.shroudStainless)}
        instances={louverInstances}
        receiveShadow={false}
      />
      <InstancedPartGroup
        geometry={standoffGeo}
        material={mat(materials.brushedStainless)}
        instances={standoffInstances}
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
