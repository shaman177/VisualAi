import React, { useEffect, useMemo } from "react";
import * as THREE from "three";
import { DIMS } from "./dimensions";
import { SubAssemblyProps } from "./HopperAndTray";
import { mergeTransformedGeometries } from "./geometryUtils";

/**
 * Control Switch Box mounted on the front face of the front-right leg:
 * Merges static geometry by material (enclosure, chrome bezels, black caps).
 */
export const ControlSwitchBox: React.FC<SubAssemblyProps> = ({ materials, mat, detailed }) => {
  const cb = DIMS.controlBox;
  const frontFaceZ = cb.depth * 0.5;

  const { enclosureGeo, chromeGeo, blackGeo } = useMemo(() => {
    const cGeo = mergeTransformedGeometries([
      {
        geometry: new THREE.CylinderGeometry(0.012, 0.013, 0.008, 20),
        position: [0, cb.height * 0.28, frontFaceZ + 0.003],
        rotation: [Math.PI * 0.5, 0, 0],
      },
      {
        geometry: new THREE.CylinderGeometry(0.012, 0.013, 0.008, 20),
        position: [0, cb.height * 0.06, frontFaceZ + 0.003],
        rotation: [Math.PI * 0.5, 0, 0],
      },
      {
        geometry: new THREE.CylinderGeometry(0.0085, 0.0085, 0.008, 18),
        position: [0, cb.height * 0.06, frontFaceZ + 0.009],
        rotation: [Math.PI * 0.5, 0, 0],
      },
      {
        geometry: new THREE.CylinderGeometry(0.019, 0.02, 0.008, 24),
        position: [0, -cb.height * 0.25, frontFaceZ + 0.003],
        rotation: [Math.PI * 0.5, 0, 0],
      },
    ]);

    const bGeo = mergeTransformedGeometries([
      {
        geometry: new THREE.CylinderGeometry(0.0085, 0.0085, 0.008, 18),
        position: [0, cb.height * 0.28, frontFaceZ + 0.009],
        rotation: [Math.PI * 0.5, 0, 0],
      },
      {
        geometry: new THREE.CylinderGeometry(0.014, 0.015, 0.016, 24),
        position: [0, -cb.height * 0.25, frontFaceZ + 0.014],
        rotation: [Math.PI * 0.5, 0, 0],
      },
    ]);

    return {
      enclosureGeo: mergeTransformedGeometries(
        detailed
          ? [
              { geometry: new THREE.BoxGeometry(cb.width, cb.height, cb.depth) },
              {
                geometry: new THREE.BoxGeometry(cb.width - 0.008, cb.height - 0.008, 0.003),
                position: [0, 0, frontFaceZ + 0.0015],
              },
            ]
          : [{ geometry: new THREE.BoxGeometry(cb.width, cb.height, cb.depth) }]
      ),
      chromeGeo: cGeo,
      blackGeo: bGeo,
    };
  }, [cb.width, cb.height, cb.depth, frontFaceZ, detailed]);

  useEffect(() => {
    return () => {
      enclosureGeo.dispose();
      chromeGeo.dispose();
      blackGeo.dispose();
    };
  }, [enclosureGeo, chromeGeo, blackGeo]);

  return (
    <group>
      <mesh geometry={enclosureGeo} castShadow receiveShadow material={mat(materials.brushedStainless)} />
      <mesh geometry={chromeGeo} castShadow material={mat(materials.chromeAccent)} />
      <mesh geometry={blackGeo} castShadow material={mat(materials.rubberBlack)} />
    </group>
  );
};
