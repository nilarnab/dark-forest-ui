import { Application, Assets, Circle, Container, FederatedPointerEvent, Graphics, Sprite, Text, Texture } from 'pixi.js'
import type { Curve, Universe, UniverseObject } from '../types/universe'
import { predictPositions } from './prediction'
import { EngineBurnAudio, engineBurnPhases } from '../audio/engineBurn'
import { STAR_DEATH_WAVE_DURATIONS, STAR_DEATH_WAVE_RADII, STAR_DEATH_WAVE_STARTS } from '../animations/starDeath'

type Position = { x: number; y: number }
type TransferArc = { centre: Position; basisU: Position; basisV: Position; phaseStart: number; phaseEnd: number }
type TransferLine = { start: Position; end: Position }
type CurveState = { x: number; y: number; a: number; b: number; rotation: number; dotted: boolean; hostile?: boolean; transferArc?: TransferArc; transferLine?: TransferLine }
type PendingPredictedHit = { targetId: string; predictedAt: number; clientDistance: number; verificationRequested?: boolean }
type LocalProjectilePreview = { view: Graphics; rangeView: Graphics; start: Position; rotation: number; speed: number; firedAt: number; expiresAt: number; sourceId: string; hitRadius: number; lastPosition: Position; lastSimulationTime: number; pendingHit?: { targetId: string; hitTime: number; clientDistance: number }; stoppedPosition?: Position }
type OpeningCamera = { startedAt: number; startZoom: number; endZoom: number; startFocus: Position; endFocus: Position }
type CameraFrame = { zoom: number; focus: Position }
type TutorialCameraReturn = { startedAt: number; startZoom: number; endZoom: number; startPosition: Position; endPosition: Position }
type StarDeathEffect = { view: Graphics; position: Position; startedAt: number }

const subtypeIconUrls: Record<string, string> = {
  cruise_level_1: '/icons/satellite-ship.svg',
}

// Stars do not yet persist their death-blast radius in Firebase. Keep the UI
// aligned with the server's default, while allowing a deployment to override
// it alongside the backend `STAR_DEATH_BLAST_RADIUS` setting.
const DEFAULT_STAR_DEATH_BLAST_RADIUS = Number(import.meta.env.VITE_STAR_DEATH_BLAST_RADIUS ?? 200)

const mapThemes = {
  default: { background: 0x02050a, gridTint: 0xffffff, starfieldTint: 0xffffff, radarOutline: 0 },
  transfer: { background: 0x082318, gridTint: 0x9bff6e, starfieldTint: 0xa1ffbb, radarOutline: 1 },
}

function blendColor(from: number, to: number, amount: number) {
  const channel = (shift: number) => Math.round(((from >> shift) & 255) * (1 - amount) + ((to >> shift) & 255) * amount)
  return (channel(16) << 16) | (channel(8) << 8) | channel(0)
}

export class GalaxyRenderer {
  private app: Application
  private world = new Container()
  private starfield = new Container()
  private grid = new Container()
  private radarRanges = new Container()
  private blastRanges = new Container()
  private starHoverBlast = new Graphics()
  private curves = new Container()
  private objects = new Container()
  private ownerIndicators = new Container()
  private hitEffects = new Container()
  private aimPreview = new Graphics()
  private transferPreview = new Graphics()
  private selections = new Container()
  private objectViews = new Map<string, Container>()
  private ownerIndicatorViews = new Map<string, Graphics>()
  private curveViews = new Map<string, Graphics>()
  private radarViews = new Map<string, Graphics>()
  private radarOwners = new Map<string, string>()
  private radarRadii = new Map<string, number>()
  private blastViews = new Map<string, Graphics>()
  private blastRadii = new Map<string, number>()
  private objectTargets = new Map<string, Position>()
  private objectVisibility = new Map<string, number>()
  private objectIconSubtypes = new Map<string, string | undefined>()
  private hiddenProjectiles = new Set<string>()
  private pendingPredictedHits = new Map<string, PendingPredictedHit>()
  private localProjectilePreviews = new Map<string, LocalProjectilePreview>()
  private reportedCollisionPairs = new Set<string>()
  private lastObjectPositions = new Map<string, Position>()
  private lastPredictedSimulationTime: number | null = null
  private hitEffectViews = new Map<string, { view: Graphics; expiresAt: number }>()
  private starDeathEffects = new Map<string, StarDeathEffect>()
  private starDeathStartedAt = new Map<string, number>()
  private knownLife = new Map<string, number>()
  private displayedStarLife = new Map<string, { current: number; target: number }>()
  private curveTargets = new Map<string, CurveState>()
  private curveStates = new Map<string, CurveState>()
  private curveVisibility = new Map<string, number>()
  private selectionRing: Graphics | null = null
  private selectionLine: Graphics | null = null
  private selectionPanel: Container | null = null
  private selectionContentKey: string | null = null
  private selectedId: string | null = null
  private ownerUsername: string | null = null
  private hasCenteredOnAssignedStar = false
  private dragging = false
  private initialized = false
  private disposed = false
  private targetZoom = 1
  private openingCamera: OpeningCamera | null = null
  private tutorialCameraHome: CameraFrame | null = null
  private tutorialCameraReturn: TutorialCameraReturn | null = null
  private zoomAnchor: { screen: Position; world: Position } | null = null
  private lastFrameTime = 0
  private predictionUniverse: Universe | null = null
  private predictionObjects: Record<string, UniverseObject> = {}
  private darkForest = false
  private revealShips = false
  private visibleObjectIds = new Set<string>()
  // Detection controls intelligence/UI disclosure. Visibility additionally
  // includes all stars: in a Dark Forest you can see a star's light without
  // learning who owns it or how damaged it is.
  private detectedObjectIds = new Set<string>()
  private localSimulationTime = 0
  private localSimulationUpdatedAt = 0
  private simulationPaused = true
  private matchEnded = false
  private pauseReconciliationUntil = 0
  private tutorialRadarMuted = false
  private tutorialRadarHighlighted = false
  private dragStart = { x: 0, y: 0, worldX: 0, worldY: 0 }
  private previewTargetId: string | null = null
  private previewRadius = 0
  private previewUnsafe = false
  private previewDragging = false
  private onPreviewRadiusChange: ((radius: number) => void) | null = null
  private aimSources: { id: string; range: number }[] = []
  private transferArrowSourceId: string | null = null
  private transferSnapEnabled = false
  private transferSelectedShipId: string | null = null
  private transferSnapRings = new Graphics()
  private themeProgress = 0
  private radioMode = false
  private engineAudio: EngineBurnAudio | null = null
  private radioProgress = 0
  private aimPointer: Position | null = null
  private hoveredStarId: string | null = null

  constructor(
    private host: HTMLElement,
  private onObjectClick: (id: string, point: Position) => void,
  private onBlankClick: (position: Position) => void,
  private onHitCorrection: (message: string) => void,
  private onHitVerification: (projectileId: string, targetId: string, hitTime: number, clientDistance: number) => void,
  private onCollisionVerification: (firstId: string, secondId: string, hitTime: number) => void,
    private playgroundSatellite = false,
  ) {
    this.app = new Application()
  }

  async initialize(): Promise<boolean> {
    await this.app.init({ background: '#02050a', resizeTo: this.host, antialias: true })
    // React Strict Mode may unmount this instance while Pixi is initializing.
    if (this.disposed) {
      this.app.destroy(true, { children: true })
      return false
    }
    this.initialized = true
    this.engineAudio = new EngineBurnAudio()
    window.addEventListener('pointerdown', this.engineAudio.unlock)
    window.addEventListener('keydown', this.engineAudio.unlock)
    this.host.appendChild(this.app.canvas)
    this.app.stage.eventMode = 'static'
    this.app.stage.hitArea = this.app.screen
    this.app.stage.on('pointertap', (event) => {
      // Do not treat a click that hit an object/container as blank map input.
      // This is especially important while orbit-transfer mode is waiting for
      // a natural-object destination.
      if (event.target !== this.app.stage) return
      this.handleMapTap(this.world.toLocal(event.global))
    })
    this.starfield.addChild(this.makeStarfield())
    this.world.addChild(this.starfield, this.grid, this.radarRanges, this.blastRanges, this.curves, this.objects, this.ownerIndicators, this.hitEffects, this.aimPreview, this.transferPreview, this.selections, this.transferSnapRings)
    this.transferSnapRings.eventMode = 'none'
    this.starHoverBlast.eventMode = 'none'
    this.blastRanges.addChild(this.starHoverBlast)
    // The aiming guide is display-only. It must never absorb a map click.
    this.aimPreview.eventMode = 'none'
    this.grid.addChild(this.makeGrid())
    this.app.stage.addChild(this.world)
    this.transferPreview.eventMode = 'static'
    this.transferPreview.cursor = 'grab'
    this.transferPreview.on('pointerdown', this.startPreviewDrag)
    this.transferPreview.on('pointertap', (event) => {
      if (this.isOnPreviewRim(event)) event.stopPropagation()
    })
    this.app.stage.on('pointermove', this.movePreviewDrag)
    this.app.stage.on('pointermove', this.moveAimPreview)
    this.app.stage.on('pointerup', this.stopPreviewDrag)
    this.world.position.set(this.host.clientWidth / 2, this.host.clientHeight / 2)
    this.installCameraControls()
    this.app.ticker.add(this.animate)
    return true
  }

  render(universe: Universe | null, selectedId: string | null) {
    if (this.matchEnded) return
    let incomingTime: number | null = null
    if (universe !== this.predictionUniverse) {
      const receivedAt = performance.now()
      // While a tutorial has paused the universe, wall-clock time must not
      // be folded back into the simulation when the next active snapshot
      // arrives. `currentSimulationTime` returns the frozen checkpoint in
      // that case; `localSimulationNow` would incorrectly catch up through
      // the entire tutorial and visibly jump a transfer to its destination.
      const currentLocalTime = this.currentSimulationTime(receivedAt)
      const active = universe?.active === true
      const wasPaused = this.simulationPaused
      incomingTime = active ? estimatedUniverseTime(universe) : (universe?.time ?? 0)
      this.predictionUniverse = universe
      this.predictionObjects = universe?.objects ?? {}
      this.darkForest = universe?.darkforest === true
      // An inactive universe must display its stored state without advancing
      // its local prediction clock. Active snapshots remain lower bounds.
      this.localSimulationTime = !active || this.localSimulationUpdatedAt === 0
        ? incomingTime
        : Math.max(currentLocalTime, incomingTime)
      this.localSimulationUpdatedAt = receivedAt
      this.simulationPaused = !active
      // The server pause checkpoint can differ from the last locally
      // predicted frame by a few network milliseconds. Reconcile that small
      // correction gently instead of making an orbit appear to step backward.
      if (!active && !wasPaused) this.pauseReconciliationUntil = receivedAt + 650
    }
    const allObjects = universe?.objects ?? {}
    const entries = Object.entries(allObjects)
    this.visibleObjectIds = this.calculateVisibleObjectIds(this.currentSimulationTime(performance.now()))
    const visibleEntries = entries.filter(([id]) => this.visibleObjectIds.has(id))
    const visibleObjects = Object.fromEntries(visibleEntries)
    const objectIds = new Set(entries.map(([id]) => id))
    this.objectViews.forEach((_view, id) => { if (!objectIds.has(id)) this.objectTargets.delete(id) })
    this.lastObjectPositions.forEach((_position, id) => { if (!objectIds.has(id)) this.lastObjectPositions.delete(id) })
    for (const [id, object] of visibleEntries) {
      this.trackStarLife(id, object)
      this.renderObject(id, object)
    }
    this.objectViews.forEach((view, id) => { view.eventMode = this.visibleObjectIds.has(id) ? 'static' : 'none' })
    this.knownLife.forEach((_life, id) => { if (!objectIds.has(id)) this.knownLife.delete(id) })
    this.displayedStarLife.forEach((_life, id) => { if (!objectIds.has(id)) this.displayedStarLife.delete(id) })
    this.starDeathStartedAt.forEach((_time, id) => { if (!objectIds.has(id)) this.starDeathStartedAt.delete(id) })
    this.reconcileLocalProjectilePreviews()
    this.renderOwnerIndicators(visibleEntries)
    this.centerOnAssignedStar(entries)
    if (this.simulationPaused) {
      // In event-driven mode Firebase locations are only checkpoints.  A
      // tutorial can pause between writes, so using `object.location` here
      // would visibly rewind an orbit to its last stored position. Freeze at
      // the analytic position for the exact shared paused time instead.
      const frozenPositions = predictPositions(this.predictionObjects, this.localSimulationTime)
      for (const [id, object] of entries) {
        const position = frozenPositions.get(id) ?? objectPosition(object)
        if (position) this.objectTargets.set(id, position)
      }
    }
    this.renderAttachedObjects(visibleObjects)
    this.renderProjectileBlastRanges(visibleObjects)
    this.renderCurves(visibleObjects)
    this.selectedId = selectedId
    this.renderSelection(visibleObjects)
    this.drawTransferPreview()
  }

  destroy() {
    if (this.engineAudio) {
      window.removeEventListener('pointerdown', this.engineAudio.unlock)
      window.removeEventListener('keydown', this.engineAudio.unlock)
      this.engineAudio.dispose()
      this.engineAudio = null
    }
    this.disposed = true
    if (!this.initialized) return
    this.initialized = false
    this.app.destroy(true, { children: true })
  }

  zoomBy(factor: number, clientPoint?: Position) {
    this.openingCamera = null
    const anchorScreen = clientPoint ? this.clientToCanvasPoint(clientPoint) : {
      x: this.host.clientWidth / 2,
      y: this.host.clientHeight / 2,
    }
    const currentZoom = this.world.scale.x
    this.zoomAnchor = {
      screen: anchorScreen,
      world: {
        x: (anchorScreen.x - this.world.x) / currentZoom,
        y: (anchorScreen.y - this.world.y) / currentZoom,
      },
    }
    this.targetZoom = Math.min(8, Math.max(0.08, this.targetZoom * factor))
  }

  getSimulationTime() {
    return this.localSimulationUpdatedAt ? this.currentSimulationTime(performance.now()) : 0
  }

  endMatch() {
    if (this.matchEnded) return
    this.localSimulationTime = this.currentSimulationTime(performance.now())
    this.simulationPaused = true
    this.matchEnded = true
    this.engineAudio?.dispose()
    this.app.stage.eventMode = 'none'
  }

  getObjectPosition(id: string): Position | null {
    const position = this.objectTargets.get(id)
    return position ? { ...position } : null
  }

  getObjectScreenFrame(id: string) {
    const view = this.objectViews.get(id)
    if (!view || !this.initialized) return null
    const screen = this.world.toGlobal(view.position)
    return { x: screen.x, y: screen.y, zoom: this.world.scale.x }
  }

  setRadioMode(enabled: boolean) {
    this.radioMode = enabled
  }

  setTransferPreview(targetId: string | null, radius: number, onRadiusChange?: (radius: number) => void, unsafe = false) {
    this.previewTargetId = targetId
    this.previewRadius = radius
    this.previewUnsafe = unsafe
    this.onPreviewRadiusChange = onRadiusChange ?? null
    this.drawTransferPreview()
  }

  setAimPreview(sources: { id: string; range: number }[]) {
    this.aimSources = sources
    if (!sources.length && !this.transferArrowSourceId && !this.transferSnapEnabled) this.aimPointer = null
    this.drawAimPreview()
  }

  setTransferArrow(sourceId: string | null) {
    this.transferArrowSourceId = sourceId
    if (!sourceId && !this.aimSources.length && !this.transferSnapEnabled) this.aimPointer = null
    this.drawAimPreview()
  }

  setTransferSnap(enabled: boolean, selectedShipId: string | null) {
    this.transferSnapEnabled = enabled
    this.transferSelectedShipId = enabled ? selectedShipId : null
    if (!enabled) this.transferSnapRings.clear()
  }

  private transferCandidates() {
    return Object.entries(this.predictionObjects).filter(([id, object]) => {
      if (!this.visibleObjectIds.has(id) || (object.life ?? 1) <= 0) return false
      return this.transferSelectedShipId ? object.type === 'NATURAL' : object.owner === this.ownerUsername && object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE'
    })
  }

  private nearestTransferCandidate(point: Position) {
    let nearest: string | null = null
    let best = Infinity
    for (const [id] of this.transferCandidates()) {
      const view = this.objectViews.get(id)
      if (!view) continue
      const distance = Math.hypot(view.x - point.x, view.y - point.y)
      if (distance < best) { nearest = id; best = distance }
    }
    return nearest
  }

  private handleMapTap(point: Position, id?: string) {
    if (this.transferSnapEnabled) {
      const candidate = this.nearestTransferCandidate(point)
      if (candidate) this.onObjectClick(candidate, point)
      return
    }
    if (id) this.onObjectClick(id, point)
    else this.onBlankClick(point)
  }

  confirmTransferCandidate() {
    if (!this.aimPointer) return false
    const point = this.world.toLocal(this.aimPointer)
    const candidate = this.transferSnapEnabled ? this.nearestTransferCandidate(point) : null
    if (!candidate) return false
    this.onObjectClick(candidate, point)
    return true
  }

  private drawTransferSnap(now: number) {
    this.transferSnapRings.clear()
    if (!this.transferSnapEnabled) return
    const pointer = this.aimPointer ? this.world.toLocal(this.aimPointer) : null
    const nearest = pointer ? this.nearestTransferCandidate(pointer) : null
    const zoom = this.world.scale.x
    for (const [id] of this.transferCandidates()) {
      const view = this.objectViews.get(id)
      if (!view) continue
      if (this.transferSelectedShipId && id !== nearest) continue
      this.transferSnapRings.circle(view.x, view.y, 20 / zoom).stroke({ color: 0x70f0ab, width: (id === nearest ? 2.5 : 1) / zoom, alpha: id === nearest ? 1 : 0.32 })
    }
    const selected = this.transferSelectedShipId ? this.objectViews.get(this.transferSelectedShipId) : undefined
    if (selected) this.transferSnapRings.circle(selected.x, selected.y, 22 / zoom).stroke({ color: 0x70f0ab, width: 2 / zoom, alpha: 0.55 + 0.4 * Math.sin(now / 400) })
  }

  launchLocalProjectile(id: string, sourceId: string, start: Position, rotation: number, speed: number, hitRadius: number, firedAt: number, range: number) {
    if (this.localProjectilePreviews.has(id) || !Number.isFinite(speed) || speed <= 0) return
    const view = new Graphics().circle(0, 0, 1.8).fill({ color: 0xff6f61, alpha: 1 })
    const rangeView = new Graphics()
    this.objects.addChild(view)
    this.blastRanges.addChild(rangeView)
    this.localProjectilePreviews.set(id, {
      view,
      rangeView,
      start,
      rotation: rotation * Math.PI / 180,
      speed,
      firedAt,
      // The client visual must obey the same range endpoint as Flask. An old
      // two-second visual grace made fast shots visibly travel far beyond
      // their configured gun range.
      expiresAt: firedAt + Math.max(0, range) / speed,
      sourceId,
      hitRadius,
      lastPosition: start,
      lastSimulationTime: firedAt,
    })
  }

  promoteLocalProjectile(localId: string, projectileId: string, firedAt: number) {
    const preview = this.localProjectilePreviews.get(localId)
    if (!preview) return
    this.localProjectilePreviews.delete(localId)
    const lifetime = preview.expiresAt - preview.firedAt
    preview.firedAt = firedAt
    preview.lastSimulationTime = Math.max(preview.lastSimulationTime, firedAt)
    preview.expiresAt = firedAt + lifetime
    this.localProjectilePreviews.set(projectileId, preview)
    if (preview.pendingHit) this.reportLocalProjectileHit(projectileId, preview, preview.pendingHit)
  }

  discardLocalProjectile(id: string) {
    const preview = this.localProjectilePreviews.get(id)
    if (!preview) return
    preview.view.destroy()
    preview.rangeView.destroy()
    this.localProjectilePreviews.delete(id)
  }

  private reconcileLocalProjectilePreviews() {
    const authoritativeProjectiles = Object.entries(this.predictionObjects).filter(([, object]) => object.sub_type === 'PROJECTILE')
    for (const [localId, preview] of this.localProjectilePreviews) {
      if (!localId.startsWith('local-projectile-')) continue
      const match = authoritativeProjectiles
        .filter(([projectileId, object]) => !this.localProjectilePreviews.has(projectileId) && object.client_shot_id === localId)
        .map(([projectileId, object]) => ({ projectileId, firedAt: projectileFiredAt(object) }))[0]
      if (match?.firedAt !== null && match) this.promoteLocalProjectile(localId, match.projectileId, match.firedAt)
    }
  }

  setOwnerUsername(username: string | null) {
    if (this.ownerUsername !== username) this.hasCenteredOnAssignedStar = false
    this.ownerUsername = username
    this.renderOwnerIndicators(Object.entries(this.predictionObjects))
    this.centerOnAssignedStar(Object.entries(this.predictionObjects))
    this.render(this.predictionUniverse, this.selectedId)
  }

  setRevealShips(enabled: boolean) {
    this.revealShips = enabled
    this.render(this.predictionUniverse, this.selectedId)
  }

  setTutorialRadarMuted(muted: boolean) {
    this.tutorialRadarMuted = muted
  }

  setTutorialRadarHighlighted(highlighted: boolean) {
    this.tutorialRadarHighlighted = highlighted
  }

  /** Restore the authored opening frame whenever a tutorial takes control. */
  restoreTutorialCamera() {
    const frame = this.tutorialCameraHome
    if (!frame || !this.app) return
    const endPosition = {
      x: this.host.clientWidth / 2 - frame.focus.x * frame.zoom,
      y: this.host.clientHeight / 2 - frame.focus.y * frame.zoom,
    }
    this.openingCamera = null
    this.zoomAnchor = null
    this.tutorialCameraReturn = {
      startedAt: performance.now(),
      startZoom: this.world.scale.x,
      endZoom: frame.zoom,
      startPosition: { x: this.world.x, y: this.world.y },
      endPosition,
    }
  }

  getObjectTutorialBounds(id: string) {
    const position = this.objectTargets.get(id) ?? objectPosition(this.predictionObjects[id] ?? {})
    if (!position || !this.app) return null
    const screen = this.world.toGlobal(position)
    const bounds = this.app.canvas.getBoundingClientRect()
    const size = 48
    return { left: bounds.left + screen.x - size / 2, top: bounds.top + screen.y - size / 2, width: size, height: size }
  }

  private calculateDetectedObjectIds(simulationTime: number) {
    const entries = Object.entries(this.predictionObjects)
    if (!this.darkForest || !this.ownerUsername) return new Set(entries.map(([id]) => id))
    const positions = predictPositions(this.predictionObjects, simulationTime)
    const positionFor = (id: string, object: UniverseObject) => positions.get(id) ?? this.objectTargets.get(id) ?? objectPosition(object)
    const radarSources = entries.flatMap(([id, object]) => {
      if (object.owner !== this.ownerUsername) return []
      const position = positionFor(id, object)
      if (!position) return []
      return Object.values(object.objects ?? {})
        .filter((attachment) => attachment.type === 'RADAR' && typeof attachment.radius === 'number' && attachment.radius > 0)
        .map((attachment) => ({ position, radius: attachment.radius! }))
    })
    const detected = new Set<string>()
    for (const [id, object] of entries) {
      if (this.revealShips && object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE') {
        detected.add(id)
        continue
      }
      if (object.owner === this.ownerUsername || object.source_objectid && this.predictionObjects[object.source_objectid]?.owner === this.ownerUsername) {
        detected.add(id)
        continue
      }
      const position = positionFor(id, object)
      if (position && radarSources.some((radar) => Math.hypot(position.x - radar.position.x, position.y - radar.position.y) <= radar.radius)) detected.add(id)
    }
    return detected
  }

  private calculateVisibleObjectIds(simulationTime: number) {
    const detected = this.calculateDetectedObjectIds(simulationTime)
    this.detectedObjectIds = detected
    if (!this.darkForest || !this.ownerUsername) return detected
    return new Set([
      ...detected,
      ...Object.entries(this.predictionObjects)
        .filter(([, object]) => isStarObject(object))
        .map(([id]) => id),
    ])
  }

  private refreshDarkForestVisibility(simulationTime: number) {
    if (!this.darkForest || !this.ownerUsername) return
    const previousDetected = new Set(this.detectedObjectIds)
    const next = this.calculateVisibleObjectIds(simulationTime)
    let changed = next.size !== this.visibleObjectIds.size
    if (!changed) next.forEach((id) => { if (!this.visibleObjectIds.has(id)) changed = true })
    if (!changed && previousDetected.size !== this.detectedObjectIds.size) changed = true
    if (!changed) this.detectedObjectIds.forEach((id) => { if (!previousDetected.has(id)) changed = true })
    if (!changed) return
    this.visibleObjectIds = next
    const visibleEntries = Object.entries(this.predictionObjects).filter(([id]) => next.has(id))
    // Stars can remain visibly present while their radar intelligence changes.
    // Re-render existing views too, so owner/life rings appear at detection.
    for (const [id, object] of visibleEntries) this.renderObject(id, object)
    this.objectViews.forEach((view, id) => { view.eventMode = next.has(id) ? 'static' : 'none' })
    const visibleObjects = Object.fromEntries(visibleEntries)
    this.renderOwnerIndicators(visibleEntries)
    this.renderAttachedObjects(visibleObjects)
    this.renderProjectileBlastRanges(visibleObjects)
    this.renderCurves(visibleObjects)
    this.renderSelection(visibleObjects)
  }

  private refreshTimedCurves() {
    // Curve validity is based on the local shared clock, not a new Firebase
    // snapshot. Re-evaluate it every frame so a planned dotted orbit becomes
    // solid exactly at valid_from, even while the player does not click.
    const visibleObjects = Object.fromEntries(
      Object.entries(this.predictionObjects).filter(([id]) => this.visibleObjectIds.has(id)),
    )
    this.renderCurves(visibleObjects)
  }

  flashHit(targetId: string, color = 0xffcf70) {
    const existing = this.hitEffectViews.get(targetId)
    if (existing) {
      drawHitRing(existing.view, color)
      existing.expiresAt = performance.now() + 850
      return
    }
    const view = new Graphics()
    drawHitRing(view, color)
    this.hitEffects.addChild(view)
    this.hitEffectViews.set(targetId, { view, expiresAt: performance.now() + 850 })
  }

  confirmProjectileHit(projectileId: string) {
    this.pendingPredictedHits.delete(projectileId)
  }

  triggerStarDeathBlast(id: string) {
    if (this.starDeathStartedAt.has(id)) return
    const position = this.objectTargets.get(id) ?? objectPosition(this.predictionObjects[id] ?? {})
    if (position) this.triggerStarDeathEffect(id, position)
  }

  resolveHitVerification(projectileId: string, status: 'confirmed' | 'rejected' | 'pending') {
    const pending = this.pendingPredictedHits.get(projectileId)
    if (!pending) return
    if (status === 'confirmed') {
      this.pendingPredictedHits.delete(projectileId)
      this.flashHit(pending.targetId, 0xff5d5d)
      return
    }
    if (status === 'rejected') {
      this.pendingPredictedHits.delete(projectileId)
      this.hiddenProjectiles.delete(projectileId)
      this.onHitCorrection(`HIT DESYNC · ${pending.targetId}`)
      return
    }
    pending.verificationRequested = false
    pending.predictedAt = this.localSimulationNow(performance.now())
  }

  private renderObject(id: string, object: UniverseObject) {
    const position = objectPosition(object)
    if (!position) {
      this.objectTargets.delete(id)
      return
    }
    let view = this.objectViews.get(id)
    if (!view) {
      view = new Container()
      view.eventMode = 'static'
      // Keep interaction forgiving without making the visible symbol larger.
      // The inverse world scale makes this a constant 16px screen radius.
      view.hitArea = new Circle(0, 0, 16)
      view.cursor = 'pointer'
      let hoverRing: Graphics | null = null
      view.on('pointerover', () => {
        this.app.canvas.style.cursor = 'pointer'
        if (isStarObject(this.predictionObjects[id] ?? object)) {
          this.hoveredStarId = id
          return
        }
        if (!hoverRing) {
          hoverRing = new Graphics().circle(0, 0, 14).stroke({ color: 0x79b8ff, width: 1.5, alpha: 0.95, pixelLine: true })
          view!.addChild(hoverRing)
        }
      })
      view.on('pointerout', () => {
        this.app.canvas.style.cursor = 'grab'
        if (this.hoveredStarId === id) {
          this.hoveredStarId = null
          this.starHoverBlast.clear()
        }
        hoverRing?.destroy()
        hoverRing = null
      })
      view.on('pointertap', (event) => {
        event.stopPropagation()
        this.handleMapTap(this.world.toLocal(event.global), id)
      })
      this.objects.addChild(view)
      this.objectViews.set(id, view)
      this.objectTargets.set(id, position)
      this.objectVisibility.set(id, 0)
      view.position.set(position.x, position.y)
    }
    if (!this.objectTargets.has(id)) this.objectTargets.set(id, position)
    if (view.children.length === 0 || this.objectIconSubtypes.get(id) !== object.sub_type) {
      this.refreshObjectSymbol(id, view, object.sub_type)
    }
    this.updateObjectLifeAppearance(id, view, object)
  }

  private trackStarLife(id: string, object: UniverseObject) {
    const life = object.life
    // `life: 0` starts the smooth red/swollen death state. The shockwave is
    // started separately by STAR_DIED.blast_at, one simulation second later.
    if (typeof life === 'number') this.knownLife.set(id, life)
  }

  private updateObjectLifeAppearance(id: string, view: Container, object: UniverseObject) {
    if (!isStarObject(object)) return
    const marker = view.children.find((child): child is Graphics => child instanceof Graphics)
    if (!marker) return
    // The ownership/status UI remains radar-gated, but an ageing or dying
    // star visibly changes colour and size for every observer.
    const target = lifeFraction(object)
    const appearance = this.displayedStarLife.get(id) ?? { current: target, target }
    appearance.target = target
    this.displayedStarLife.set(id, appearance)
    this.drawStarLifeAppearance(marker, appearance.current, this.starDeathStartedAt.get(id))
  }

  private drawStarLifeAppearance(marker: Graphics, life: number, deathStartedAt?: number) {
    const deathElapsed = deathStartedAt === undefined ? null : (performance.now() - deathStartedAt) / 1000
    if (deathElapsed !== null && deathElapsed >= 3.82) {
      drawBlackHoleRemnant(marker)
      return
    }
    // Below 40%, a star swells from its normal 4px marker to 12px and drifts
    // from white through orange to red. Screen-constant view scaling preserves
    // that readable warning at every map zoom.
    const damage = Math.max(0, Math.min(1, (0.4 - life) / 0.4))
    const flare = deathElapsed === null ? 0 : Math.max(0, 1 - deathElapsed / .75) * 4
    const radius = 4 + damage * 8 + flare
    const color = interpolateColor(0xf2f7ff, 0xff3d3d, damage)
    marker.clear()
    if (this.playgroundSatellite) {
      // Match the asset preview's soft blue halo while keeping the existing
      // life-dependent swelling and red death transition.
      const haloColor = interpolateColor(0x74bfff, 0xff3d3d, damage)
      for (let layer = 16; layer >= 1; layer--) {
        const fraction = layer / 16
        marker.circle(0, 0, radius * (1 + 1.5 * fraction)).fill({ color: haloColor, alpha: .15 * (1 - fraction) ** 1.4 })
      }
    }
    marker.circle(0, 0, radius).fill({ color: this.playgroundSatellite ? interpolateColor(0xffffff, 0xff3d3d, damage) : color })
    marker.alpha = 1
  }

  private triggerStarDeathEffect(id: string, position: Position) {
    const existing = this.starDeathEffects.get(id)
    if (existing) existing.view.destroy()
    const view = new Graphics()
    this.hitEffects.addChild(view)
    const startedAt = performance.now()
    this.starDeathStartedAt.set(id, startedAt)
    this.starDeathEffects.set(id, { view, position: { ...position }, startedAt })
  }

  private renderOwnerIndicators(entries: [string, UniverseObject][]) {
    const expected = new Set(
      this.ownerUsername
        ? entries
          .filter(([id, object]) => typeof object.owner === 'string' && object.sub_type !== 'PROJECTILE' && (!this.darkForest || this.detectedObjectIds.has(id)))
          .map(([id]) => id)
        : [],
    )
    for (const id of expected) {
      const object = this.predictionObjects[id]
      if (!object) continue
      let indicator = this.ownerIndicatorViews.get(id)
      if (!indicator) {
        indicator = new Graphics()
        this.ownerIndicators.addChild(indicator)
        this.ownerIndicatorViews.set(id, indicator)
      }
      drawOwnershipRing(indicator, object.owner === this.ownerUsername, lifeFraction(object))
    }
    this.ownerIndicatorViews.forEach((indicator, id) => {
      if (expected.has(id)) return
      indicator.destroy()
      this.ownerIndicatorViews.delete(id)
    })
  }

  private centerOnAssignedStar(entries: [string, UniverseObject][]) {
    if (this.hasCenteredOnAssignedStar || !this.ownerUsername) return
    const assignedStar = entries.find(([, object]) => (
      object.owner === this.ownerUsername && object.type === 'NATURAL'
    ))
    if (!assignedStar) return
    const position = this.objectTargets.get(assignedStar[0]) ?? objectPosition(assignedStar[1])
    if (!position) return
    const zoom = 3
    const finalFrame = frameNaturalObjects(entries, this.host.clientWidth, this.host.clientHeight)
    this.world.scale.set(zoom)
    this.targetZoom = zoom
    this.world.position.set(
      this.host.clientWidth / 2 - position.x * zoom,
      this.host.clientHeight / 2 - position.y * zoom,
    )
    if (finalFrame) {
      this.tutorialCameraHome = { zoom: finalFrame.zoom, focus: finalFrame.focus }
      this.openingCamera = {
        // Start close to the assigned star, then immediately open out to a
        // frame containing every star in the new universe.
        startedAt: performance.now() + 250,
        startZoom: zoom,
        endZoom: finalFrame.zoom,
        startFocus: position,
        endFocus: finalFrame.focus,
      }
    }
    this.hasCenteredOnAssignedStar = true
  }

  private renderCurves(allObjects: Record<string, UniverseObject>) {
    const expected = new Set<string>()
    const displayTime = this.currentSimulationTime(performance.now())
    for (const [objectId, object] of Object.entries(allObjects)) {
      // A Dark Forest match never leaks an enemy's current or planned orbit
      // before one of the local player's radars detects that object.
      if (this.darkForest && object.owner !== this.ownerUsername && !this.detectedObjectIds.has(objectId)) continue
      for (const [index, curve] of curveEntries(object.curves)) {
        if (curve.active === false) continue
        // Completed transfer/source curves no longer need server-side removal:
        // every client hides them from their shared analytic clock.
        if (typeof curve.valid_till === 'number' && curve.valid_till !== -1 && curve.valid_till <= displayTime) continue
        const id = `${objectId}:${index}`
        const focus = curve.focus1 ? allObjects[curve.focus1] : undefined
        if (!focus && curve.motion_type !== 'INTERSTELLAR_ELLIPSE' && curve.motion_type !== 'TRANSFER') continue
        // Curves remain useful without a visible focus object. In that case,
        // display the curve in the world-origin reference frame.
        const focusPosition = objectPosition(focus ?? {}) ?? { x: 0, y: 0 }
        expected.add(id)
        // Planned destination curves are dotted only before they become the
        // active trajectory. The old position worker used to persist this
        // cosmetic toggle; event-driven clients derive it from time instead.
        const hostileContact = this.darkForest && typeof object.owner === 'string' && object.owner !== this.ownerUsername
        const hostileTransfer = hostileContact && curve.motion_type !== 'ORBIT'
        const target = curveState(focusPosition, {
          ...curve,
          dotted: hostileTransfer || Boolean(curve.dotted && (typeof curve.valid_from !== 'number' || curve.valid_from > displayTime)),
        })
        target.hostile = hostileContact
        this.curveTargets.set(id, target)
        let view = this.curveViews.get(id)
        if (!view) {
          view = new Graphics()
          this.curves.addChild(view)
          this.curveViews.set(id, view)
          this.curveStates.set(id, target)
          this.curveVisibility.set(id, 0)
        }
      }
    }
    this.curveViews.forEach((_view, id) => { if (!expected.has(id)) this.curveTargets.delete(id) })
  }

  private renderAttachedObjects(allObjects: Record<string, UniverseObject>) {
    const expected = new Set<string>()
    for (const [ownerId, object] of Object.entries(allObjects)) {
      // A visible but unscanned star must not reveal its mounted radar range.
      if (this.darkForest && !this.detectedObjectIds.has(ownerId)) continue
      for (const [attachedId, attached] of Object.entries(object.objects ?? {})) {
        if (attached.type !== 'RADAR' || typeof attached.radius !== 'number' || attached.radius <= 0) continue
        const id = `${ownerId}:${attachedId}`
        expected.add(id)
        let view = this.radarViews.get(id)
        if (!view) {
          view = new Graphics()
          this.radarRanges.addChild(view)
          this.radarViews.set(id, view)
          this.radarOwners.set(id, ownerId)
        }
        this.radarRadii.set(id, attached.radius)
      }
    }
    this.radarViews.forEach((view, id) => {
      if (expected.has(id)) return
      view.destroy()
      this.radarViews.delete(id)
      this.radarOwners.delete(id)
      this.radarRadii.delete(id)
    })
  }

  private renderProjectileBlastRanges(allObjects: Record<string, UniverseObject>) {
    const expected = new Set<string>()
    for (const [objectId, object] of Object.entries(allObjects)) {
      if (object.sub_type !== 'PROJECTILE' || typeof object.hit_radius !== 'number' || object.hit_radius <= 0) continue
      expected.add(objectId)
      if (!this.blastViews.has(objectId)) {
        const view = new Graphics()
        this.blastRanges.addChild(view)
        this.blastViews.set(objectId, view)
      }
      this.blastRadii.set(objectId, object.hit_radius)
    }
    this.blastViews.forEach((view, objectId) => {
      if (expected.has(objectId)) return
      view.destroy()
      this.blastViews.delete(objectId)
      this.blastRadii.delete(objectId)
    })
  }

  private renderSelection(allObjects: Record<string, UniverseObject>) {
    const object = this.selectedId ? allObjects[this.selectedId] : undefined
    const key = this.selectedId && object ? `${this.selectedId}:${object.type ?? ''}:${object.sub_type ?? ''}` : null
    // Location updates arrive continuously. The callout content does not
    // change with them, so preserve the existing Pixi nodes and let animate()
    // move the callout with its selected object.
    if (key && key === this.selectionContentKey && this.selectionRing) return
    this.selections.removeChildren().forEach((child) => child.destroy())
    this.selectionRing = null
    this.selectionLine = null
    this.selectionPanel = null
    this.selectionContentKey = key
    if (!this.selectedId || !object) return
    const view = this.objectViews.get(this.selectedId)
    if (!view) return
    const ring = new Graphics().circle(0, 0, 9).stroke({ color: 0x79b8ff, width: 1, pixelLine: true })
    this.selectionRing = ring
    // Object information belongs in the command sidebar, not over the map.
    this.selections.addChild(ring)
  }

  private updateScreenConstantSizes() {
    const inverseZoom = 1 / this.world.scale.x
    this.objectViews.forEach((view) => view.scale.set(inverseZoom))
    this.selections.children.forEach((view) => view.scale.set(inverseZoom))
  }

  private animate = () => {
    if (this.matchEnded) return
    const now = performance.now()
    const delta = this.lastFrameTime ? Math.min((now - this.lastFrameTime) / 1000, 0.1) : 0
    this.lastFrameTime = now
    this.themeProgress = Math.max(0, Math.min(1, this.themeProgress + delta * (this.transferSnapEnabled ? 1 : -1)))
    const mix = this.themeProgress
    this.radioProgress = Math.max(0, Math.min(1, this.radioProgress + delta * (this.radioMode ? 1 : -1)))
    const radioFade = 1 - this.radioProgress ** 2 * (3 - 2 * this.radioProgress)
    this.app.renderer.background.color = blendColor(this.playgroundSatellite ? 0x02050a : mapThemes.default.background, mapThemes.transfer.background, mix)
    this.grid.tint = blendColor(mapThemes.default.gridTint, mapThemes.transfer.gridTint, mix)
    this.starfield.tint = blendColor(mapThemes.default.starfieldTint, mapThemes.transfer.starfieldTint, mix)
    this.grid.alpha = 1 - 0.65 * mix
    this.starfield.alpha = 1 - 0.7 * mix
    this.radarRanges.alpha = (1 - mix) * radioFade
    this.selections.alpha = (1 - mix) * radioFade
    for (const layer of [this.curves, this.ownerIndicators, this.blastRanges, this.aimPreview, this.transferPreview, this.transferSnapRings]) layer.alpha = radioFade
    const reconcilingPause = now < this.pauseReconciliationUntil
    const easing = 1 - Math.exp(-(reconcilingPause ? 6 : 18) * delta)
    const fade = Math.min(1, delta * 4)

    const tutorialReturn = this.tutorialCameraReturn
    const opening = this.openingCamera
    if (tutorialReturn) {
      const progress = Math.min(1, Math.max(0, (now - tutorialReturn.startedAt) / 650))
      const eased = 1 - (1 - progress) ** 3
      const zoom = tutorialReturn.startZoom + (tutorialReturn.endZoom - tutorialReturn.startZoom) * eased
      this.world.scale.set(zoom)
      this.world.position.set(
        tutorialReturn.startPosition.x + (tutorialReturn.endPosition.x - tutorialReturn.startPosition.x) * eased,
        tutorialReturn.startPosition.y + (tutorialReturn.endPosition.y - tutorialReturn.startPosition.y) * eased,
      )
      if (progress >= 1) {
        this.targetZoom = tutorialReturn.endZoom
        this.tutorialCameraReturn = null
      }
    } else if (opening) {
      // Same accelerated profile as the intro camera: it starts almost still
      // at the assigned star, then quickly opens out to reveal the map.
      const progress = Math.min(1, Math.max(0, (now - opening.startedAt) / 1000))
      const easeIn = progress ** 4
      const zoom = opening.startZoom + (opening.endZoom - opening.startZoom) * easeIn
      const focusX = opening.startFocus.x + (opening.endFocus.x - opening.startFocus.x) * easeIn
      const focusY = opening.startFocus.y + (opening.endFocus.y - opening.startFocus.y) * easeIn
      this.world.scale.set(zoom)
      this.world.position.set(this.host.clientWidth / 2 - focusX * zoom, this.host.clientHeight / 2 - focusY * zoom)
      if (progress >= 1) {
        this.targetZoom = opening.endZoom
        this.openingCamera = null
      }
    } else {
      const zoom = this.world.scale.x + (this.targetZoom - this.world.scale.x) * easing
      this.world.scale.set(zoom)
    }
    if (!this.openingCamera && !this.tutorialCameraReturn && this.zoomAnchor) {
      const zoom = this.world.scale.x
      this.world.position.set(
        this.zoomAnchor.screen.x - this.zoomAnchor.world.x * zoom,
        this.zoomAnchor.screen.y - this.zoomAnchor.world.y * zoom,
      )
      if (Math.abs(this.targetZoom - zoom) < 0.0001) this.zoomAnchor = null
    }

    const zoom = this.world.scale.x
    const simulationTime = this.currentSimulationTime(now)
    if (this.localSimulationUpdatedAt && !this.simulationPaused) {
      const positions = predictPositions(this.predictionObjects, simulationTime)
      positions.forEach((position, id) => this.objectTargets.set(id, position))
      this.detectPredictedHits(positions, simulationTime)
      this.requestDueHitVerifications(simulationTime)
    }
    this.refreshDarkForestVisibility(simulationTime)
    this.refreshTimedCurves()
    const futurePositions = predictPositions(this.predictionObjects, simulationTime + 0.02)
    let engineStrength = 0

    this.objectViews.forEach((view, id) => {
      const target = this.objectTargets.get(id)
      const object = this.predictionObjects[id]
      const radioObject = object?.type === 'NATURAL' || (object?.type === 'ARTIFICIAL' && object.owner === this.ownerUsername && object.sub_type !== 'PROJECTILE')
      view.visible = radioObject || radioFade > 0
      // A received fire event owns the projectile's visual for its entire
      // flight. Firebase still supplies the shared projectile record, but it
      // must not replace the client prediction mid-flight or produce a pause
      // while the two representations reconcile.
      const shouldShow = Boolean(target)
        && this.visibleObjectIds.has(id)
        && !this.localProjectilePreviews.has(id)
        && !this.hiddenProjectiles.has(id)
        && !isExpiredProjectile(object, simulationTime)
      const visible = Math.max(0, Math.min(1, (this.objectVisibility.get(id) ?? 0) + (shouldShow ? fade : -fade)))
      this.objectVisibility.set(id, visible)
      if (target) view.position.set(view.x + (target.x - view.x) * easing, view.y + (target.y - view.y) * easing)
      view.alpha = visible * (radioObject ? 1 : radioFade)
      view.scale.set((1 / zoom) * (0.6 + visible * 0.4))
      if (object?.sub_type === 'cruise_level_1') {
        const icon = view.children.find(child => child instanceof Sprite)
        const future = futurePositions?.get(id)
        if (icon && target && future) {
          const dx = future.x - target.x
          const dy = future.y - target.y
          if (Math.hypot(dx, dy) > 0.0001) icon.rotation = Math.atan2(dy, dx) + Math.PI / 4
        }
        let flame = view.getChildByLabel('satellite-exhaust') as Graphics | null
        const { departure: burn, arrival } = engineBurnPhases(curveEntries(object.curves).map(([, curve]) => curve), simulationTime)
        if (object.owner === this.ownerUsername && !this.simulationPaused && !this.radioMode) engineStrength = Math.max(engineStrength, burn, arrival)
        if (burn > .001 && icon && !this.radioMode) {
          const angle = icon.rotation + Math.PI / 4
          if (!flame) {
            flame = new Graphics({ label: 'satellite-exhaust' })
            view.addChildAt(flame, 0)
          }
          flame.visible = true
          flame.rotation = angle
          flame.scale.set(1)
          flame.alpha = Math.sqrt(burn)
          const length = [19, 16, 22, 15, 20, 17][Math.floor(now / 53) % 6] * burn
          flame.clear().moveTo(-3, 6).quadraticCurveTo(-6, 6 + length * .3, 0, 6 + length).quadraticCurveTo(6, 6 + length * .3, 3, 6).closePath().fill({ color: 0x258cff, alpha: .65 })
            .moveTo(-2, 6).quadraticCurveTo(-3, 6 + length * .2, 0, 6 + length * .72).quadraticCurveTo(3, 6 + length * .2, 2, 6).closePath().fill({ color: 0x70eaff })
            .moveTo(-1, 6).lineTo(0, 6 + length * .4).lineTo(1, 6).closePath().fill({ color: 0xeaffff })
        } else if (flame) flame.visible = false
        let rcs = view.getChildByLabel('satellite-rcs') as Graphics | null
        if (arrival > .001 && icon && !this.radioMode) {
          if (!rcs) {
            rcs = new Graphics({ label: 'satellite-rcs' })
            view.addChild(rcs)
          }
          rcs.visible = true
          rcs.rotation = icon.rotation + Math.PI / 4
          rcs.alpha = Math.sqrt(arrival)
          rcs.clear()
          const length = [19, 16, 22, 15, 20, 17][Math.floor(now / 53) % 6] * arrival * 1.5
          for (const side of [-1, 1]) {
            const x = side * 2.8
            const y = -.35
            const tip = x + side * length * .21
            rcs.moveTo(x - .65, y).quadraticCurveTo(x - .9, y - length * .35, tip, y - length).quadraticCurveTo(x + .9, y - length * .35, x + .65, y).closePath().fill({ color: 0xffffff, alpha: .35 })
              .moveTo(x - .4, y).quadraticCurveTo(x - .5, y - length * .25, x + side * length * .13, y - length * .62).quadraticCurveTo(x + .5, y - length * .25, x + .4, y).closePath().fill({ color: 0xffffff, alpha: .9 })
          }
        } else if (rcs) rcs.visible = false
      }
      if (!target && visible === 0) {
        view.destroy()
        this.objectViews.delete(id)
        this.objectVisibility.delete(id)
        this.objectIconSubtypes.delete(id)
      }
    })
    this.engineAudio?.update(engineStrength)

    // Life changes arrive as discrete Firebase values; ease the visual state
    // every rendered frame so a star's colour and size never jump.
    this.displayedStarLife.forEach((appearance, id) => {
      appearance.current += (appearance.target - appearance.current) * (1 - Math.exp(-4.5 * delta))
      if (Math.abs(appearance.target - appearance.current) < .001) appearance.current = appearance.target
      const view = this.objectViews.get(id)
      const object = this.predictionObjects[id]
      const marker = view?.children.find((child): child is Graphics => child instanceof Graphics)
      if (object && isStarObject(object) && marker) this.drawStarLifeAppearance(marker, appearance.current, this.starDeathStartedAt.get(id))
    })

    this.localProjectilePreviews.forEach((preview, id) => {
      const elapsed = Math.max(0, Math.min(simulationTime - preview.firedAt, preview.expiresAt - preview.firedAt))
      const position = preview.stoppedPosition ?? {
        x: preview.start.x + Math.cos(preview.rotation) * preview.speed * elapsed,
        y: preview.start.y + Math.sin(preview.rotation) * preview.speed * elapsed,
      }
      if (simulationTime > preview.expiresAt) {
        preview.view.destroy()
        preview.rangeView.destroy()
        this.localProjectilePreviews.delete(id)
        return
      }
      // A locally named shot may contact something before Flask returns its
      // permanent projectile ID. Keep both layers hidden while it waits to be
      // promoted; otherwise the next animation frame restores rangeView.alpha
      // and leaves a moving blast circle after the dot has vanished.
      if (preview.pendingHit) {
        preview.view.alpha = 0
        preview.rangeView.alpha = 0
        return
      }
      const hit = this.detectLocalProjectilePreviewHit(id, preview, position, simulationTime)
      if (hit) {
        if (id.startsWith('local-projectile-')) {
          preview.pendingHit = hit
          // The server-generated projectile ID may not have returned yet.
          // Hide this one immediately instead of leaving it frozen at contact;
          // promoteLocalProjectile will submit this queued verification once
          // the ID arrives.
          preview.view.alpha = 0
          preview.rangeView.alpha = 0
        } else {
          this.reportLocalProjectileHit(id, preview, hit)
        }
        return
      }
      preview.view.position.set(position.x, position.y)
      preview.view.scale.set(1 / zoom)
      preview.rangeView.position.set(position.x, position.y)
      preview.rangeView.alpha = 1
      drawBlastRange(preview.rangeView, preview.hitRadius, (Math.sin((now / 1000) * Math.PI * 6) + 1) / 2)
      preview.lastPosition = position
      preview.lastSimulationTime = simulationTime
    })

    this.ownerIndicatorViews.forEach((indicator, id) => {
      const owner = this.objectViews.get(id)
      if (!owner) {
        indicator.alpha = 0
        return
      }
      indicator.position.copyFrom(owner.position)
      indicator.scale.set(1 / zoom)
      const life = lifeFraction(this.predictionObjects[id])
      const pulse = life < 0.1
        ? 0.35 + ((Math.sin(now / 65) + 1) / 2) * 0.65
        : life < 0.25
          ? 0.5 + ((Math.sin(now / 220) + 1) / 2) * 0.5
          : 1
      const object = this.predictionObjects[id]
      const enemyShip = object?.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE' && typeof object.owner === 'string' && object.owner !== this.ownerUsername
      indicator.alpha = owner.alpha * pulse * (enemyShip ? 1 : 1 - mix)
    })

    this.hitEffectViews.forEach((effect, id) => {
      const target = this.objectViews.get(id)
      const remaining = effect.expiresAt - now
      if (!target || remaining <= 0) {
        effect.view.destroy()
        this.hitEffectViews.delete(id)
        return
      }
      const progress = 1 - remaining / 850
      effect.view.position.copyFrom(target.position)
      effect.view.scale.set((1 / zoom) * (1 + progress * 0.65))
      effect.view.alpha = Math.max(0, 1 - progress) * target.alpha
    })

    this.starDeathEffects.forEach((effect, id) => {
      const elapsed = (now - effect.startedAt) / 1000
      if (elapsed > 3.9) {
        effect.view.destroy()
        this.starDeathEffects.delete(id)
        return
      }
      const maxRadius = Math.hypot(this.host.clientWidth, this.host.clientHeight) / zoom
      drawStarDeathShockwaves(effect.view, elapsed, maxRadius)
      effect.view.position.set(effect.position.x, effect.position.y)
      effect.view.alpha = 1
    })

    const focusedTransferShip = this.transferSelectedShipId ?? (this.transferSnapEnabled && this.aimPointer ? this.nearestTransferCandidate(this.world.toLocal(this.aimPointer)) : null)
    this.curveViews.forEach((view, id) => {
      const target = this.curveTargets.get(id)
      const objectId = id.slice(0, id.indexOf(':'))
      const shouldShow = Boolean(target) && !isExpiredProjectile(this.predictionObjects[objectId], simulationTime)
      const visible = Math.max(0, Math.min(1, (this.curveVisibility.get(id) ?? 0) + (shouldShow ? fade : -fade)))
      this.curveVisibility.set(id, visible)
      const current = this.curveStates.get(id)
      if (target && current) {
        const next = interpolateCurve(current, target, easing)
        this.curveStates.set(id, next)
        drawEllipse(view, next)
      }
      const selectedOrbit = objectId === focusedTransferShip
      const object = this.predictionObjects[objectId]
      const enemyShip = object?.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE' && typeof object.owner === 'string' && object.owner !== this.ownerUsername
      view.alpha = visible * (selectedOrbit || enemyShip ? 1 : 1 - mix)
      if (!target && visible === 0) {
        view.destroy()
        this.curveViews.delete(id)
        this.curveStates.delete(id)
        this.curveVisibility.delete(id)
      }
    })

    this.radarViews.forEach((view, id) => {
      const owner = this.radarOwners.get(id)
      const object = owner ? this.objectViews.get(owner) : undefined
      if (!object) {
        view.alpha = 0
        return
      }
      view.position.copyFrom(object.position)
      view.alpha = object.alpha
      const radius = this.radarRadii.get(id)
      const enemyRadar = Boolean(owner && this.ownerUsername && this.predictionObjects[owner]?.owner !== this.ownerUsername)
      const ownedRadar = Boolean(owner && this.predictionObjects[owner]?.owner === this.ownerUsername)
      const muted = Boolean(this.tutorialRadarMuted && ownedRadar && !enemyRadar)
      const highlighted = Boolean(this.tutorialRadarHighlighted && ownedRadar && !enemyRadar)
      if (radius) drawRadarRange(view, radius, rippleProgress(id, now), enemyRadar, muted, highlighted, mix)
    })

    this.blastViews.forEach((view, objectId) => {
      const projectile = this.objectViews.get(objectId)
      const radius = this.blastRadii.get(objectId)
      // The local fire-event visual owns this projectile during flight. Do
      // not also render Firebase's blast layer, otherwise its ring can keep
      // moving after the predicted dot has disappeared at contact.
      if (!projectile || !radius || this.localProjectilePreviews.has(objectId) || this.hiddenProjectiles.has(objectId)) {
        view.alpha = 0
        return
      }
      view.position.copyFrom(projectile.position)
      view.alpha = projectile.alpha
      drawBlastRange(view, radius, (Math.sin((now / 1000) * Math.PI * 6) + 1) / 2)
    })
    const blastId = this.hoveredStarId
    const hoveredStar = blastId ? this.objectTargets.get(blastId) : null
    if (hoveredStar && blastId && isStarObject(this.predictionObjects[blastId] ?? {})) {
      const object = this.predictionObjects[blastId] ?? {}
      const radius = typeof object.death_blast_radius === 'number' ? object.death_blast_radius : DEFAULT_STAR_DEATH_BLAST_RADIUS
      this.starHoverBlast.position.set(hoveredStar.x, hoveredStar.y)
      drawStarBlastRadius(this.starHoverBlast, Number.isFinite(radius) && radius > 0 ? radius : 200)
      this.starHoverBlast.alpha = 1 - mix
    } else {
      this.starHoverBlast.alpha = 0
    }
    this.drawTransferPreview()
    this.drawAimPreview()
    this.drawTransferSnap(now)

    const ring = this.selectionRing
    const selected = this.selectedId ? this.objectViews.get(this.selectedId) : undefined
    if (ring && this.selectionLine && this.selectionPanel && selected) {
      const pulse = 1 + Math.sin(now / 260) * 0.12
      ring.position.copyFrom(selected.position)
      ring.scale.set((1 / zoom) * pulse)
      ring.alpha = 0.55 + Math.sin(now / 260) * 0.2
      const panelX = selected.x + 30 / zoom
      const panelY = selected.y - 52 / zoom
      this.selectionPanel.position.set(panelX, panelY)
      this.selectionPanel.scale.set(1 / zoom)
      this.selectionLine.clear()
        .moveTo(selected.x, selected.y)
        .lineTo(panelX, panelY)
        .stroke({ color: 0x79b8ff, width: 1, alpha: 0.85, pixelLine: true })
    }
  }

  private makeObjectCallout(id: string, object: UniverseObject) {
    const panel = new Container()
    const background = new Graphics()
      .roundRect(0, 0, 220, 112, 2)
      .fill({ color: 0x040f19, alpha: 0.94 })
      .stroke({ color: 0x4d738c, width: 1, pixelLine: true })
    const title = new Text({ text: 'SELECTED OBJECT', style: { fill: 0x79b8ff, fontFamily: 'monospace', fontSize: 10 } })
    const name = new Text({ text: id, style: { fill: 0xffffff, fontFamily: 'monospace', fontSize: 13 } })
    const type = new Text({ text: `TYPE      ${object.type ?? 'UNKNOWN'}`, style: { fill: 0xdceeff, fontFamily: 'monospace', fontSize: 11 } })
    const subtype = new Text({ text: `SUBTYPE   ${object.sub_type ?? 'UNKNOWN'}`, style: { fill: 0xdceeff, fontFamily: 'monospace', fontSize: 11 } })
    const life = new Text({ text: `LIFE      ${formatLife(object.life)}`, style: { fill: 0x8ff0bd, fontFamily: 'monospace', fontSize: 11 } })
    title.position.set(13, 11)
    name.position.set(13, 29)
    type.position.set(13, 55)
    subtype.position.set(13, 73)
    life.position.set(13, 91)
    panel.addChild(background, title, name, type, subtype, life)
    return panel
  }

  private refreshObjectSymbol(id: string, view: Container, subtype: string | undefined) {
    this.objectIconSubtypes.set(id, subtype)
    view.removeChildren().forEach((child) => child.destroy())
    const isProjectile = subtype === 'PROJECTILE'
    const isDeadStar = subtype === 'DEAD_STAR'
    const fallbackMarker = new Graphics().circle(0, 0, isProjectile ? 1.8 : isDeadStar ? 5 : 4).fill({ color: isProjectile || isDeadStar ? 0xff4d4d : 0xf2f7ff })
    view.addChild(fallbackMarker)
    if (isProjectile) return
    void this.applySubtypeIcon(id, view, subtype, fallbackMarker)
  }

  private async applySubtypeIcon(id: string, view: Container, subtype: string | undefined, fallbackMarker: Graphics) {
    const satellite = subtype === 'cruise_level_1'
    const url = satellite ? '/icons/satellite-ship.svg' : subtype ? subtypeIconUrls[subtype] : undefined
    if (!url) return
    try {
      const texture = await Assets.load<Texture>(url)
      if (view.destroyed || this.objectIconSubtypes.get(id) !== subtype) return
      const icon = new Sprite(texture)
      icon.anchor.set(0.5)
      icon.width = satellite ? 28 : 18
      icon.height = satellite ? 28 : 18
      icon.tint = 0xf2f7ff
      fallbackMarker.visible = false
      view.addChild(icon)
    } catch (error) {
      console.error(`Could not load icon for subtype ${subtype}:`, error)
    }
  }

  private makeStarfield() {
    const stars = new Graphics()
    for (let i = 0; i < 400; i++) {
      const x = ((i * 919) % 4000) - 2000
      const y = ((i * 613) % 3000) - 1500
      stars.circle(x, y, i % 7 === 0 ? 1.2 : 0.65)
    }
    return stars.fill({ color: 0xffffff, alpha: this.playgroundSatellite ? 0.22 : 0.55 })
  }

  private makeGrid() {
    const grid = new Graphics()
    const size = 5_000
    const step = 100
    for (let coordinate = -size; coordinate <= size; coordinate += step) {
      grid.moveTo(coordinate, -size).lineTo(coordinate, size)
      grid.moveTo(-size, coordinate).lineTo(size, coordinate)
    }
    grid.stroke({ color: 0x1c3549, width: 1, alpha: this.playgroundSatellite ? 0.18 : 0.4, pixelLine: true })
    grid.moveTo(-size, 0).lineTo(size, 0).moveTo(0, -size).lineTo(0, size)
    grid.stroke({ color: 0x47718f, width: 1, alpha: this.playgroundSatellite ? 0.32 : 0.65, pixelLine: true })
    return grid
  }

  private installCameraControls() {
    const canvas = this.app.canvas
    canvas.addEventListener('pointerdown', (event) => {
      if (this.isScreenPointOnPreviewRim(event)) {
        this.dragging = false
        return
      }
      this.dragging = true
      this.zoomAnchor = null
      this.dragStart = { x: event.clientX, y: event.clientY, worldX: this.world.x, worldY: this.world.y }
      canvas.setPointerCapture(event.pointerId)
    })
    canvas.addEventListener('pointermove', (event) => {
      if (!this.dragging) return
      this.world.position.set(this.dragStart.worldX + event.clientX - this.dragStart.x, this.dragStart.worldY + event.clientY - this.dragStart.y)
    })
    canvas.addEventListener('pointerup', () => { this.dragging = false })
    canvas.addEventListener('pointerleave', () => { this.aimPointer = null; this.drawAimPreview() })
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault()
      this.zoomBy(event.deltaY > 0 ? 0.9 : 1.1, { x: event.clientX, y: event.clientY })
    }, { passive: false })
  }

  private clientToCanvasPoint(point: Position): Position {
    const bounds = this.app.canvas.getBoundingClientRect()
    return { x: point.x - bounds.left, y: point.y - bounds.top }
  }

  private startPreviewDrag = (event: FederatedPointerEvent) => {
    if (!this.isOnPreviewRim(event)) return
    event.stopPropagation()
    this.dragging = false
    this.previewDragging = true
    this.app.canvas.style.cursor = 'grabbing'
  }

  private movePreviewDrag = (event: FederatedPointerEvent) => {
    if (!this.previewDragging || !this.previewTargetId) return
    const target = this.objectTargets.get(this.previewTargetId)
    if (!target) return
    const point = this.world.toLocal(event.global)
    const radius = Math.max(20, Math.hypot(point.x - target.x, point.y - target.y))
    this.previewRadius = radius
    this.drawTransferPreview()
    this.onPreviewRadiusChange?.(radius)
  }

  private stopPreviewDrag = () => {
    if (!this.previewDragging) return
    this.previewDragging = false
    this.app.canvas.style.cursor = 'grab'
  }

  private moveAimPreview = (event: FederatedPointerEvent) => {
    if (!this.aimSources.length && !this.transferArrowSourceId && !this.transferSnapEnabled) return
    this.aimPointer = { x: event.global.x, y: event.global.y }
    this.drawAimPreview()
  }

  private drawAimPreview() {
    this.aimPreview.clear()
    const pointer = this.aimPointer ? this.world.toLocal(this.aimPointer) : null
    if (pointer && this.transferArrowSourceId) {
      const source = this.objectTargets.get(this.transferArrowSourceId)
      if (source) {
        const candidate = this.transferSnapEnabled ? this.nearestTransferCandidate(pointer) : null
        const destination = (candidate ? this.objectViews.get(candidate)?.position : null) ?? pointer
        const dx = destination.x - source.x, dy = destination.y - source.y
        const length = Math.hypot(dx, dy)
        if (length > 0.001) {
          const ux = dx / length, uy = dy / length
          const head = Math.min(length / 2, 14 / this.world.scale.x)
          const x = destination.x - ux * head, y = destination.y - uy * head
          this.aimPreview.moveTo(source.x, source.y).lineTo(destination.x, destination.y)
            .moveTo(x - uy * head * 0.45, y + ux * head * 0.45).lineTo(destination.x, destination.y)
            .lineTo(x + uy * head * 0.45, y - ux * head * 0.45)
            .stroke({ color: 0x83c9ff, width: 1.5, alpha: 0.9, pixelLine: true })
        }
      }
    }
    if (!this.aimSources.length) return
    for (const { id, range } of this.aimSources) {
      const source = this.objectTargets.get(id)
      if (!source || range <= 0) continue
      if (!pointer) continue
      const dx = pointer.x - source.x
      const dy = pointer.y - source.y
      const length = Math.hypot(dx, dy)
      if (length < 0.001) continue
      const directionX = dx / length
      const directionY = dy / length
      const dashLength = 12
      const gapLength = 8
      for (let distance = 0; distance < range; distance += dashLength + gapLength) {
        const end = Math.min(range, distance + dashLength)
        this.aimPreview
          .moveTo(source.x + directionX * distance, source.y + directionY * distance)
          .lineTo(source.x + directionX * end, source.y + directionY * end)
      }
      this.aimPreview.stroke({ color: 0xffe8a3, width: 1, alpha: length <= range ? 0.85 : 0.3, pixelLine: true })
    }
    if (pointer) {
      const { x, y } = pointer
      const scale = 1 / this.world.scale.x
      for (let radius = 12; radius >= 2; radius--) {
        this.aimPreview.circle(x, y, radius * scale).fill({ color: 0xff3434, alpha: 0.055 })
      }
      this.aimPreview.circle(x, y, 2 * scale).fill({ color: 0xff7777, alpha: 0.9 })
    }
  }

  private detectPredictedHits(positions: Map<string, Position>, simulationTime: number) {
    const previousTime = this.lastPredictedSimulationTime
    if (previousTime === null || simulationTime <= previousTime) {
      this.lastObjectPositions = new Map(positions)
      this.lastPredictedSimulationTime = simulationTime
      return
    }
    for (const [projectileId, projectile] of Object.entries(this.predictionObjects)) {
      if (
        projectile.sub_type !== 'PROJECTILE'
        || this.localProjectilePreviews.has(projectileId)
        || this.hiddenProjectiles.has(projectileId)
        || this.pendingPredictedHits.has(projectileId)
      ) continue
      const radius = projectile.hit_radius
      const current = positions.get(projectileId)
      if (typeof radius !== 'number' || radius <= 0 || !current) continue
      const firedAt = projectileFiredAt(projectile)
      const expiry = curveEntries(projectile.curves).find(([, curve]) => curve.type === 'STRAIGHT_LINE')?.[1].valid_till ?? simulationTime
      const isNew = !this.lastObjectPositions.has(projectileId)
      const from = isNew ? firedAt ?? previousTime : Math.max(previousTime, firedAt ?? previousTime)
      const until = expiry === -1 ? simulationTime : Math.min(simulationTime, expiry)
      if (until <= from) continue
      const startPositions = isNew || from !== previousTime ? predictPositions(this.predictionObjects, from) : this.lastObjectPositions
      const endPositions = until !== simulationTime ? predictPositions(this.predictionObjects, until) : positions
      const previous = startPositions.get(projectileId) ?? current
      const endpoint = endPositions.get(projectileId) ?? current
      let firstHit: { targetId: string; fraction: number; clientDistance: number } | null = null
      const shooterOwner = projectile.owner ?? this.predictionObjects[projectile.source_objectid ?? '']?.owner
      for (const [targetId, target] of Object.entries(this.predictionObjects)) {
        if (targetId === projectileId || targetId === projectile.source_objectid || target.sub_type === 'PROJECTILE') continue
        if (shooterOwner && target.owner === shooterOwner) continue
        if (typeof target.life === 'number' && target.life <= 0) continue
        const targetPosition = endPositions.get(targetId)
        const targetPrevious = startPositions.get(targetId) ?? targetPosition
        if (!targetPosition || !targetPrevious) continue
        const fraction = sweptCircleIntersection(previous, endpoint, targetPrevious, targetPosition, radius)
        if (fraction === null || (firstHit && fraction >= firstHit.fraction)) continue
        firstHit = {
          targetId,
          fraction,
          clientDistance: movingDistanceAt(previous, endpoint, targetPrevious, targetPosition, fraction),
        }
      }
      if (firstHit) {
        const hitTime = from + (until - from) * firstHit.fraction
        this.pendingPredictedHits.set(projectileId, { targetId: firstHit.targetId, predictedAt: hitTime, clientDistance: firstHit.clientDistance })
        this.hiddenProjectiles.add(projectileId)
        this.objectVisibility.set(projectileId, 0)
        this.flashHit(firstHit.targetId)
      }
    }
    this.detectPredictedObjectCollisions(positions, simulationTime)
    this.lastObjectPositions = new Map(positions)
    this.lastPredictedSimulationTime = simulationTime
  }

  private detectPredictedObjectCollisions(positions: Map<string, Position>, simulationTime: number) {
    const previousTime = this.lastPredictedSimulationTime
    if (previousTime === null) return
    const candidates = Object.entries(this.predictionObjects).filter(([, object]) => (
      object.sub_type !== 'PROJECTILE' && typeof object.life === 'number' && object.life > 0
    ))
    for (let firstIndex = 0; firstIndex < candidates.length; firstIndex += 1) {
      const [firstId, first] = candidates[firstIndex]
      for (const [secondId, second] of candidates.slice(firstIndex + 1)) {
        const pairId = [firstId, secondId].sort().join(':')
        if (this.reportedCollisionPairs.has(pairId)) continue
        const radius = collisionRadius(first, second)
        if (radius === null) continue
        const firstCurrent = positions.get(firstId)
        const secondCurrent = positions.get(secondId)
        if (!firstCurrent || !secondCurrent) continue
        const firstPrevious = this.lastObjectPositions.get(firstId) ?? firstCurrent
        const secondPrevious = this.lastObjectPositions.get(secondId) ?? secondCurrent
        const fraction = sweptCircleIntersection(firstPrevious, firstCurrent, secondPrevious, secondCurrent, radius)
        if (fraction === null) continue
        this.reportedCollisionPairs.add(pairId)
        const hitTime = previousTime + (simulationTime - previousTime) * fraction
        this.flashHit(firstId)
        this.flashHit(secondId)
        this.onCollisionVerification(firstId, secondId, hitTime)
      }
    }
  }

  private detectLocalProjectilePreviewHit(projectileId: string, preview: LocalProjectilePreview, current: Position, simulationTime: number) {
    let firstHit: { targetId: string; fraction: number; clientDistance: number } | null = null
    const shooterOwner = this.predictionObjects[projectileId]?.owner ?? this.predictionObjects[preview.sourceId]?.owner ?? this.ownerUsername
    for (const [targetId, target] of Object.entries(this.predictionObjects)) {
      if (targetId === projectileId || targetId === preview.sourceId || target.sub_type === 'PROJECTILE') continue
      if (shooterOwner && target.owner === shooterOwner) continue
      const targetCurrent = this.objectTargets.get(targetId)
      if (!targetCurrent) continue
      const targetPrevious = this.lastObjectPositions.get(targetId) ?? targetCurrent
      const fraction = sweptCircleIntersection(preview.lastPosition, current, targetPrevious, targetCurrent, preview.hitRadius)
      if (fraction === null || (firstHit && fraction >= firstHit.fraction)) continue
      firstHit = {
        targetId,
        fraction,
        clientDistance: movingDistanceAt(preview.lastPosition, current, targetPrevious, targetCurrent, fraction),
      }
    }
    if (!firstHit) return null
    return {
      ...firstHit,
      hitTime: preview.lastSimulationTime + (simulationTime - preview.lastSimulationTime) * firstHit.fraction,
    }
  }

  private reportLocalProjectileHit(projectileId: string, preview: LocalProjectilePreview, hit: { targetId: string; hitTime: number; clientDistance: number }) {
    preview.view.destroy()
    preview.rangeView.destroy()
    this.localProjectilePreviews.delete(projectileId)
    this.pendingPredictedHits.set(projectileId, {
      targetId: hit.targetId,
      predictedAt: hit.hitTime,
      clientDistance: hit.clientDistance,
    })
    this.hiddenProjectiles.add(projectileId)
    this.flashHit(hit.targetId)
  }

  private requestDueHitVerifications(simulationTime: number) {
    for (const [projectileId, pending] of this.pendingPredictedHits) {
      if (pending.verificationRequested) continue
      pending.verificationRequested = true
      this.onHitVerification(projectileId, pending.targetId, pending.predictedAt, pending.clientDistance)
    }
  }

  private localSimulationNow(now: number) {
    return this.localSimulationTime + Math.max(0, (now - this.localSimulationUpdatedAt) / 1000)
  }

  private currentSimulationTime(now: number) {
    return this.simulationPaused ? this.localSimulationTime : this.localSimulationNow(now)
  }

  private isOnPreviewRim(event: FederatedPointerEvent) {
    return this.isWorldPointOnPreviewRim(this.world.toLocal(event.global))
  }

  private isScreenPointOnPreviewRim(event: PointerEvent) {
    const bounds = this.app.canvas.getBoundingClientRect()
    const worldPoint = {
      x: (event.clientX - bounds.left - this.world.x) / this.world.scale.x,
      y: (event.clientY - bounds.top - this.world.y) / this.world.scale.y,
    }
    return this.isWorldPointOnPreviewRim(worldPoint)
  }

  private isWorldPointOnPreviewRim(point: Position) {
    if (!this.previewTargetId) return false
    const target = this.objectTargets.get(this.previewTargetId)
    if (!target) return false
    const distance = Math.hypot(point.x - target.x, point.y - target.y)
    const tolerance = Math.max(18 / this.world.scale.x, this.previewRadius * 0.08)
    return Math.abs(distance - this.previewRadius) <= tolerance
  }

  private drawTransferPreview() {
    const target = this.previewTargetId ? this.objectTargets.get(this.previewTargetId) : undefined
    this.transferPreview.clear()
    if (!target || this.previewRadius <= 0) {
      this.transferPreview.eventMode = 'none'
      return
    }
    this.transferPreview.eventMode = 'static'
    this.transferPreview.position.set(target.x, target.y)
    const dashes = 72
    for (let index = 0; index < dashes; index += 2) {
      const start = (index / dashes) * Math.PI * 2
      const end = ((index + 1) / dashes) * Math.PI * 2
      this.transferPreview.moveTo(Math.cos(start) * this.previewRadius, Math.sin(start) * this.previewRadius)
        .lineTo(Math.cos(end) * this.previewRadius, Math.sin(end) * this.previewRadius)
    }
    const rimColor = this.previewUnsafe ? 0xff5d5d : 0x70f0ab
    const handleColor = this.previewUnsafe ? 0xffb3b3 : 0xb3ffd1
    this.transferPreview.stroke({ color: rimColor, width: 2, alpha: 0.9, pixelLine: true })
    // Keep the resize affordance legible at every map zoom.
    const unit = 1 / this.world.scale.x
    const x = this.previewRadius
    const half = 12 * unit
    const head = 5 * unit
    this.transferPreview.roundRect(x - half - 3 * unit, -8 * unit, 2 * half + 6 * unit, 16 * unit, 4 * unit)
      .fill({ color: this.previewUnsafe ? 0x360c0c : 0x08291c, alpha: 0.95 })
      .moveTo(x - half, 0).lineTo(x + half, 0)
      .moveTo(x - half + head, -head).lineTo(x - half, 0).lineTo(x - half + head, head)
      .moveTo(x + half - head, -head).lineTo(x + half, 0).lineTo(x + half - head, head)
      .stroke({ color: handleColor, width: 2 * unit, alpha: 1, cap: 'round', join: 'round' })
      .circle(x, 0, 3 * unit)
      .fill({ color: handleColor, alpha: 0.95 })
    // A full circular hit area blocks all objects inside the planned orbit,
    // especially when zoomed out. Only the visible rim is draggable.
    const hitTolerance = Math.max(18 / this.world.scale.x, this.previewRadius * 0.08)
    this.transferPreview.hitArea = {
      contains: (x: number, y: number) => Math.abs(Math.hypot(x, y) - this.previewRadius) <= hitTolerance,
    }
  }
}

function formatLife(life: number | undefined) {
  if (typeof life !== 'number' || !Number.isFinite(life)) return 'UNKNOWN'
  return Number.isInteger(life) ? String(life) : life.toFixed(1)
}

function lifeFraction(object: UniverseObject | undefined) {
  const { life } = object ?? {}
  // Existing universes predate max_life. Keep their health rings useful while
  // generated objects carry the authoritative max_life field going forward.
  const maxLife = object?.max_life
    ?? (object?.type === 'NATURAL' ? 1000 : object?.type === 'ARTIFICIAL' ? 200 : undefined)
  if (typeof life !== 'number' || typeof maxLife !== 'number' || !Number.isFinite(life) || !Number.isFinite(maxLife) || maxLife <= 0) {
    return 1
  }
  return Math.max(0, Math.min(1, life / maxLife))
}

function isStarObject(object: UniverseObject) {
  return object.type === 'NATURAL' && object.sub_type !== 'DEAD_STAR'
}

function drawOwnershipRing(view: Graphics, isOwned: boolean, fraction: number) {
  const baseColor = isOwned ? 0x174b34 : 0x4a171c
  const lifeColor = isOwned ? 0x4dd987 : 0xff5d5d
  const radius = 13
  view.clear()
    .circle(0, 0, radius)
    .stroke({ color: baseColor, width: 2, alpha: 0.95, pixelLine: true })
  if (fraction <= 0) return
  view.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fraction)
    .stroke({ color: lifeColor, width: 2, alpha: 1, pixelLine: true })
}

function drawStarDeathShockwaves(view: Graphics, elapsed: number, screenRadius: number) {
  view.clear()
  // A hot core flash makes the transition from swollen red star to remnant
  // feel energetic before the larger rings take over.
  const flash = Math.max(0, 1 - elapsed / .72)
  if (flash > 0) {
    view.circle(0, 0, 18 + (1 - flash) * 95)
      .fill({ color: 0xff5a32, alpha: flash * .18 })
    view.circle(0, 0, 10 + (1 - flash) * 42)
      .stroke({ color: 0xffb13d, width: 2.8, alpha: flash, pixelLine: true })
  }
  for (let index = 0; index < STAR_DEATH_WAVE_STARTS.length; index += 1) {
    const progress = Math.max(0, Math.min(1, (elapsed - STAR_DEATH_WAVE_STARTS[index]) / STAR_DEATH_WAVE_DURATIONS[index]))
    if (progress <= 0 || progress >= 1) continue
    const radius = index === 3 ? screenRadius : STAR_DEATH_WAVE_RADII[index]
    view.circle(0, 0, 4 + radius * progress)
      .stroke({ color: index === 3 ? 0xff7548 : 0xff3f3f, width: index === 3 ? 2.4 : 1.8, alpha: 1 - progress, pixelLine: true })
  }
}

function drawBlackHoleRemnant(marker: Graphics) {
  marker.clear()
  // Broad low-alpha halos give the compact remnant an orange glow without
  // hiding its characteristic black centre.
  marker.circle(0, 0, 16).stroke({ color: 0xff6b25, width: 1.5, alpha: .16, pixelLine: true })
  marker.circle(0, 0, 12).stroke({ color: 0xff8a2e, width: 2, alpha: .35, pixelLine: true })
  marker.circle(0, 0, 8).fill({ color: 0x000000, alpha: 1 })
  marker.circle(0, 0, 8).stroke({ color: 0xffa23d, width: 3.4, alpha: 1, pixelLine: true })
}

function interpolateColor(from: number, to: number, progress: number) {
  const amount = Math.max(0, Math.min(1, progress))
  const red = Math.round(((from >> 16) & 0xff) + (((to >> 16) & 0xff) - ((from >> 16) & 0xff)) * amount)
  const green = Math.round(((from >> 8) & 0xff) + (((to >> 8) & 0xff) - ((from >> 8) & 0xff)) * amount)
  const blue = Math.round((from & 0xff) + ((to & 0xff) - (from & 0xff)) * amount)
  return (red << 16) | (green << 8) | blue
}

function collisionRadius(first: UniverseObject, second: UniverseObject) {
  const values = [first.border_radius, first.hit_radius, second.border_radius, second.hit_radius]
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
  return values.length ? Math.max(...values) : null
}

function projectileFiredAt(projectile: UniverseObject) {
  const curves = curveEntries(projectile.curves)
  const straightLine = curves.find(([, curve]) => curve.type === 'STRAIGHT_LINE')?.[1]
  return typeof straightLine?.valid_from === 'number' ? straightLine.valid_from : null
}

function objectPosition(object: UniverseObject): Position | null {
  const x = object.x ?? object.location?.x ?? object.position?.x
  const y = object.y ?? object.location?.y ?? object.position?.y
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : null
}

function estimatedUniverseTime(universe: Universe | null) {
  const baseTime = universe?.time ?? 0
  if (universe?.active !== true) return baseTime
  const anchor = universe?.time_updated_at_ms
  if (typeof anchor !== 'number' || !Number.isFinite(anchor)) return baseTime
  return baseTime + Math.max(0, (Date.now() - anchor) / 1000)
}

function sweptCircleIntersection(projectileStart: Position, projectileEnd: Position, targetStart: Position, targetEnd: Position, radius: number) {
  const relativeStartX = projectileStart.x - targetStart.x
  const relativeStartY = projectileStart.y - targetStart.y
  const relativeVelocityX = (projectileEnd.x - projectileStart.x) - (targetEnd.x - targetStart.x)
  const relativeVelocityY = (projectileEnd.y - projectileStart.y) - (targetEnd.y - targetStart.y)
  const a = relativeVelocityX ** 2 + relativeVelocityY ** 2
  const b = 2 * (relativeStartX * relativeVelocityX + relativeStartY * relativeVelocityY)
  const c = relativeStartX ** 2 + relativeStartY ** 2 - radius ** 2
  if (c <= 0) return 0
  if (a <= 1e-12) return null
  const discriminant = b ** 2 - 4 * a * c
  if (discriminant < 0) return null
  const hitFraction = (-b - Math.sqrt(discriminant)) / (2 * a)
  return hitFraction >= 0 && hitFraction <= 1 ? hitFraction : null
}

function movingDistanceAt(projectileStart: Position, projectileEnd: Position, targetStart: Position, targetEnd: Position, fraction: number) {
  const projectileX = projectileStart.x + (projectileEnd.x - projectileStart.x) * fraction
  const projectileY = projectileStart.y + (projectileEnd.y - projectileStart.y) * fraction
  const targetX = targetStart.x + (targetEnd.x - targetStart.x) * fraction
  const targetY = targetStart.y + (targetEnd.y - targetStart.y) * fraction
  return Math.hypot(projectileX - targetX, projectileY - targetY)
}

function isExpiredProjectile(object: UniverseObject | undefined, simulationTime: number) {
  if (object?.sub_type !== 'PROJECTILE') return false
  return curveEntries(object.curves).some(([, curve]) => (
    curve.type === 'STRAIGHT_LINE'
    && typeof curve.valid_till === 'number'
    && simulationTime >= curve.valid_till
  ))
}

function frameNaturalObjects(entries: [string, UniverseObject][], width: number, height: number) {
  const positions = entries
    .filter(([, object]) => object.type === 'NATURAL')
    .map(([, object]) => objectPosition(object))
    .filter((position): position is Position => position !== null)
  if (!positions.length || width <= 0 || height <= 0) return null
  const minX = Math.min(...positions.map((position) => position.x))
  const maxX = Math.max(...positions.map((position) => position.x))
  const minY = Math.min(...positions.map((position) => position.y))
  const maxY = Math.max(...positions.map((position) => position.y))
  // Extra breathing room around the outermost stars so the opening frame
  // reads as a complete universe rather than a tightly cropped map.
  const padding = 260
  const spanX = Math.max(120, maxX - minX + padding * 2)
  const spanY = Math.max(120, maxY - minY + padding * 2)
  // On laptop/desktop layouts both sidebars overlay the canvas. Fit the star
  // chart into the unobstructed centre lane, rather than treating the pixels
  // hidden behind those panels as usable map space. Mobile sidebars start
  // collapsed, so the complete viewport remains available there.
  const sidebarInset = width > 640 ? 310 : 24
  const visibleWidth = Math.max(160, width - sidebarInset * 2)
  const visibleHeight = Math.max(160, height - 48)
  return {
    focus: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    zoom: Math.min(2, Math.max(0.08, Math.min(visibleWidth / spanX, visibleHeight / spanY))),
  }
}

function drawHitRing(graphics: Graphics, color: number) {
  graphics.clear().circle(0, 0, 14).stroke({ color, width: 2, alpha: 1, pixelLine: true })
}

function curveEntries(curves: UniverseObject['curves']): [string, Curve][] {
  if (Array.isArray(curves)) {
    return curves.flatMap((curve, index) => curve && typeof curve === 'object' ? [[String(index), curve] as [string, Curve]] : [])
  }
  return Object.entries(curves ?? {}).filter((entry): entry is [string, Curve] => Boolean(entry[1]) && typeof entry[1] === 'object')
}

function curveState(focus: Position, curve: Curve): CurveState {
  if (curve.type === 'STRAIGHT_LINE' && curve.motion_type === 'TRANSFER') {
    const start = { x: curve.start_location?.x ?? 0, y: curve.start_location?.y ?? 0 }
    const vector = curve.direction_vector
    const vectorLength = Math.hypot(vector?.x ?? 0, vector?.y ?? 0)
    const distance = curve.arc_length ?? curve.major_axis ?? 0
    const end = vectorLength > 0
      ? { x: start.x + ((vector?.x ?? 0) / vectorLength) * distance, y: start.y + ((vector?.y ?? 0) / vectorLength) * distance }
      : { x: curve.arrival_location?.x ?? start.x, y: curve.arrival_location?.y ?? start.y }
    return { x: 0, y: 0, a: 0, b: 0, rotation: 0, dotted: Boolean(curve.dotted), transferLine: { start, end } }
  }
  const a = curve.major_axis
  const b = curve.minor_axis ?? a * Math.sqrt(Math.max(0, 1 - curve.eccentricity ** 2))
  const rotation = (curve.rotation * Math.PI) / 180
  if (curve.motion_type === 'INTERSTELLAR_ELLIPSE' && curve.centre) {
    const centre = { x: curve.centre.x ?? 0, y: curve.centre.y ?? 0 }
    const basisU = { x: curve.basis_u?.x ?? a, y: curve.basis_u?.y ?? 0 }
    const basisV = { x: curve.basis_v?.x ?? 0, y: curve.basis_v?.y ?? b }
    return {
      x: centre.x, y: centre.y, a, b, rotation, dotted: Boolean(curve.dotted),
      transferArc: { centre, basisU, basisV, phaseStart: curve.phase_start ?? 0, phaseEnd: curve.phase_end ?? Math.PI / 2 },
    }
  }
  const c = a * curve.eccentricity
  const centre = { x: focus.x - c * Math.cos(rotation), y: focus.y - c * Math.sin(rotation) }
  if (curve.motion_type === 'HOHMANN_TRANSFER') {
    return {
      x: centre.x, y: centre.y, a, b, rotation, dotted: Boolean(curve.dotted),
      transferArc: {
        centre,
        basisU: { x: a * Math.cos(rotation), y: a * Math.sin(rotation) },
        basisV: { x: -b * Math.sin(rotation), y: b * Math.cos(rotation) },
        phaseStart: curve.phase_start ?? 0,
        phaseEnd: curve.phase_end ?? Math.PI,
      },
    }
  }
  return {
    x: centre.x,
    y: centre.y,
    a,
    b,
    rotation,
    dotted: Boolean(curve.dotted),
  }
}

function interpolateCurve(current: CurveState, target: CurveState, amount: number): CurveState {
  return {
    x: current.x + (target.x - current.x) * amount,
    y: current.y + (target.y - current.y) * amount,
    a: current.a + (target.a - current.a) * amount,
    b: current.b + (target.b - current.b) * amount,
    rotation: current.rotation + (target.rotation - current.rotation) * amount,
    dotted: target.dotted,
    hostile: target.hostile,
    transferArc: target.transferArc,
    transferLine: target.transferLine,
  }
}

function drawEllipse(graphics: Graphics, curve: CurveState) {
  graphics.clear()
  if (curve.transferLine) {
    const { start, end } = curve.transferLine
    if (curve.dotted) {
      const segments = 32
      for (let index = 0; index < segments; index += 2) {
        const from = index / segments
        const to = (index + 1) / segments
        graphics.moveTo(start.x + (end.x - start.x) * from, start.y + (end.y - start.y) * from)
          .lineTo(start.x + (end.x - start.x) * to, start.y + (end.y - start.y) * to)
      }
    } else {
      graphics.moveTo(start.x, start.y).lineTo(end.x, end.y)
    }
    graphics.stroke({ color: curve.hostile ? 0xff5d5d : curve.dotted ? 0x70f0ab : 0x42637f, width: 1, alpha: 0.9, pixelLine: true })
    graphics.position.set(0, 0)
    graphics.rotation = 0
    return
  }
  if (curve.transferArc) {
    const { centre, basisU, basisV, phaseStart, phaseEnd } = curve.transferArc
    const samples = 96
    for (let index = 0; index <= samples; index++) {
      const phase = phaseStart + ((phaseEnd - phaseStart) * index) / samples
      const x = centre.x + basisU.x * Math.cos(phase) + basisV.x * Math.sin(phase)
      const y = centre.y + basisU.y * Math.cos(phase) + basisV.y * Math.sin(phase)
      if (index === 0) graphics.moveTo(x, y)
      else graphics.lineTo(x, y)
    }
    graphics.stroke({ color: curve.hostile ? 0xff5d5d : 0x42637f, width: 1, alpha: 0.9, pixelLine: true })
    graphics.position.set(0, 0)
    graphics.rotation = 0
    return
  }
  if (curve.dotted) {
    const segments = 72
    for (let index = 0; index < segments; index += 2) {
      const start = (index / segments) * Math.PI * 2
      const end = ((index + 1) / segments) * Math.PI * 2
      graphics.moveTo(Math.cos(start) * curve.a, Math.sin(start) * curve.b)
        .lineTo(Math.cos(end) * curve.a, Math.sin(end) * curve.b)
    }
    graphics.stroke({ color: curve.hostile ? 0xff5d5d : 0x70f0ab, width: 1, alpha: 0.9, pixelLine: true })
  } else {
    graphics.ellipse(0, 0, curve.a, curve.b).stroke({ color: 0x42637f, width: 1, alpha: 0.8, pixelLine: true })
  }
  graphics.position.set(curve.x, curve.y)
  graphics.rotation = curve.rotation
}

function drawRadarRange(graphics: Graphics, radius: number, ripple: number, enemy = false, muted = false, highlighted = false, outlineMix = 0) {
  const color = muted ? 0x95a3ad : enemy ? 0xff5d5d : 0x42ff79
  const rippleColor = muted ? 0xe2e9ee : enemy ? 0xffaaa4 : 0x9cffb5
  // The tutorial radar callout should pulse deliberately rather than race:
  // three half-waves per sweep, half the previous flashing frequency.
  const highlightPulse = highlighted ? 0.55 + Math.abs(Math.sin(ripple * Math.PI * 3)) * 0.45 : 0
  graphics.clear()
    .circle(0, 0, radius)
    .fill({ color, alpha: (highlighted ? 0.1 + highlightPulse * 0.1 : 0.08) * (1 - outlineMix) })
    .circle(0, 0, radius * ripple)
    .stroke({ color: rippleColor, width: highlighted ? 2 : 1, alpha: (1 - ripple) * (highlighted ? 1 : 0.7) * (1 - outlineMix), pixelLine: true })
  if (outlineMix > 0) graphics.circle(0, 0, radius).stroke({ color, width: 1, alpha: 0.48 * outlineMix, pixelLine: true })
}

function drawBlastRange(graphics: Graphics, radius: number, flicker: number) {
  graphics.clear()
    .circle(0, 0, radius)
    .fill({ color: 0xff2f2f, alpha: 0.045 + flicker * 0.08 })
    .stroke({ color: 0xff5a52, width: 1, alpha: 0.2 + flicker * 0.35, pixelLine: true })
}

function drawStarBlastRadius(graphics: Graphics, radius: number) {
  graphics.clear()
    .circle(0, 0, radius)
    .fill({ color: 0xff3a2f, alpha: 0.045 })
    .stroke({ color: 0xff755c, width: 1, alpha: 0.7, pixelLine: true })
}

function rippleProgress(id: string, now: number) {
  const offset = [...id].reduce((total, character) => total + character.charCodeAt(0), 0) % 2500
  return ((now + offset) % 2500) / 2500
}
