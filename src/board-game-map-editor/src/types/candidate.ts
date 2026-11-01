import type { Point } from './map'
import type { TopologySnapshot } from './topology'

export const CANDIDATE_CLASSES = [
  'frame',
  'block',
  'icon',
  'path',
  'region',
] as const

export type CandidateClass = (typeof CANDIDATE_CLASSES)[number]

/** Broad geometric families used by extraction and post-extraction filtering. */
export const CANDIDATE_SHAPES = [
  'rectangle',
  'rounded-rectangle',
  'circle',
  'ellipse',
  'semicircle',
  'polygon',
  'irregular',
] as const
export type CandidateShape = (typeof CANDIDATE_SHAPES)[number]

export type CandidateKind = 'element' | 'path'

export interface CandidateFilters {
  kinds: CandidateKind[]
  shapes: CandidateShape[]
  minConfidence: number
  minArea: number
  maxArea: number
  minAspect: number
  maxAspect: number
}

export interface ExtractedCandidate {
  id: string
  visualClass: CandidateClass
  /** World coordinates; path uses its ordered points, other classes use a polygon. */
  worldPoints: Point[]
  confidence: number
  /** Sampled dominant colour of the element, as #rrggbb. */
  color?: string
  /** Best-effort geometric family. */
  shape: CandidateShape
  /** World-space polygon area. */
  area: number
  /** Long side / short side of the bounding box. */
  aspect: number
}

export interface PhotoRegistration {
  sourceName: string
  sourceWidth: number
  sourceHeight: number
  /** Four source-image corners: top-left, top-right, bottom-right, bottom-left. */
  corners: Point[]
  worldWidth: number
  worldHeight: number
  createdAt: string
}

/** Identity of the photo a registration came from (not the rectified image). */
export interface SourceFingerprint {
  name: string
  width: number
  height: number
  /** File size in bytes, when known. */
  bytes?: number
  /** SHA-256 of the original file bytes, lowercase hex, when available. */
  sha256?: string
}

/**
 * Generic class → board-specific label, for example block → "地块".
 * The alias is copied into accepted objects' props and never used to
 * reinterpret geometry.
 */
export type ClassAliases = Partial<Record<CandidateClass, string>>

export interface BoardProfile {
  profileVersion: 1
  name: string
  createdAt: string
  updatedAt: string
  registration: PhotoRegistration | null
  /** Original photo identity; used to notice that a new photo was supplied. */
  sourceFingerprint: SourceFingerprint | null
  classAliases: ClassAliases
  /** Derived junction/connection snapshot for downstream game logic. */
  topology: TopologySnapshot
  /** Confirmed editor map objects, already in world coordinates. */
  map: import('./map').BoardMap
}

export const CANDIDATE_COLORS: Record<CandidateClass, string> = {
  frame: '#f59e0b',
  block: '#38bdf8',
  icon: '#a78bfa',
  path: '#22c55e',
  region: '#f472b6',
}
