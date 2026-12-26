import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { pairKey, themeLinks } from './themeLinks';
import type { ForceGraphMethods, GraphData, LinkObject, NodeObject } from 'react-force-graph-3d';
import type { MapItem } from '../data/types';
import { zoomLimits } from './cameraLimits';
import type { BrainModelConfig, BrainRegion, BrainSurface, DebugView } from './BrainModel';
import { installDotSelection } from './dotSelection';

type ThreeModule = typeof import('three');

// BRAIN CONFIG — all model, texture, region, and motion tuning lives here.
// Author's raw axes (used for regions): +X front, +Y up, Z left/right.
// A half-turn around Y makes the front face left in the default +Z side view.
const GRAPH_CONFIG = {
  model: {
    file: 'brain.glb', // Static, self-contained asset in public/, no external service.
    pointCount: 45000,
    smallScreenPointCount: 22000,
    smallScreenWidth: 700,
    longestDimension: 204, // Uniform scale only: preserve the model's proportions.
    rotationY: Math.PI,
    pointSize: 1.61, // World-space ridge diameter: 40% larger; creases use the multiplier below.
    opacity: 1.0, // About 40% stronger than 0.72, capped at full opacity.
    textureStrength: 1, // 0 = ignore texture, 1 = full ridge/crease shading and size.
    brightnessPower: 1.8, // Slightly stronger texture contrast to distinguish dark creases.
    creaseBrightness: 0.12,
    creaseSize: 0.35,
    nodeOffset: 1.2, // Entry centers sit this far outside the real surface, along its normal.
    samplingSeed: 74621,
    nodeSampleAttempts: 20000,
    boundsTolerance: 0.02, // Maximum sampled-vs-model bound error, relative to each axis.
    surfaceTolerance: 0.0001, // Maximum entry anchor/normal error in world units.
    regions: {
      // Raw, unscaled author coordinates. Ordered: lower back, front, back, sides, middle.
      cerebellumMaxY: -0.12,
      cerebellumMaxX: 0.15,
      frontalMinX: 0.35,
      occipitalMaxX: -0.45,
      temporalMaxY: 0.1,
      temporalMinAbsZ: 0.35,
      blendWidth: 0.12, // Smooth transition width either side of each threshold.
    },
  } satisfies BrainModelConfig,
  links: { curvature: 0.22, fallbackBend: 0.08 },
  camera: {
    // Near-side profile: front (-X after rotation) points to the viewer's left.
    defaultDirection: { x: 20, y: 45, z: 260 },
    fitPadding: 1.16,
    // Zoom limits live in cameraLimits.ts (ZOOM_CONFIG). OrbitControls clamps wheel, trackpad pinch and touch pinch.
    // Top-view camera up points toward the back, avoiding the Y-axis pole.
    topUp: { x: 0, y: 0, z: -1 },
  },
  regionColors: {
    frontal: '#80b7df',
    parietal: '#83c59c',
    occipital: '#ab8cdb',
    temporal: '#dfa56c',
    cerebellum: '#b99c8a',
  } satisfies Record<BrainRegion, string>,
  // A dream's first tag picks its anatomical region; unknown tags use parietal.
  tagToRegion: {
    authority: 'frontal',
    power: 'frontal',
    leader: 'frontal',
    ruler: 'frontal',
    calling: 'frontal',
    promotion: 'frontal',
    crossroad: 'frontal',
    change: 'frontal',
    time: 'frontal',
    church: 'parietal',
    ministry: 'parietal',
    work: 'parietal',
    service: 'parietal',
    harvest: 'parietal',
    fruit: 'parietal',
    increase: 'parietal',
    treasure: 'parietal',
    gift: 'parietal',
    spirit: 'occipital',
    vision: 'occipital',
    hidden: 'occipital',
    revealed: 'occipital',
    worship: 'occipital',
    prayer: 'occipital',
    glory: 'occipital',
    words: 'occipital',
    message: 'occipital',
    heart: 'temporal',
    family: 'temporal',
    covenant: 'temporal',
    covering: 'temporal',
    protection: 'temporal',
    rest: 'temporal',
    healing: 'temporal',
    grief: 'temporal',
    joy: 'temporal',
    trial: 'cerebellum',
    cleansing: 'cerebellum',
    attack: 'cerebellum',
    witchcraft: 'cerebellum',
    danger: 'cerebellum',
    deception: 'cerebellum',
    curse: 'cerebellum',
    unclean: 'cerebellum',
  } satisfies Record<string, BrainRegion>,
  node: {
    dreamRadius: 1.9,
    threadRadius: 2.1,
    haloScale: 8,
    selectedScale: 1.42,
  },
  idleSpeed: 0.28,
  interactionPauseMs: 3200,
};

// Keep the large WebGL renderer out of the initial download on browsers that
// need the lightweight SVG fallback below.
const ForceGraph3D = lazy(
  () => import('react-force-graph-3d'),
) as unknown as typeof import('react-force-graph-3d').default;

type BrainNode = MapItem & {
  x: number;
  y: number;
  z: number;
  fx: number;
  fy: number;
  fz: number;
  region: BrainRegion;
  matchesSearch: boolean;
  highlighted: boolean;
  pointColor: string;
  pointSize: number;
};

type BrainLink = {
  source: string;
  target: string;
  sharedTags: number;
  matchesSearch: boolean;
  filterActive: boolean;
  isActive: boolean;
  lineColor: string;
  lineWidth: number;
  // 'symbol' links come from shared symbols and threads. 'theme' links come from shared themes (the message of the
  // dream) and are drawn apart: gold, thicker for every extra shared theme, curved the other way.
  kind: 'symbol' | 'theme';
  themeCount: number;
};

type BrainGraphApi = ForceGraphMethods<
  NodeObject<BrainNode>,
  LinkObject<NodeObject<BrainNode>, BrainLink>
>;

type BrainGraphProps = {
  items: MapItem[];
  matchingIds: Set<string>;
  selectedId: string | null;
  onSelect: (item: MapItem) => void;
};

function readDebugView(): DebugView | null {
  const view = new URLSearchParams(window.location.search).get('view');
  return view === 'top' || view === 'side' || view === 'front' ? view : null;
}

function getCameraPose(view: DebugView | null, aspect: number, verticalFov: number, bounds: BrainSurface['bounds']) {
  const width = bounds.max.x - bounds.min.x;
  const height = bounds.max.y - bounds.min.y;
  const depth = bounds.max.z - bounds.min.z;
  const target = {
    x: (bounds.min.x + bounds.max.x) / 2,
    y: (bounds.min.y + bounds.max.y) / 2,
    z: (bounds.min.z + bounds.max.z) / 2,
  };
  const projectedWidth = view === 'front' ? depth : width;
  const projectedHeight = view === 'top' ? depth : height;
  const projectedDepth = view === 'top' ? height : view === 'front' ? width : depth;
  const tangent = Math.tan(verticalFov * Math.PI / 360);
  const distance = GRAPH_CONFIG.camera.fitPadding * (view
    ? projectedDepth / 2 +
      Math.max(projectedHeight / (2 * tangent), projectedWidth / (2 * tangent * aspect))
    : Math.hypot(width, height, depth) / (2 * Math.sin(Math.atan(tangent * Math.min(1, aspect)))));
  const direction = view === 'top' ? { x: 0, y: 1, z: 0 }
    : view === 'side' ? { x: 0, y: 0, z: 1 }
      : view === 'front' ? { x: -1, y: 0, z: 0 }
        : GRAPH_CONFIG.camera.defaultDirection;
  const magnitude = Math.hypot(direction.x, direction.y, direction.z);
  return {
    target,
    position: {
      x: target.x + direction.x / magnitude * distance,
      y: target.y + direction.y / magnitude * distance,
      z: target.z + direction.z / magnitude * distance,
    },
  };
}

function createGlowTexture(three: ThreeModule) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 1, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.18, 'rgba(255,255,255,.86)');
    gradient.addColorStop(0.52, 'rgba(255,255,255,.22)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
  }
  return new three.CanvasTexture(canvas);
}

const glowTextureCache = new WeakMap<ThreeModule, InstanceType<ThreeModule['CanvasTexture']>>();

function createNodeSprite(
  three: ThreeModule,
  node: BrainNode,
): InstanceType<ThreeModule['Group']> {
  const group = new three.Group();
  let glowTexture = glowTextureCache.get(three);
  if (!glowTexture) {
    glowTexture = createGlowTexture(three);
    glowTextureCache.set(three, glowTexture);
  }

  const color = GRAPH_CONFIG.regionColors[node.region];
  const haloMaterial = new three.SpriteMaterial({
    map: glowTexture,
    color,
    transparent: true,
    opacity: 0.78,
    blending: three.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new three.Sprite(haloMaterial);
  halo.scale.setScalar(node.pointSize * GRAPH_CONFIG.node.haloScale);
  group.add(halo);

  const core = new three.Mesh(
    new three.SphereGeometry(node.pointSize, 12, 10),
    new three.MeshBasicMaterial({ color, transparent: true, depthWrite: false }),
  );
  group.add(core);
  const hitArea = new three.Mesh(
    new three.SphereGeometry(node.pointSize * 2.4, 12, 10),
    new three.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
  );
  hitArea.userData.dotId = node.id;
  group.add(hitArea);

  if (node.kind === 'thread') {
    const ring = new three.Mesh(
      new three.RingGeometry(node.pointSize * 1.55, node.pointSize * 1.9, 28),
      new three.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.82,
        side: three.DoubleSide,
        depthWrite: false,
      }),
    );
    group.add(ring);
  }

  group.userData = { halo, core, hitArea };
  updateNodeSprite(three, group, node);
  return group;
}

function updateNodeSprite(
  three: ThreeModule,
  group: InstanceType<ThreeModule['Group']>,
  node: BrainNode,
) {
  const { halo, core } = group.userData as {
    halo: InstanceType<ThreeModule['Sprite']>;
    core: InstanceType<ThreeModule['Mesh']>;
  };
  const scale = node.matchesSearch ? (node.highlighted ? GRAPH_CONFIG.node.selectedScale : 1) : 0.8;
  const filterOpacity = node.matchesSearch ? 1 : 0.15;
  halo.scale.setScalar(node.pointSize * GRAPH_CONFIG.node.haloScale);
  (halo.material as InstanceType<ThreeModule['SpriteMaterial']>).color.set(
    GRAPH_CONFIG.regionColors[node.region],
  );
  (halo.material as InstanceType<ThreeModule['SpriteMaterial']>).opacity =
    (node.highlighted ? 1 : 0.68) * filterOpacity;
  (core.material as InstanceType<ThreeModule['MeshBasicMaterial']>).color.set(
    GRAPH_CONFIG.regionColors[node.region],
  );
  (core.material as InstanceType<ThreeModule['MeshBasicMaterial']>).opacity = filterOpacity;
  group.children.forEach((child) => {
    if (child instanceof three.Mesh && child.geometry instanceof three.RingGeometry) {
      (child.material as InstanceType<ThreeModule['MeshBasicMaterial']>).opacity =
        0.82 * filterOpacity;
    }
  });
  group.scale.setScalar(scale);
}

function canUseWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const context = probe.getContext('webgl2') ?? probe.getContext('webgl');
    if (!context) return false;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * A small SVG fallback keeps the map usable in browsers or preview tools that
 * cannot create a WebGL context. Browsers with WebGL still use the 3D graph.
 */
function FallbackBrainMap({
  surface,
  nodes,
  links,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
}: {
  surface: BrainSurface;
  nodes: BrainNode[];
  links: BrainLink[];
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (item: MapItem) => void;
  onHover: (id: string | null) => void;
}) {
  const [yaw, setYaw] = useState(0);
  const [debugView] = useState(readDebugView);
  const [pitch, setPitch] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState<{ x: number; y: number } | null>(null);
  const pointer = useRef({ down: false, x: 0, y: 0, moved: false });
  const svgRef = useRef<SVGSVGElement>(null);
  const selectionRef = useRef({ nodes, onSelect });
  selectionRef.current = { nodes, onSelect };
  const pauseUntil = useRef(0);
  const focusId = selectedId ?? hoveredId;
  const hoveredNode = nodes.find((node) => node.id === hoveredId);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    return installDotSelection(svg, ({ clientX, clientY }) => {
      const target = document.elementFromPoint(clientX, clientY)?.closest('[data-dot-id]');
      if (!target || !svg.contains(target)) return null;
      return selectionRef.current.nodes.find(node => node.id === target.getAttribute('data-dot-id')) ?? null;
    }, node => selectionRef.current.onSelect(node));
  }, []);
  const positions = useMemo(
    () =>
      new Map(
        nodes.map((node) => [
          node.id,
          surface.project(node, debugView ?? 'side'),
        ]),
      ),
    [nodes, surface, debugView],
  );
  const updateTooltipPosition = (event: ReactPointerEvent<SVGGElement>) => {
    const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!rect) return;
    setTooltipPosition({
      x: Math.max(8, Math.min(event.clientX - rect.left + 14, rect.width - 240)),
      y: Math.max(8, Math.min(event.clientY - rect.top + 14, rect.height - 92)),
    });
  };

  useEffect(() => {
    if (debugView) return;
    const timer = window.setInterval(() => {
      if (!pointer.current.down && Date.now() > pauseUntil.current) {
        setYaw((angle) => angle + 0.16);
      }
    }, 40);
    return () => window.clearInterval(timer);
  }, [debugView]);

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (debugView) return;
    pointer.current = { down: true, x: event.clientX, y: event.clientY, moved: false };
    pauseUntil.current = Date.now() + GRAPH_CONFIG.interactionPauseMs;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointer.current.down) return;
    const dx = event.clientX - pointer.current.x;
    const dy = event.clientY - pointer.current.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) pointer.current.moved = true;
    pointer.current.x = event.clientX;
    pointer.current.y = event.clientY;
    setYaw((angle) => angle + dx * 0.34);
    setPitch((angle) => Math.max(-12, Math.min(12, angle - dy * 0.18)));
  };

  const handlePointerUp = () => {
    pointer.current.down = false;
    pauseUntil.current = Date.now() + GRAPH_CONFIG.interactionPauseMs;
    setDragging(false);
    window.setTimeout(() => {
      pointer.current.moved = false;
    }, 0);
  };

  return (
    <>
    <svg
      ref={svgRef}
      className={`brain-fallback-svg ${dragging ? 'is-dragging' : ''}`}
      viewBox="0 0 1000 600"
      preserveAspectRatio="xMidYMid meet"
      role="group"
      aria-label="Interactive two-hemisphere map of connected reflections"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <defs>
        <filter id="brain-glow" x="-250%" y="-250%" width="600%" height="600%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>
      <g
        className="brain-fallback-visual"
        style={{
          transform: debugView ? undefined : `perspective(1100px) rotateX(${pitch}deg) rotateY(${yaw}deg)`,
        }}
      >
        <image href={surface.previews[debugView ?? 'side']} x="0" y="0" width="1000" height="600" />
        {links.map((link) => {
          const from = positions.get(link.source);
          const to = positions.get(link.target);
          if (!from || !to) return null;
          const isTheme = link.kind === 'theme';
          const bend = Math.max(-24, Math.min(24, (to.x - from.x) * GRAPH_CONFIG.links.fallbackBend)) * (isTheme ? -1.6 : 1);
          const opacity = getLinkOpacity(link, focusId);
          return (
            <path
              key={`${link.kind}-${link.source}-${link.target}`}
              d={`M ${from.x} ${from.y} Q ${(from.x + to.x) / 2} ${(from.y + to.y) / 2 + bend} ${to.x} ${to.y}`}
              stroke={link.lineColor}
              strokeOpacity={opacity}
              strokeWidth={isTheme ? 0.9 + link.themeCount * 0.7 : link.isActive ? 1.35 : 0.75}
              strokeDasharray={isTheme ? '5 3' : undefined}
              fill="none"
            />
          );
        })}
        {nodes.map((node) => {
          const point = positions.get(node.id);
          if (!point) return null;
          const active = focusId === node.id;
          const radius = (node.kind === 'dream' ? 5.3 : 6.1) * (node.matchesSearch ? (active ? 1.25 : 1) : 0.8);
          return (
            <g
              key={node.id}
              data-dot-id={node.id}
              className="fallback-node"
              role="button"
              tabIndex={0}
              aria-label={nodeDescription(node)}
              aria-current={selectedId === node.id ? 'true' : undefined}
              onPointerEnter={(event) => { onHover(node.id); updateTooltipPosition(event); }}
              onPointerMove={updateTooltipPosition}
              onPointerLeave={() => { onHover(null); setTooltipPosition(null); }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(node);
                }
              }}
              style={{ opacity: node.matchesSearch ? 1 : 0.15 }}
            >
              <circle cx={point.x} cy={point.y} r={radius + 7} fill="transparent" pointerEvents="all" />
              <circle cx={point.x} cy={point.y} r={radius * 3.2} fill={node.pointColor} opacity=".42" filter="url(#brain-glow)" />
              <circle cx={point.x} cy={point.y} r={radius} fill={node.pointColor} />
              {node.kind === 'thread' && (
                <circle cx={point.x} cy={point.y} r={radius + 3.4} fill="none" stroke={node.pointColor} strokeOpacity=".72" strokeWidth="1.2" />
              )}
              {active && (
                <circle cx={point.x} cy={point.y} r={radius + 7} fill="none" stroke={node.pointColor} strokeOpacity=".88" strokeWidth="1.5" />
              )}
            </g>
          );
        })}
      </g>
    </svg>
    {hoveredNode && tooltipPosition && (
      <div className="fallback-hover-card" style={{ left: tooltipPosition.x, top: tooltipPosition.y }}>
        <HoverCard item={hoveredNode} />
      </div>
    )}
    </>
  );
}

function getEntryRegion(entry: MapItem): BrainRegion {
  if (entry.kind === 'thread') return 'parietal';
  const firstTag = entry.tags[0]?.toLowerCase();
  return firstTag && firstTag in GRAPH_CONFIG.tagToRegion
    ? GRAPH_CONFIG.tagToRegion[firstTag as keyof typeof GRAPH_CONFIG.tagToRegion]
    : 'parietal';
}

function placeNodes(items: MapItem[], matchingIds: Set<string>, focusId: string | null, surface: BrainSurface | null): BrainNode[] {
  if (!surface) return [];
  return items.map((entry) => {
    const region = getEntryRegion(entry);
    const { x, y, z } = surface.anchorFor(entry.id, region).position;
    const matchesSearch = matchingIds.has(entry.id);
    return {
      ...entry,
      x,
      y,
      z,
      fx: x,
      fy: y,
      fz: z,
      region,
      matchesSearch,
      highlighted: focusId === entry.id,
      pointColor: GRAPH_CONFIG.regionColors[region],
      pointSize: entry.kind === 'dream' ? GRAPH_CONFIG.node.dreamRadius : GRAPH_CONFIG.node.threadRadius,
    };
  });
}

// themePairs: pair key -> how many themes the two dreams share, from themeLinks() over the dreams in this build.
function getLinks(
  nodes: BrainNode[],
  focusId: string | null,
  filterActive: boolean,
  themePairs: Map<string, number>,
): BrainLink[] {
  const links: BrainLink[] = [];
  for (let sourceIndex = 0; sourceIndex < nodes.length; sourceIndex += 1) {
    for (let targetIndex = sourceIndex + 1; targetIndex < nodes.length; targetIndex += 1) {
      const source = nodes[sourceIndex];
      const target = nodes[targetIndex];
      const isThreadLink =
        (source.kind === 'thread' && target.kind === 'dream' && source.dreamIds.includes(target.id)) ||
        (target.kind === 'thread' && source.kind === 'dream' && target.dreamIds.includes(source.id));
      const sharedTags = source.kind === 'dream' && target.kind === 'dream'
        ? source.tags.filter((tag) => target.tags.includes(tag)).length
        : 0;
      const themeCount = source.kind === 'dream' && target.kind === 'dream' ? themePairs.get(pairKey(source.id, target.id)) ?? 0 : 0;
      const matchesSearch = source.matchesSearch && target.matchesSearch;
      const isActive = Boolean(focusId && (source.id === focusId || target.id === focusId));
      if (themeCount > 0) {
        links.push({
          source: source.id,
          target: target.id,
          sharedTags: 0,
          matchesSearch,
          filterActive,
          isActive,
          lineColor: isActive ? '#ffd98a' : matchesSearch ? '#e0b15f' : '#8a7448',
          lineWidth: 0.55 + themeCount * 0.5 + (isActive ? 0.35 : 0),
          kind: 'theme',
          themeCount,
        });
      }
      if (!sharedTags && !isThreadLink) continue;
      links.push({
        source: source.id,
        target: target.id,
        sharedTags: isThreadLink ? 1 : sharedTags,
        matchesSearch,
        filterActive,
        isActive,
        lineColor: isActive ? '#d4c5ff' : matchesSearch ? '#a6bac7' : '#71818e',
        lineWidth: isActive ? 0.9 + sharedTags * 0.22 : 0.38,
        kind: 'symbol',
        themeCount: 0,
      });
    }
  }
  return links;
}

function getLinkKey(link: { source?: unknown; target?: unknown; kind?: string }): string {
  const endpointId = (endpoint: unknown) => {
    if (typeof endpoint === 'object' && endpoint !== null && 'id' in endpoint) {
      return String((endpoint as { id: unknown }).id);
    }
    return String(endpoint);
  };
  // The kind is part of the key: a pair can have both a symbol link and a theme link, and each keeps its own material.
  return `${link.kind ?? 'symbol'}|${[endpointId(link.source), endpointId(link.target)].sort().join('::')}`;
}

function getLinkOpacity(link: BrainLink, focusId: string | null): number {
  if (!link.matchesSearch) return 0;
  // Theme links are the point of the theme view, so they stay clearer than the faint symbol links.
  if (link.kind === 'theme') {
    if (focusId) return link.isActive ? 0.9 : 0.06;
    return link.filterActive ? 0.55 : 0.34;
  }
  if (focusId) return link.isActive ? 0.8 : 0.025;
  if (link.filterActive) return link.matchesSearch ? 0.16 : 0.025;
  return 0.12;
}

function nodeDescription(node: MapItem): string {
  const typeLabel = node.kind === 'thread' ? 'Thread' : 'Dream';
  const tags = node.kind === 'dream' ? ` Symbols: ${node.tags.join(', ')}.` : '';
  return `${typeLabel}: ${node.title}. ${node.summary}${tags}`;
}

function formatHoverDate(date: string): string {
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

function nodeHoverMarkup(node: MapItem): string {
  const title = escapeHtml(node.title);
  if (node.kind === 'thread') {
    return `<div class="atlas-hover-card"><strong>${title}</strong></div>`;
  }
  const dreamer = escapeHtml(node.dreamer);
  const isoDate = escapeHtml(node.date);
  const date = escapeHtml(formatHoverDate(node.date));
  return `<div class="atlas-hover-card"><strong>${title}</strong><div class="atlas-hover-meta"><span>${dreamer}</span><time datetime="${isoDate}">${date}</time></div></div>`;
}

function HoverCard({ item }: { item: MapItem }) {
  return (
    <div className="atlas-hover-card" role="tooltip" data-testid={`tooltip-node-${item.id}`}>
      <strong>{item.title}</strong>
      {item.kind === 'dream' && (
        <div className="atlas-hover-meta">
          <span>{item.dreamer}</span>
          <time dateTime={item.date}>{formatHoverDate(item.date)}</time>
        </div>
      )}
    </div>
  );
}

export default function BrainGraph({ items, matchingIds, selectedId, onSelect }: BrainGraphProps) {
  const graphRef = useRef<BrainGraphApi | undefined>(undefined);
  const resumeTimer = useRef<number | undefined>(undefined);
  const selectRef = useRef(onSelect);
  const selectedIdRef = useRef(selectedId);
  const cameraFitted = useRef(false);
  const [webGlAvailable] = useState(canUseWebGL);
  const [debugView] = useState(readDebugView);
  const [three, setThree] = useState<ThreeModule | null>(null);
  const [surface, setSurface] = useState<BrainSurface | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ width: 640, height: 520 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const nodeObjects = useRef(new Map<string, InstanceType<ThreeModule['Group']>>());
  const linkMaterials = useRef(new Map<string, InstanceType<ThreeModule['LineBasicMaterial']>>());

  selectRef.current = onSelect;
  selectedIdRef.current = selectedId;
  const focusId = selectedId ?? hoveredId;
  const hasActiveFilters = matchingIds.size < items.length;
  const shellGroup = surface?.group ?? null;
  const allNodes = useMemo(
    () => placeNodes(items, matchingIds, focusId, surface),
    [items, matchingIds, focusId, surface],
  );
  // Keep filtered-out nodes in the graph so their materials can dim and restore
  // in place instead of disappearing while a search or tag is active.
  const nodes = allNodes;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  // Theme links only ever join dreams that are in `items`, which is the build's own list.
  const themePairs = useMemo(
    () => new Map(themeLinks(items.filter((entry) => entry.kind === 'dream')).map((link) => [pairKey(link.source, link.target), link.count])),
    [items],
  );
  const graphData = useMemo<GraphData<BrainNode, BrainLink>>(
    () => ({ nodes, links: getLinks(nodes, focusId, hasActiveFilters, themePairs) }),
    [nodes, focusId, hasActiveFilters, themePairs],
  );
  const links = graphData.links;

  useEffect(() => {
    let cancelled = false;
    let loadedSurface: BrainSurface | null = null;
    Promise.all([import('three'), import('./BrainModel')])
      .then(async ([module, model]) => {
        const loaded = await model.loadBrainModel(GRAPH_CONFIG.model, GRAPH_CONFIG.regionColors);
        if (cancelled) { loaded.dispose(); return; }
        loadedSurface = loaded;
        setThree(() => module);
        setSurface(loaded);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error('Brain model could not load.', error);
        setModelError(error instanceof Error ? error.message : 'Could not load brain.glb.');
      });
    return () => {
      cancelled = true;
      loadedSurface?.dispose();
    };
  }, []);

  useEffect(() => {
    if (!surface) return;
    try {
      surface.checkEntries(items.map(entry => ({ id: entry.id, region: getEntryRegion(entry) })));
    } catch (error) {
      setModelError(error instanceof Error ? error.message : 'Entry surface validation failed.');
    }
  }, [surface, items]);

  useEffect(() => {
    const element = document.querySelector('.graph-wrap');
    if (!element) return;
    const resizeObserver = new ResizeObserver(([entry]) => {
      setDimensions({
        width: Math.max(1, Math.round(entry.contentRect.width)),
        height: Math.max(1, Math.round(entry.contentRect.height)),
      });
    });
    resizeObserver.observe(element);
    return () => {
      resizeObserver.disconnect();
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
      graphRef.current?.pauseAnimation();
    };
  }, []);

  useEffect(() => {
    if (!webGlAvailable || !three || !shellGroup) return;
    let animationFrame = 0;
    let cancelled = false;
    const attachShell = () => {
      if (cancelled) return;
      const graph = graphRef.current;
      if (!graph) {
        animationFrame = window.requestAnimationFrame(attachShell);
        return;
      }
      const scene = graph.scene();
      if (shellGroup.parent !== scene) scene.add(shellGroup);
    };
    attachShell();
    return () => {
      cancelled = true;
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      shellGroup.parent?.remove(shellGroup);
    };
  }, [webGlAvailable, three, shellGroup]);

  useEffect(() => {
    if (!webGlAvailable || !three || !surface) return;
    let animationFrame = 0;
    let cancelled = false;
    const fitCamera = () => {
      if (cancelled) return;
      const graph = graphRef.current;
      if (!graph) {
        animationFrame = window.requestAnimationFrame(fitCamera);
        return;
      }
      const camera = graph.camera() as InstanceType<ThreeModule['PerspectiveCamera']>;
      const up = debugView === 'top' ? GRAPH_CONFIG.camera.topUp : { x: 0, y: 1, z: 0 };
      camera.up.set(up.x, up.y, up.z);
      const pose = getCameraPose(debugView, dimensions.width / dimensions.height, camera.fov, surface.bounds);
      const defaultPosition = new three.Vector3(pose.position.x, pose.position.y, pose.position.z);
      // Set the brain-centred target only on initial framing. Resizing must not
      // overwrite a user-chosen view.
      if (!cameraFitted.current || debugView) {
        graph.cameraPosition(defaultPosition, pose.target, 0);
      }
      // Limits follow the fit distance, which changes with the canvas aspect, so they are refreshed on every resize.
      const zoom = graph.controls() as { minDistance?: number; maxDistance?: number } | undefined;
      if (zoom) {
        const fitDistance = Math.hypot(pose.position.x - pose.target.x, pose.position.y - pose.target.y, pose.position.z - pose.target.z);
        const limits = zoomLimits(fitDistance, surface.bounds);
        zoom.minDistance = limits.minDistance;
        zoom.maxDistance = limits.maxDistance;
      }
      cameraFitted.current = true;
    };
    fitCamera();
    return () => {
      cancelled = true;
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
    };
  }, [webGlAvailable, three, surface, debugView, dimensions.width, dimensions.height]);

  useEffect(() => {
    if (!three) return;
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    nodeObjects.current.forEach((object, id) => {
      const node = nodesById.get(id);
      if (node) updateNodeSprite(three, object, node);
    });

    const linksByKey = new Map(links.map((link) => [getLinkKey(link), link]));
    linkMaterials.current.forEach((material, key) => {
      const link = linksByKey.get(key);
      if (!link) return;
      material.color.set(link.lineColor);
      material.opacity = getLinkOpacity(link, focusId);
    });
  }, [three, nodes, links, focusId]);

  useEffect(() => {
    if (!webGlAvailable || !three) return;
    // OrbitControls auto-rotation is paused on pointer/touch interaction and
    // only resumes after a short, quiet interval.
    type GraphControls = {
      autoRotate?: boolean;
      autoRotateSpeed?: number;
      enableRotate?: boolean;
      addEventListener?: (event: string, callback: () => void) => void;
      removeEventListener?: (event: string, callback: () => void) => void;
    };
    let controls: GraphControls | undefined;
    let animationFrame = 0;
    let cancelled = false;

    const pause = () => {
      if (controls) controls.autoRotate = false;
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    };
    const resume = () => {
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
      if (debugView) return;
      resumeTimer.current = window.setTimeout(() => {
        if (controls) controls.autoRotate = !selectedIdRef.current;
      }, GRAPH_CONFIG.interactionPauseMs);
    };
    const attachControls = () => {
      if (cancelled) return;
      controls = graphRef.current?.controls() as GraphControls | undefined;
      if (!controls) {
        animationFrame = window.requestAnimationFrame(attachControls);
        return;
      }
      controls.autoRotate = !debugView && !selectedIdRef.current;
      controls.enableRotate = !debugView;
      controls.autoRotateSpeed = GRAPH_CONFIG.idleSpeed;
      controls.addEventListener?.('start', pause);
      controls.addEventListener?.('end', resume);
    };
    attachControls();
    return () => {
      cancelled = true;
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      if (controls) {
        controls.removeEventListener?.('start', pause);
        controls.removeEventListener?.('end', resume);
      }
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    };
  }, [webGlAvailable, three, debugView, dimensions.width, dimensions.height]);

  useEffect(() => {
    const controls = graphRef.current?.controls() as { autoRotate: boolean } | undefined;
    if (controls) controls.autoRotate = !selectedId && !debugView;
  }, [selectedId, debugView]);

  const selectNode = (node: NodeObject<BrainNode>) => {
    selectRef.current(node);
  };

  const handleNodeClick = (node: NodeObject<BrainNode>) => {
    selectNode(node);
  };

  useEffect(() => {
    if (!webGlAvailable || !three || !surface) return;
    let frame = 0;
    let dispose: (() => void) | undefined;
    const attach = () => {
      const graph = graphRef.current;
      if (!graph) { frame = requestAnimationFrame(attach); return; }
      const canvas = graph.renderer().domElement;
      const raycaster = new three.Raycaster();
      dispose = installDotSelection(canvas, ({ clientX, clientY }) => {
        const rect = canvas.getBoundingClientRect();
        graph.scene().updateMatrixWorld(true);
        const camera = graph.camera();
        camera.updateMatrixWorld();
        raycaster.setFromCamera(new three.Vector2(
          (clientX - rect.left) / rect.width * 2 - 1,
          -(clientY - rect.top) / rect.height * 2 + 1,
        ), camera);
        const targets = [...nodeObjects.current.values()].map(object => object.userData.hitArea as InstanceType<ThreeModule['Mesh']>);
        const hit = raycaster.intersectObjects(targets, false)[0];
        return hit ? nodesRef.current.find(node => node.id === hit.object.userData.dotId) ?? null : null;
      }, node => selectRef.current(node));
    };
    attach();
    return () => { cancelAnimationFrame(frame); dispose?.(); };
  }, [webGlAvailable, three, surface]);

  if (!surface || !three || modelError) {
    return (
      <div className="graph-wrap" aria-label="Brain model">
        <p role={modelError ? 'alert' : 'status'} style={{ margin: 'auto', padding: 24, color: '#a5b6bd' }}>
          {modelError ? `Brain model unavailable: ${modelError}` : 'Loading the brain surface…'}
        </p>
      </div>
    );
  }

  if (!webGlAvailable) {
    return (
      <div className="graph-wrap" data-debug-view={debugView ?? undefined} role="group" aria-label="Interactive Dream Atlas map fallback">
        <FallbackBrainMap
          surface={surface}
          nodes={nodes}
          links={getLinks(nodes, focusId, hasActiveFilters, themePairs)}
          selectedId={selectedId}
          hoveredId={hoveredId}
          onSelect={onSelect}
          onHover={setHoveredId}
        />
        <div className="graph-hint" aria-hidden="true">
          {debugView ? `${debugView.toUpperCase()} VIEW · MODEL SURFACE PROJECTION · ROTATION PAUSED` : <>DRAG TO ROTATE <span>·</span> SELECT A NODE</>}
        </div>
        <nav className="sr-only" aria-label="Keyboard-selectable reflection nodes">
          {items.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-current={selectedId === entry.id ? 'true' : undefined}
              aria-label={nodeDescription(entry)}
              onClick={() => onSelect(entry)}
            >
              {entry.title}
            </button>
          ))}
        </nav>
      </div>
    );
  }

  return (
      <div className="graph-wrap" data-debug-view={debugView ?? undefined} role="group" aria-label="Interactive three-dimensional Dream Atlas map">
      <Suspense
        fallback={
          <FallbackBrainMap
            surface={surface}
            nodes={nodes}
            links={getLinks(nodes, focusId, hasActiveFilters, themePairs)}
            selectedId={selectedId}
            hoveredId={hoveredId}
            onSelect={onSelect}
            onHover={setHoveredId}
          />
        }
      >
        <ForceGraph3D
          ref={graphRef}
          controlType="orbit"
          width={dimensions.width}
          height={dimensions.height}
          graphData={graphData}
          backgroundColor="rgba(0,0,0,0)"
          showNavInfo={false}
          enableNodeDrag={false}
          enableNavigationControls
          enablePointerInteraction
          nodeRelSize={3.3}
          nodeResolution={18}
          nodeThreeObject={(node: NodeObject<BrainNode>) => {
            const id = String(node.id);
            const cached = nodeObjects.current.get(id);
            if (cached) {
              updateNodeSprite(three, cached, node);
              return cached;
            }
            const object = createNodeSprite(three, node);
            nodeObjects.current.set(id, object);
            return object;
          }}
          nodeColor={(node: NodeObject<BrainNode>) => node.pointColor}
          nodeVal={(node: NodeObject<BrainNode>) => node.pointSize}
          nodeOpacity={1}
          nodeLabel={(node: NodeObject<BrainNode>) => nodeHoverMarkup(node)}
          linkColor={(link: LinkObject<NodeObject<BrainNode>, BrainLink>) => link.lineColor}
          linkWidth={(link: LinkObject<NodeObject<BrainNode>, BrainLink>) => link.lineWidth}
          linkOpacity={1}
          linkMaterial={(link: LinkObject<NodeObject<BrainNode>, BrainLink>) => {
            const key = getLinkKey(link);
            let material = linkMaterials.current.get(key);
            if (!material) {
              material = new three.LineBasicMaterial({ transparent: true, depthWrite: false });
              linkMaterials.current.set(key, material);
            }
            material.color.set(link.lineColor);
            material.opacity = getLinkOpacity(link, focusId);
            return material;
          }}
          linkCurvature={(link: LinkObject<NodeObject<BrainNode>, BrainLink>) => (link.kind === 'theme' ? -GRAPH_CONFIG.links.curvature * 1.6 : GRAPH_CONFIG.links.curvature)}
          onNodeHover={(node: NodeObject<BrainNode> | null) => setHoveredId(node?.id ? String(node.id) : null)}
          cooldownTicks={0}
          warmupTicks={0}
          d3AlphaDecay={1}
          showPointerCursor={(object) => Boolean(object)}
        />
      </Suspense>
      <div className="graph-hint" aria-hidden="true">
        {debugView ? `${debugView.toUpperCase()} VIEW · ROTATION PAUSED` : <>DRAG TO ROTATE <span>·</span> SELECT A NODE</>}
      </div>
      <nav className="sr-only" aria-label="Keyboard-selectable reflection nodes">
          {items.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-current={selectedId === entry.id ? 'true' : undefined}
            aria-label={nodeDescription(entry)}
            onFocus={() => setHoveredId(entry.id)}
            onBlur={() => setHoveredId(null)}
            onClick={() => {
              const node = nodes.find((candidate) => candidate.id === entry.id);
              if (node) handleNodeClick(node);
            }}
          >
            {entry.title}
          </button>
        ))}
      </nav>
      {hoveredId && <span className="sr-only" role="status">{items.find((entry) => entry.id === hoveredId)?.title ?? 'Map point'} focused</span>}
    </div>
  );
}
