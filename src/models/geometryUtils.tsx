import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface GeometryPart {
  geometry: THREE.BufferGeometry;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}

/**
 * Transforms and merges a list of BufferGeometries into one static BufferGeometry,
 * converting to non-indexed geometries with matched attributes and disposing intermediates.
 */
export function mergeTransformedGeometries(parts: GeometryPart[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  const mat4 = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();

  for (const part of parts) {
    const base = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    if (!base.getAttribute("normal")) {
      base.computeVertexNormals();
    }
    // Strip UV/tangent mismatches so mergeGeometries never rejects heterogeneous primitives
    for (const attr of Object.keys(base.attributes)) {
      if (attr !== "position" && attr !== "normal") {
        base.deleteAttribute(attr);
      }
    }
    pos.set(...(part.position ?? [0, 0, 0]));
    euler.set(...(part.rotation ?? [0, 0, 0]));
    quat.setFromEuler(euler);
    scl.set(...(part.scale ?? [1, 1, 1]));
    mat4.compose(pos, quat, scl);
    base.applyMatrix4(mat4);
    prepared.push(base);
    part.geometry.dispose();
  }

  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) {
    return new THREE.BufferGeometry();
  }
  return merged;
}

export interface InstanceTransform {
  position: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}

export interface InstancedPartGroupProps {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  instances: InstanceTransform[];
  castShadow?: boolean;
  receiveShadow?: boolean;
}

/**
 * Renders repeated identical parts (feet, louvers, clamp rings, bolts) as a single InstancedMesh draw call.
 */
export const InstancedPartGroup: React.FC<InstancedPartGroupProps> = ({
  geometry,
  material,
  instances,
  castShadow = true,
  receiveShadow = true,
}) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    instances.forEach((inst, i) => {
      dummy.position.set(...inst.position);
      dummy.rotation.set(...(inst.rotation ?? [0, 0, 0]));
      dummy.scale.set(...(inst.scale ?? [1, 1, 1]));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [instances, dummy]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, instances.length]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  );
};
