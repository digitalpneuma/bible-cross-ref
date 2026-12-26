import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshSurfaceSampler } from 'three/examples/jsm/math/MeshSurfaceSampler.js';

// Present in Three.js 0.186.1 at runtime, but missing from @types/three.
declare module 'three/examples/jsm/math/MeshSurfaceSampler.js' {
  interface MeshSurfaceSampler {
    setRandomGenerator(randomFunction: () => number): this;
  }
}

export type BrainRegion = 'frontal' | 'parietal' | 'occipital' | 'temporal' | 'cerebellum';
export type DebugView = 'top' | 'side' | 'front';
export type BrainModelConfig = {
  file: string;
  pointCount: number;
  smallScreenPointCount: number;
  smallScreenWidth: number;
  longestDimension: number;
  rotationY: number;
  pointSize: number;
  opacity: number;
  textureStrength: number;
  brightnessPower: number;
  creaseBrightness: number;
  creaseSize: number;
  nodeOffset: number;
  samplingSeed: number;
  nodeSampleAttempts: number;
  boundsTolerance: number;
  surfaceTolerance: number;
  regions: {
    cerebellumMaxY: number;
    cerebellumMaxX: number;
    frontalMinX: number;
    occipitalMaxX: number;
    temporalMaxY: number;
    temporalMinAbsZ: number;
    blendWidth: number;
  };
};
type Anchor = { position: THREE.Vector3; surface: THREE.Vector3; normal: THREE.Vector3 };
type RegionColors = Record<BrainRegion, string>;

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function seededRandom(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function regionAt(point: THREE.Vector3, config: BrainModelConfig): BrainRegion {
  const r = config.regions;
  if (point.y < r.cerebellumMaxY && point.x < r.cerebellumMaxX) return 'cerebellum';
  if (point.x > r.frontalMinX) return 'frontal';
  if (point.x < r.occipitalMaxX) return 'occipital';
  if (point.y < r.temporalMaxY && Math.abs(point.z) > r.temporalMinAbsZ) return 'temporal';
  return 'parietal';
}

function regionColor(point: THREE.Vector3, config: BrainModelConfig, colors: Record<BrainRegion, THREE.Color>) {
  const r = config.regions;
  const above = (value: number, edge: number) =>
    THREE.MathUtils.smoothstep(value, edge - r.blendWidth, edge + r.blendWidth);
  const weights: Array<[BrainRegion, number]> = [
    ['cerebellum', (1 - above(point.y, r.cerebellumMaxY)) * (1 - above(point.x, r.cerebellumMaxX))],
    ['frontal', above(point.x, r.frontalMinX)],
    ['occipital', 1 - above(point.x, r.occipitalMaxX)],
    ['temporal', (1 - above(point.y, r.temporalMaxY)) * above(Math.abs(point.z), r.temporalMinAbsZ)],
  ];
  const color = new THREE.Color(0, 0, 0);
  let remaining = 1;
  weights.forEach(([region, weight]) => {
    color.add(colors[region].clone().multiplyScalar(remaining * weight));
    remaining *= 1 - weight;
  });
  color.add(colors.parietal.clone().multiplyScalar(remaining));
  return color;
}

function textureReader(texture: THREE.Texture) {
  const image = texture.image as HTMLImageElement | ImageBitmap;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || !canvas.width || !canvas.height) throw new Error('Cannot read the brain base-color texture.');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  texture.updateMatrix();
  const transformed = new THREE.Vector2();
  return (uv: THREE.Vector2) => {
    texture.transformUv(transformed.copy(uv));
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(transformed.x * canvas.width)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(transformed.y * canvas.height)));
    const index = (y * canvas.width + x) * 4;
    return (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) / 255;
  };
}

function pointMaterial(config: BrainModelConfig) {
  return new THREE.ShaderMaterial({
    transparent: true,
    vertexColors: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { viewportHeight: { value: 600 }, opacity: { value: config.opacity } },
    vertexShader: `
      attribute float pointSize;
      uniform float viewportHeight;
      varying vec3 pointColor;
      void main() {
        pointColor = color;
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewPosition;
        gl_PointSize = clamp(pointSize * viewportHeight * 0.5 * projectionMatrix[1][1]
          / max(1.0, -viewPosition.z), 0.6, 14.0);
      }
    `,
    fragmentShader: `
      uniform float opacity;
      varying vec3 pointColor;
      void main() {
        float radius = length(gl_PointCoord - vec2(0.5)) * 2.0;
        if (radius >= 1.0) discard;
        float glow = exp(-4.5 * radius * radius) * (1.0 - smoothstep(0.65, 1.0, radius));
        gl_FragColor = vec4(pointColor, glow * opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

function projection(bounds: THREE.Box3, view: DebugView) {
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const width = view === 'front' ? size.z : size.x;
  const height = view === 'top' ? size.z : size.y;
  const scale = Math.min(820 / width, 480 / height);
  return (point: { x: number; y: number; z: number }) => ({
    x: 500 + (view === 'front' ? point.z - center.z : point.x - center.x) * scale,
    y: 300 + (view === 'top' ? point.z - center.z : center.y - point.y) * scale,
    scale,
  });
}

export type BrainSurface = Awaited<ReturnType<typeof loadBrainModel>>;

export async function loadBrainModel(config: BrainModelConfig, regionColors: RegionColors) {
  const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${config.file}`);
  gltf.scene.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  gltf.scene.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
  if (meshes.length !== 1) throw new Error(`Expected one brain mesh, found ${meshes.length}.`);
  const source = meshes[0];
  const sourceMaterial = Array.isArray(source.material) ? source.material[0] : source.material;
  const map = (sourceMaterial as THREE.MeshStandardMaterial).map;
  if (!map || !source.geometry.getAttribute('uv')) throw new Error('Brain mesh requires a base-color texture and UVs.');
  const brightnessAt = textureReader(map);
  // Bake the GLTF hierarchy, but keep the author's raw +X-front coordinates for region tests.
  const geometry = source.geometry.clone().applyMatrix4(source.matrixWorld);
  geometry.computeBoundingBox();
  const rawBounds = geometry.boundingBox!.clone();
  const center = rawBounds.getCenter(new THREE.Vector3());
  const rawSize = rawBounds.getSize(new THREE.Vector3());
  const scale = config.longestDimension / Math.max(rawSize.x, rawSize.y, rawSize.z);
  const transform = new THREE.Matrix4().makeRotationY(config.rotationY)
    .multiply(new THREE.Matrix4().makeScale(scale, scale, scale))
    .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
  const normalTransform = new THREE.Matrix3().getNormalMatrix(transform);
  const bounds = rawBounds.clone().applyMatrix4(transform);
  const sampler = new MeshSurfaceSampler(new THREE.Mesh(geometry, sourceMaterial)).build();
  sampler.setRandomGenerator(seededRandom(config.samplingSeed));
  const count = window.innerWidth < config.smallScreenWidth ? config.smallScreenPointCount : config.pointCount;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const palette = Object.fromEntries(Object.entries(regionColors).map(([key, value]) => [key, new THREE.Color(value)])) as Record<BrainRegion, THREE.Color>;
  const point = new THREE.Vector3(), normal = new THREE.Vector3(), uv = new THREE.Vector2();
  const sampleBounds = new THREE.Box3();
  let minBrightness = 1, maxBrightness = 0;
  for (let index = 0; index < count; index += 1) {
    sampler.sample(point, normal, undefined, uv);
    const brightness = brightnessAt(uv);
    minBrightness = Math.min(minBrightness, brightness);
    maxBrightness = Math.max(maxBrightness, brightness);
    const ridge = Math.pow(brightness, config.brightnessPower);
    const shade = THREE.MathUtils.lerp(1,
      THREE.MathUtils.lerp(config.creaseBrightness, 1, ridge), config.textureStrength);
    const color = regionColor(point, config, palette).multiplyScalar(shade);
    point.applyMatrix4(transform);
    sampleBounds.expandByPoint(point);
    point.toArray(positions, index * 3);
    color.toArray(colors, index * 3);
    sizes[index] = config.pointSize * THREE.MathUtils.lerp(1,
      THREE.MathUtils.lerp(config.creaseSize, 1, ridge), config.textureStrength);
  }
  const extent = bounds.getSize(new THREE.Vector3());
  const maximumBoundsError = Math.max(...(['x', 'y', 'z'] as const).flatMap(axis => [
    Math.abs(sampleBounds.min[axis] - bounds.min[axis]) / extent[axis],
    Math.abs(sampleBounds.max[axis] - bounds.max[axis]) / extent[axis],
  ]));
  if (maximumBoundsError > config.boundsTolerance) {
    throw new Error(`Sample bounds differ from the model by ${(maximumBoundsError * 100).toFixed(3)}%.`);
  }
  const cloudGeometry = new THREE.BufferGeometry();
  cloudGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  cloudGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  cloudGeometry.setAttribute('pointSize', new THREE.BufferAttribute(sizes, 1));
  cloudGeometry.computeBoundingSphere();
  const material = pointMaterial(config);
  const cloud = new THREE.Points(cloudGeometry, material);
  const drawingSize = new THREE.Vector2();
  cloud.onBeforeRender = renderer => {
    material.uniforms.viewportHeight.value = renderer.getDrawingBufferSize(drawingSize).y;
  };
  const group = new THREE.Group();
  group.name = 'textured-model-point-cloud';
  group.add(cloud); // No solid mesh, artificial anatomy, or background glow disc.
  const diagnostics = {
    pointCount: count,
    modelBounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
    sampledBounds: { min: sampleBounds.min.toArray(), max: sampleBounds.max.toArray() },
    maximumBoundsErrorPercent: maximumBoundsError * 100,
    textureBrightnessRange: [minBrightness, maxBrightness],
    rawDimensions: rawSize.toArray(),
  };
  group.userData.surfaceCheck = diagnostics;
  const anchors = new Map<string, Anchor>();
  const anchorFor = (id: string, region: BrainRegion): Anchor => {
    const key = `${id}:${region}`;
    const cached = anchors.get(key);
    if (cached) return cached;
    sampler.setRandomGenerator(seededRandom(hashString(`entry:${id}`)));
    for (let attempt = 0; attempt < config.nodeSampleAttempts; attempt += 1) {
      sampler.sample(point, normal);
      if (regionAt(point, config) !== region) continue;
      const surface = point.clone();
      const worldNormal = normal.clone().applyMatrix3(normalTransform).normalize();
      const position = surface.clone().applyMatrix4(transform).addScaledVector(worldNormal, config.nodeOffset);
      const anchor = { position, surface, normal: worldNormal };
      anchors.set(key, anchor);
      return anchor;
    }
    throw new Error(`Could not place entry ${id} on the ${region} surface.`);
  };
  const checkEntries = (entries: Array<{ id: string; region: BrainRegion }>) => {
    const attribute = geometry.getAttribute('position'), indices = geometry.index;
    const faceCount = (indices?.count ?? attribute.count) / 3;
    const triangle = new THREE.Triangle(), nearest = new THREE.Vector3();
    let maximumSurfaceError = 0, maximumOffsetError = 0;
    for (const entry of entries) {
      const anchor = anchorFor(entry.id, entry.region);
      let squaredDistance = Infinity;
      for (let face = 0; face < faceCount; face += 1) {
        const vertex = (index: number) => indices ? indices.getX(index) : index;
        triangle.a.fromBufferAttribute(attribute, vertex(face * 3));
        triangle.b.fromBufferAttribute(attribute, vertex(face * 3 + 1));
        triangle.c.fromBufferAttribute(attribute, vertex(face * 3 + 2));
        triangle.closestPointToPoint(anchor.surface, nearest);
        squaredDistance = Math.min(squaredDistance, nearest.distanceToSquared(anchor.surface));
      }
      maximumSurfaceError = Math.max(maximumSurfaceError, Math.sqrt(squaredDistance) * scale);
      const offset = anchor.position.clone().sub(anchor.surface.clone().applyMatrix4(transform));
      maximumOffsetError = Math.max(maximumOffsetError,
        offset.clone().addScaledVector(anchor.normal, -config.nodeOffset).length());
    }
    const result = {
      entryCount: entries.length, maximumSurfaceError, maximumOffsetError,
      normalOffset: config.nodeOffset,
      passed: maximumSurfaceError < config.surfaceTolerance && maximumOffsetError < config.surfaceTolerance,
    };
    group.userData.entryCheck = result;
    if (!result.passed) throw new Error(`Entry surface check failed: ${JSON.stringify(result)}`);
  console.info('[Dream Atlas numeric checks]', { ...diagnostics, ...result });
    return result;
  };
  // The SVG fallback uses actual model projections, never the former invented outline.
  const previews = {} as Record<DebugView, string>;
  for (const view of ['top', 'side', 'front'] as const) {
    const canvas = document.createElement('canvas');
    canvas.width = 1000; canvas.height = 600;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Cannot generate the brain model preview.');
    const project = projection(bounds, view);
    context.globalCompositeOperation = 'lighter';
    for (let index = 0; index < count; index += 3) {
      point.fromArray(positions, index * 3);
      const projected = project(point);
      const color = new THREE.Color().fromArray(colors, index * 3);
      context.fillStyle = `#${color.getHexString()}`;
      context.globalAlpha = config.opacity * 0.72;
      context.beginPath();
      context.arc(projected.x, projected.y, Math.max(0.35, sizes[index] * projected.scale * 0.4), 0, 2 * Math.PI);
      context.fill();
    }
    previews[view] = canvas.toDataURL('image/png');
  }
  source.geometry.dispose();
  sourceMaterial.dispose();
  map.dispose();
  (map.image as ImageBitmap).close?.();
  return {
    group, bounds, diagnostics, previews, anchorFor, checkEntries,
    project: (point: { x: number; y: number; z: number }, view: DebugView) => projection(bounds, view)(point),
    dispose: () => { cloudGeometry.dispose(); material.dispose(); geometry.dispose(); },
  };
}
