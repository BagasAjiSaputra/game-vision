"use client";

import * as THREE from "three";

export interface PerfProfile {
  isLowEnd: boolean;
  dpr: number;
  poseIntervalMs: number;
  buildingsPerSide: number;
  cloudSegments: number;
  sparkleCount: number;
  maxTextureSize: number;
}

let cachedProfile: PerfProfile | null = null;

function detectLowEndDevice(): boolean {
  if (typeof window === "undefined") return true;

  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;

  // Check GPU renderer string safely via a temporary WebGL context
  let isIntegratedOrSoftware = false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGLRenderingContext | null) ||
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (gl) {
      const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
      if (debugInfo) {
        const renderer = String(
          gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || ""
        ).toLowerCase();
        if (
          /intel|uhd|hd graphics|iris|swiftshader|llvmpipe|software|basic render|radeon\(tm\) graphics|vega 3|vega 6|vega 8|mali|adreno/.test(
            renderer
          )
        ) {
          isIntegratedOrSoftware = true;
        }
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    // Ignore probe errors and fall back to core/memory heuristic
  }

  return isIntegratedOrSoftware || cores <= 8 || (typeof mem === "number" && mem <= 8);
}

export function getPerfProfile(): PerfProfile {
  if (cachedProfile) return cachedProfile;

  const isLowEnd = detectLowEndDevice();
  const nativeDpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;

  cachedProfile = isLowEnd
    ? {
        isLowEnd: true,
        dpr: Math.min(nativeDpr, 0.85),
        poseIntervalMs: 60, // ~16-17 Hz AI inference — responsive while keeping CPU cool
        buildingsPerSide: 12, // 24 total buildings — fills full fog range (z <= -90)
        cloudSegments: 8,
        sparkleCount: 50,
        maxTextureSize: 512,
      }
    : {
        isLowEnd: false,
        dpr: Math.min(nativeDpr, 1.25),
        poseIntervalMs: 45, // ~22 Hz AI inference
        buildingsPerSide: 14,
        cloudSegments: 12,
        sparkleCount: 90,
        maxTextureSize: 1024,
      };

  return cachedProfile;
}

const downscaledTextureCache = new WeakMap<THREE.Texture, THREE.Texture>();

function downscaleTextureIfNeeded(
  tex: THREE.Texture | null | undefined,
  maxSize: number
): THREE.Texture | null {
  if (!tex) return null;
  const cached = downscaledTextureCache.get(tex);
  if (cached) return cached;

  const img = tex.image as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap
    | undefined;
  if (!img || typeof document === "undefined") {
    downscaledTextureCache.set(tex, tex);
    return tex;
  }

  const w = img.width || 0;
  const h = img.height || 0;
  if (w <= maxSize && h <= maxSize) {
    tex.anisotropy = 1;
    downscaledTextureCache.set(tex, tex);
    return tex;
  }

  try {
    const scale = maxSize / Math.max(w, h);
    const nw = Math.max(1, Math.round(w * scale));
    const nh = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = nw;
    canvas.height = nh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return tex;

    ctx.drawImage(img as CanvasImageSource, 0, 0, nw, nh);
    const smallTex = new THREE.CanvasTexture(canvas);
    smallTex.flipY = tex.flipY;
    smallTex.wrapS = tex.wrapS;
    smallTex.wrapT = tex.wrapT;
    smallTex.colorSpace = tex.colorSpace;
    smallTex.anisotropy = 1;
    smallTex.generateMipmaps = true;
    smallTex.minFilter = THREE.LinearMipmapLinearFilter;
    smallTex.needsUpdate = true;

    downscaledTextureCache.set(tex, smallTex);
    return smallTex;
  } catch {
    return tex;
  }
}

const simplifiedMaterialCache = new WeakMap<THREE.Material, THREE.Material>();

function toLightweightMaterial(
  mat: THREE.Material,
  maxTextureSize: number
): THREE.Material {
  const cached = simplifiedMaterialCache.get(mat);
  if (cached) return cached;

  if (
    mat instanceof THREE.MeshStandardMaterial ||
    mat instanceof THREE.MeshPhysicalMaterial
  ) {
    const lite = new THREE.MeshLambertMaterial({
      color: mat.color.clone(),
      map: downscaleTextureIfNeeded(mat.map, maxTextureSize),
      emissive: mat.emissive.clone(),
      emissiveIntensity: mat.emissiveIntensity,
      transparent: mat.transparent,
      opacity: mat.opacity,
      side: mat.side,
      vertexColors: mat.vertexColors,
      alphaTest: mat.alphaTest,
      fog: mat.fog,
    });
    lite.name = mat.name;
    simplifiedMaterialCache.set(mat, lite);
    return lite;
  }

  return mat;
}

/**
 * Optimizes a loaded GLTF scene for low-end / integrated GPUs:
 * - Disables expensive shadow flags
 * - Optionally replaces PBR MeshStandardMaterial with fast MeshLambertMaterial
 * - Downscales oversized textures (e.g. 2048px -> 512px) to cut VRAM & fill-rate cost
 */
export function optimizeGLTFScene(
  root: THREE.Object3D,
  options: { maxTextureSize?: number; simplifyMaterials?: boolean } = {}
) {
  const { maxTextureSize = 512, simplifyMaterials = true } = options;

  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;

      if (simplifyMaterials && mesh.material) {
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) =>
            toLightweightMaterial(m, maxTextureSize)
          );
        } else {
          mesh.material = toLightweightMaterial(mesh.material, maxTextureSize);
        }
      }
    }
  });
}

