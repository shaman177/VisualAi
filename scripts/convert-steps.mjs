import fs from "node:fs";
import path from "node:path";
import occtimportjs from "occt-import-js";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Minimal FileReader polyfill for Three.js GLTFExporter binary mode in Node.js
globalThis.FileReader = class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend?.();
      this.onload?.({ target: this });
    });
  }
};

function buildBufferGeometry(meshData) {
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(new Float32Array(meshData.attributes.position.array), 3);
  geo.setAttribute("position", posAttr);

  if (meshData.attributes.normal?.array) {
    const normAttr = new THREE.BufferAttribute(new Float32Array(meshData.attributes.normal.array), 3);
    geo.setAttribute("normal", normAttr);
  }
  if (meshData.index?.array) {
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(meshData.index.array), 1));
  }
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  if (nonIndexed !== geo) geo.dispose();
  if (!nonIndexed.getAttribute("normal")) {
    nonIndexed.computeVertexNormals();
  }
  return nonIndexed;
}

function mergeMeshList(meshes, indices, transformMatrix) {
  const parts = indices.map((idx) => {
    const g = buildBufferGeometry(meshes[idx]);
    if (transformMatrix) {
      g.applyMatrix4(transformMatrix);
    }
    return g;
  });
  if (parts.length === 1) return parts[0];
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error("Failed to merge STEP geometries");
  }
  return merged;
}

async function exportSceneToGlb(scene, outPath) {
  const exporter = new GLTFExporter();
  const arrayBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      scene,
      (res) => resolve(res),
      (err) => reject(err),
      { binary: true }
    );
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(arrayBuffer));
}

function printBounds(label, root) {
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  console.log(label, {
    min: box.min.toArray().map((n) => +n.toFixed(4)),
    max: box.max.toArray().map((n) => +n.toFixed(4)),
    size: size.toArray().map((n) => +n.toFixed(4)),
    center: center.toArray().map((n) => +n.toFixed(4)),
  });
}

async function convertChlf(occt) {
  const buf = fs.readFileSync("references/CHLF(T)12-20.STEP");
  const res = occt.ReadStepFile(buf, {
    linearUnit: "meter",
    linearDeflectionType: "bounding_box_ratio",
    linearDeflection: 0.0008,
    angularDeflection: 0.25,
  });
  if (!res.success) throw new Error("Failed to read CHLF(T)12-20.STEP");

  // Raw bounds: X [-0.200, 0.195], Y [0, 0.243], Z [-0.0755, 0.0755]
  // Center X slightly (+0.0025) so assembly is centered at X=0, Z=0 on floor Y=0
  const xform = new THREE.Matrix4().makeTranslation(0.0025, 0, 0);

  const scene = new THREE.Scene();
  scene.name = "chlf_12_20";

  const addPart = (groupName, materialKey, meshIndices) => {
    let grp = scene.getObjectByName(groupName);
    if (!grp) {
      grp = new THREE.Group();
      grp.name = groupName;
      scene.add(grp);
    }
    const geo = mergeMeshList(res.meshes, meshIndices, xform);
    const mesh = new THREE.Mesh(geo);
    mesh.name = groupName;
    mesh.userData = { materialKey };
    grp.add(mesh);
  };

  // Sub-assemblies from STEP hierarchy:
  // 0: CHLFT_pod_CHLF(T)12-20 (Mounting Base)
  // 4: CHFLT_prot_CHLF(T)12-20 casing (Pump Head & Casing)
  // 1..3: CHFLT_prot_CHLF(T)12-20 port plugs (Port Plugs & Fittings)
  // 5: ED_B14_CHLFT_YE2-80M2-2 (1.1) (Electric Motor)
  addPart("mountingBase", "brushedStainless", [0]);
  addPart("pumpCasing", "polishedStainless", [4]);
  addPart("portPlugs", "chromeAccent", [1, 2, 3]);
  addPart("electricMotor", "shroudStainless", [5]);

  printBounds("CHLF(T)12-20", scene);
  await exportSceneToGlb(scene, "public/models/chlf-t-12-20.glb");
}

async function convertNis(occt) {
  const buf = fs.readFileSync("references/NIS(F)50-32-160_0.55.STEP");
  const res = occt.ReadStepFile(buf, {
    linearUnit: "meter",
    linearDeflectionType: "bounding_box_ratio",
    linearDeflection: 0.0008,
    angularDeflection: 0.25,
  });
  if (!res.success) throw new Error("Failed to read NIS(F)50-32-160_0.55.STEP");

  // Raw bounds: X [-0.168, 0.168], Y [-0.212, 0.160], Z [-0.403, 0.080]
  // Shift Y by +0.212 (minY=0), center Z by +0.1615 (centerZ=0), then rotate +90deg around Y
  // so motor (-Z) sits on -X and pump volute (+Z) sits on +X, matching CHLF(T)12-20 orientation.
  const translate = new THREE.Matrix4().makeTranslation(0, 0.212, 0.1615);
  const rotate = new THREE.Matrix4().makeRotationY(Math.PI * 0.5);
  const xform = new THREE.Matrix4().multiplyMatrices(rotate, translate);

  const scene = new THREE.Scene();
  scene.name = "nis_50_32_160";

  const addPart = (groupName, materialKey, meshIndices) => {
    let grp = scene.getObjectByName(groupName);
    if (!grp) {
      grp = new THREE.Group();
      grp.name = groupName;
      scene.add(grp);
    }
    const geo = mergeMeshList(res.meshes, meshIndices, xform);
    const mesh = new THREE.Mesh(geo);
    mesh.name = groupName;
    mesh.userData = { materialKey };
    grp.add(mesh);
  };

  // Sub-assemblies from STEP hierarchy:
  // 9: NIS(F)50-32_gr (Base Frame)
  // 17: NIS(F)50-32_fon (Lantern Adapter Bracket)
  // 0..8: NIS(F)50-32_prot (0 = volute casing, 1..8 = flange bolts)
  // 10..16: ED_B35_0.37_7.5_YE2-80M1-4 (0.55) (16 = motor, 10..15 = mounting bolts)
  addPart("baseFrame", "brushedStainless", [9]);
  addPart("adapterBracket", "brushedStainless", [17]);
  addPart("pumpVolute", "polishedStainless", [0]);
  addPart("pumpVolute", "chromeAccent", [1, 2, 3, 4, 5, 6, 7, 8]);
  addPart("electricMotor", "shroudStainless", [16]);
  addPart("electricMotor", "chromeAccent", [10, 11, 12, 13, 14, 15]);

  printBounds("NIS(F)50-32-160 (0.55)", scene);
  await exportSceneToGlb(scene, "public/models/nis-f-50-32-160.glb");
}

async function main() {
  const occt = await occtimportjs();
  await convertChlf(occt);
  await convertNis(occt);
  console.log("Conversion complete.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
