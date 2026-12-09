import * as THREE from "three";

export interface MachineMaterials {
  brushedStainless: THREE.MeshStandardMaterial;
  polishedStainless: THREE.MeshStandardMaterial;
  shroudStainless: THREE.MeshStandardMaterial;
  rubberBlack: THREE.MeshStandardMaterial;
  louverInterior: THREE.MeshStandardMaterial;
  chromeAccent: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/**
 * Creates shared PBR materials calibrated to sampled reference pixels from large*.png:
 * - brushedStainless: #b8b6b4 (legs/rails/tray/hopper median RGB ~184-188)
 * - shroudStainless:  #a3a09e (pump shrouds median RGB ~158-165)
 * - polishedStainless:#c4c5c7 (sanitary pipes & tri-clamps median RGB ~191-196)
 * - rubberBlack:      #1c1d1f (leveling feet, gaskets, valve grip, rotary knob)
 * - louverInterior:   #121315 (recessed louver backing)
 */
export function createMachineMaterials(mode: "final" | "blockout" = "final"): MachineMaterials {
  if (mode === "blockout") {
    const brushedStainless = new THREE.MeshStandardMaterial({
      color: "#b4b4b6",
      metalness: 0.25,
      roughness: 0.65,
    });
    const polishedStainless = new THREE.MeshStandardMaterial({
      color: "#c8c8ca",
      metalness: 0.25,
      roughness: 0.6,
    });
    const shroudStainless = new THREE.MeshStandardMaterial({
      color: "#9f9fa2",
      metalness: 0.25,
      roughness: 0.65,
    });
    const rubberBlack = new THREE.MeshStandardMaterial({
      color: "#222325",
      metalness: 0.05,
      roughness: 0.85,
    });
    const louverInterior = new THREE.MeshStandardMaterial({
      color: "#141517",
      metalness: 0.05,
      roughness: 0.9,
    });
    const chromeAccent = new THREE.MeshStandardMaterial({
      color: "#d4d5d8",
      metalness: 0.3,
      roughness: 0.5,
    });
    return {
      brushedStainless,
      polishedStainless,
      shroudStainless,
      rubberBlack,
      louverInterior,
      chromeAccent,
      dispose: () => {
        brushedStainless.dispose();
        polishedStainless.dispose();
        shroudStainless.dispose();
        rubberBlack.dispose();
        louverInterior.dispose();
        chromeAccent.dispose();
      },
    };
  }

  const brushedStainless = new THREE.MeshStandardMaterial({
    color: "#c2c0be",
    metalness: 0.78,
    roughness: 0.28,
    envMapIntensity: 0.95,
  });

  const shroudStainless = new THREE.MeshStandardMaterial({
    color: "#b0aeac",
    metalness: 0.76,
    roughness: 0.31,
    envMapIntensity: 0.9,
  });

  const polishedStainless = new THREE.MeshStandardMaterial({
    color: "#cccdcf",
    metalness: 0.91,
    roughness: 0.16,
    envMapIntensity: 1.1,
  });

  const rubberBlack = new THREE.MeshStandardMaterial({
    color: "#1c1d1f",
    metalness: 0.05,
    roughness: 0.82,
    envMapIntensity: 0.35,
  });

  const louverInterior = new THREE.MeshStandardMaterial({
    color: "#101113",
    metalness: 0.15,
    roughness: 0.78,
    envMapIntensity: 0.2,
  });

  const chromeAccent = new THREE.MeshStandardMaterial({
    color: "#d4d6d9",
    metalness: 0.96,
    roughness: 0.11,
    envMapIntensity: 1.15,
  });

  return {
    brushedStainless,
    polishedStainless,
    shroudStainless,
    rubberBlack,
    louverInterior,
    chromeAccent,
    dispose: () => {
      brushedStainless.dispose();
      shroudStainless.dispose();
      polishedStainless.dispose();
      rubberBlack.dispose();
      louverInterior.dispose();
      chromeAccent.dispose();
    },
  };
}

export function createSelectHighlightMaterial(
  base: THREE.MeshStandardMaterial
): THREE.MeshStandardMaterial {
  const mat = base.clone();
  mat.emissive = new THREE.Color("#2a6df4");
  mat.emissiveIntensity = 0.35;
  return mat;
}

export type HighlightTone = "selected" | "hover" | "emergency" | "workorder" | "inspection" | "fault";

export function createHighlightMaterial(
  base: THREE.MeshStandardMaterial,
  tone: HighlightTone
): THREE.MeshStandardMaterial {
  const mat = base.clone();
  const palette: Record<HighlightTone, { color: string; intensity: number }> = {
    selected: { color: "#0f6b8e", intensity: 0.4 },
    hover: { color: "#5cc4e4", intensity: 0.22 },
    emergency: { color: "#c4262e", intensity: 0.4 },
    workorder: { color: "#a15c00", intensity: 0.36 },
    inspection: { color: "#4a55b8", intensity: 0.36 },
    fault: { color: "#ef4444", intensity: 0.65 },
  };
  const cfg = palette[tone];
  mat.emissive = new THREE.Color(cfg.color);
  mat.emissiveIntensity = cfg.intensity;
  return mat;
}
