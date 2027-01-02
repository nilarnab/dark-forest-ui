import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { GalaxyRenderer } from '../pixi/GalaxyRenderer'
import { predictPositions } from '../pixi/prediction'
import { blockedOrbitRadii, orbitRadiusBlocked } from '../pixi/orbitClearance'
import type { RootState } from '../store'
import { selectObject } from '../store/universeSlice'
import { currentUniverseId } from '../firebase/listener'
import type { UniverseObject } from '../types/universe'
import { playGunFire, playUiClick, playMessageNotification, playModeSound } from '../audio/sfx'
import { cachedAuthToken, cachedPlayerId, cachedUsername } from '../session'
import { RadioSignalPreview, defaultRadioParams, type RadioSource } from './RadioSignalPreview'
import { PAControl } from './PAControl'
import { PAPlayback, type PAAnnouncement } from '../audio/paPlayback'
import { MusicPlayer } from './MusicPlayer'

type TransientMessage = {
  level: 1 | 2 | 3 | 4
  narration?: PAAnnouncement
  id: number
  text: string
  tone: 'info' | 'correction' | 'verification' | 'alert'
  receivedAt: string
}

export function GalaxyView({ musicControl }: { musicControl?: ReactNode }) {
  const [paMuted, setPaMuted] = useState(() => localStorage.getItem('dark-forest-pa-muted') === 'true')
  const [paSpeaking, setPaSpeaking] = useState(false)
  const paRef = useRef<PAPlayback | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const radioOverlay = useRef<HTMLDivElement>(null)
  const radioButtonRef = useRef<HTMLButtonElement>(null)
  const [radioEnabled, setRadioEnabled] = useState(false)
  const [radioMounted, setRadioMounted] = useState(false)
  useEffect(() => {
    if (radioEnabled) { setRadioMounted(true); return }
    const timer = window.setTimeout(() => setRadioMounted(false), 1000)
    return () => window.clearTimeout(timer)
  }, [radioEnabled])
  const radioEnabledRef = useRef(false)
  radioEnabledRef.current = radioEnabled
  const renderer = useRef<GalaxyRenderer | null>(null)
  const fireShotRef = useRef<((objectId: string, gunId: string, source: { x: number; y: number }, target: { x: number; y: number }) => Promise<void>) | null>(null)
  const rendererReady = useRef(false)
  const dispatch = useDispatch()
  const universe = useSelector((state: RootState) => state.universe.universe)
  const selectedObjectId = useSelector((state: RootState) => state.universe.selectedObjectId)
  // Firebase can deliver the first universe snapshot while Pixi is still
  // loading. Keep the current scene outside the initialization closure so
  // startup always paints the latest snapshot, rather than its initial null.
  const latestScene = useRef({ universe, selectedObjectId })
  latestScene.current = { universe, selectedObjectId }
  const [transferTargetId, setTransferTargetId] = useState<string | null>(null)
  const [transferRadius, setTransferRadius] = useState(100)
  const [transferStatus, setTransferStatus] = useState<string | null>(null)
  const [orbitTransferMode, setOrbitTransferMode] = useState(false)
  const [fleetAimMode, setFleetAimMode] = useState(true)
  const floatingTransferRef = useRef<HTMLButtonElement>(null)
  const transferModeButtonRef = useRef<HTMLButtonElement>(null)
  const transferSending = useRef(false)
  const [leftCollapsed, setLeftCollapsed] = useState(() => window.innerWidth < 640)
  const [rightCollapsed, setRightCollapsed] = useState(() => window.innerWidth < 640)
  const [aimingGunId, setAimingGunId] = useState<string | null>(null)
  const [revealShips, setRevealShips] = useState(false)
  const [localGunCooldowns, setLocalGunCooldowns] = useState<Record<string, number>>({})
  const localGunCooldownsRef = useRef<Record<string, number>>({})
  const [transientMessages, setTransientMessages] = useState<TransientMessage[]>([])
  const [messageHistory, setMessageHistory] = useState<TransientMessage[]>([])
  const [redAlert, setRedAlert] = useState(false)
  const redAlertTimer = useRef<number | null>(null)
  const orbitIntruders = useRef(new Set<string>())
  const discoveredEnemyStars = useRef(new Set<string>())
  const firstEnemyShipFound = useRef(false)
  const [enemyContactFound, setEnemyContactFound] = useState(false)
  const livingShipsBefore = useRef(new Map<string, string>())
  const [clockPulse, setClockPulse] = useState(0)
  const [tutorialSaving, setTutorialSaving] = useState(false)
  const [tutorialRevealed, setTutorialRevealed] = useState(true)
  const [matchStatePending, setMatchStatePending] = useState(false)
  const [inviteStatus, setInviteStatus] = useState<string | null>(null)
  const [tutorialPointer, setTutorialPointer] = useState<{ left: number; top: number; width: number; height: number; shape: 'circle' | 'rectangle'; tone: 'green' | 'red' } | null>(null)
  const seenHitEvents = useRef(new Set<string>())
  const nextMessageId = useRef(0)
  const messageTimers = useRef(new Map<number, number>())
  const narrativeTimers = useRef(new Set<number>())
  const levelTwoClusterAttackNotified = useRef<string | null>(null)
  const searchWarningSent = useRef<string | null>(null)
  const searchHintSent = useRef<string | null>(null)
  const levelThreeRadioHintSent = useRef<string | null>(null)
  const starBlastTimers = useRef(new Map<string, number>())
  const starBlastRequests = useRef(new Set<string>())
  const seenStarBlastEvents = useRef(new Set<string>())
  const tutorialRequestInFlight = useRef(false)
  const tutorialIntermissionTimer = useRef<number | null>(null)
  const enemyContactRequested = useRef<string | null>(null)
  const combatStartTimer = useRef<number | null>(null)
  const tutorialWaitNoticeAt = useRef(0)
  const careerCompletionRequested = useRef(false)
  const [careerCompletionState, setCareerCompletionState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [careerRetrying, setCareerRetrying] = useState(false)
  const contactProgressFill = useRef<HTMLElement>(null)
  const objects = universe?.objects ?? {}
  const selectedObject = selectedObjectId ? objects[selectedObjectId] : undefined
  const transferTarget = transferTargetId ? objects[transferTargetId] : undefined
  const universeId = currentUniverseId()
  const currentUsername = cachedPlayerId()
  const levelOneCareer = universe?.career === true && universe.career_level === 1
  const paAvailable = universe?.career === true && (universe.career_level === 2 || universe.career_level === 3)
  useEffect(() => {
    if (!paAvailable) return
    const pa = new PAPlayback(setPaSpeaking)
    paRef.current = pa
    pa.setMuted(localStorage.getItem('dark-forest-pa-muted') === 'true')
    const unlock = () => pa.unlock()
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); pa.dispose(); paRef.current = null }
  }, [paAvailable, universeId])
  const radioAvailable = universe?.career === true && (universe.career_level ?? 0) >= 2
  const radioTutorialActive = radioAvailable && universe?.career_level === 2 && universe.career_state?.radio_tutorial_step === 1
  const radioExplanationActive = radioAvailable && universe?.career_level === 2 && universe.career_state?.radio_tutorial_step === 3
  const radioBearingsActive = radioAvailable && universe?.career_level === 2 && universe.career_state?.radio_tutorial_step === 5
  const levelTwoCareer = universe?.career === true && (universe.career_level === 4 || (universe.career_level === 2 && Boolean(universe.career_state?.level_two_cluster_target_id)))
  const openingBriefing = universe?.career === true && universe.career_state?.opening_briefing?.completed !== true
    ? universe.career_state?.opening_briefing
    : null
  const openingBriefingMessages = openingBriefing?.messages ?? []
  const openingBriefingStep = Math.max(0, Math.min(Math.max(0, openingBriefingMessages.length - 1), openingBriefing?.step ?? 0))
  const openingBriefingNarrated = useRef<string | null>(null)
  useEffect(() => {
    if (universe?.career !== true || universe.career_level !== 3 || !openingBriefing || openingBriefingMessages[openingBriefingStep]?.trim().toLowerCase() !== 'explore the star field and locate the enemy.') return
    const key = `${universeId}:${openingBriefingStep}`
    if (openingBriefingNarrated.current === key || !paRef.current) return
    openingBriefingNarrated.current = key
    paRef.current.enqueue('level3-opening')
  }, [universe?.career, universe?.career_level, universeId, openingBriefing, openingBriefingStep, openingBriefingMessages])
  const regularMatch = Boolean(universe && universe.career !== true && typeof universe.creator_id === 'string')
  const isMatchCreator = regularMatch && universe?.creator_id === currentUsername
  const matchPaused = regularMatch && universe?.active !== true
  const tutorialStep = levelOneCareer
    ? Math.max(0, Math.min(6, universe.career_state?.tutorial_step ?? 0))
    : null
  const enemyContactStep = levelOneCareer && typeof universe?.career_state?.enemy_contact_tutorial_step === 'number'
    ? Math.max(0, Math.min(2, universe.career_state.enemy_contact_tutorial_step))
    : null
  const combatTutorialStep = levelOneCareer && typeof universe?.career_state?.combat_tutorial_step === 'number'
    ? Math.max(0, Math.min(7, universe.career_state.combat_tutorial_step)) : null
  const tutorialIntermission = universe?.career_state?.tutorial_intermission === true
  const tutorialIntermissionStartedAt = universe?.career_state?.tutorial_intermission_started_at_ms
  const initialTutorialActive = tutorialStep !== null && tutorialStep < 6 && !tutorialIntermission
  const enemyContactTutorialActive = enemyContactStep !== null && enemyContactStep < 2
  const combatTutorialActive = combatTutorialStep !== null && combatTutorialStep < 7 && combatTutorialStep !== 4
  const transferTutorialActive = combatTutorialStep !== null && combatTutorialStep <= 3
  const tutorialActive = Boolean(openingBriefing) || initialTutorialActive || enemyContactTutorialActive || combatTutorialActive || radioTutorialActive || radioExplanationActive || radioBearingsActive
  const playerCardRef = useRef<HTMLDivElement>(null)
  const agentCardRef = useRef<HTMLDivElement>(null)
  const actionPanelRef = useRef<HTMLDivElement>(null)
  const transferSendRef = useRef<HTMLButtonElement>(null)
  const assignedStarId = Object.entries(objects).find(([, object]) => object.owner === currentUsername && object.type === 'NATURAL')?.[0] ?? null
  const getRadioSources = useCallback((secondsAgo = 0): RadioSource[] => {
    const scene = latestScene.current.universe
    const galaxy = renderer.current
    if (!scene?.objects || !galaxy || !assignedStarId) return []
    const positions = predictPositions(scene.objects, Math.max(0, galaxy.getSimulationTime() - secondsAgo))
    const centre = positions.get(assignedStarId)
    if (!centre) return []
    return Object.entries(scene.objects).flatMap(([id, object]) => {
      const position = positions.get(id)
      if (id === assignedStarId || !position || (object.life ?? 1) <= 0) return []
      const dx = position.x - centre.x, dy = position.y - centre.y
      const angle = Math.atan2(dy, dx)
      const p = defaultRadioParams
      if (object.type === 'NATURAL') {
        const hostile = Boolean(object.owner && object.owner !== currentUsername)
        return [{ angle, amplitude: hostile ? p.enemyAmplitude : p.neutralAmplitude, sigma: hostile ? p.enemySigma : p.neutralSigma }]
      }
      if (object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE' && object.owner && object.owner !== currentUsername) return [{ angle, amplitude: p.shipAmplitude * (50 / Math.max(50, Math.hypot(dx, dy))) ** p.shipFalloff, sigma: p.shipSigma, moving: true }]
      return []
    })
  }, [assignedStarId, currentUsername])
  useEffect(() => {
    if (radioExplanationActive || radioBearingsActive) setRadioEnabled(true)
    else if (!radioAvailable || tutorialActive) setRadioEnabled(false)
  }, [radioAvailable, tutorialActive, radioExplanationActive, radioBearingsActive, universeId])
  useEffect(() => {
    renderer.current?.setRadioMode(radioEnabled)
    if (!radioMounted || !assignedStarId) return
    let frame = 0
    const update = () => {
      const position = renderer.current?.getObjectScreenFrame(assignedStarId)
      const overlay = radioOverlay.current
      if (position && overlay) {
        const size = 660 * position.zoom
        overlay.style.width = `${size}px`
        overlay.style.height = `${size}px`
        overlay.style.transform = `translate(${position.x - size / 2}px, ${position.y - size / 2}px)`
      }
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [radioEnabled, radioMounted, assignedStarId])
  const assignedShipId = Object.entries(objects).find(([, object]) => object.owner === currentUsername && object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE')?.[0] ?? null
  // The shared clock advances analytically between authoritative action and
  // outcome writes; no once-per-second Firebase time updates are required.
  const currentTime = estimatedUniverseTime(universe, clockPulse)
  useEffect(() => {
    const briefing = universe?.career_state?.opening_briefing
    if (universe?.career !== true || universe.career_level !== 3 || universe.active !== true || !briefing?.completed || levelThreeRadioHintSent.current === universeId) return
    if (currentTime < (briefing.completed_at ?? 0) + 5) return
    levelThreeRadioHintSent.current = universeId
    addTransientMessage('You can use radar to guess the enemy home star. Press R.', 'info', 'level3-radio-hint')
  }, [universe, currentTime, universeId])
  useEffect(() => {
    const briefing = universe?.career_state?.opening_briefing
    if (universe?.career !== true || universe.career_level !== 2 || levelTwoCareer || universe.active !== true || !briefing?.completed || searchWarningSent.current === universeId) return
    if (currentTime < (briefing.completed_at ?? 0) + 3) return
    searchWarningSent.current = universeId
    addTransientMessage('Careful while exploring. There might be defences set by the enemy.', 'info', 'exploration-warning')
  }, [universe, currentTime, universeId, levelTwoCareer])
  const enemyContactExpectedAt = universe?.career_state?.enemy_contact_expected_at
  const enemyContactProgressStartsAt = universe?.career_state?.enemy_contact_progress_starts_at
  const enemyContactProgress = levelOneCareer && tutorialStep === 6 && enemyContactStep === null &&
    typeof enemyContactExpectedAt === 'number' && typeof enemyContactProgressStartsAt === 'number' && enemyContactExpectedAt > enemyContactProgressStartsAt
    ? Math.max(0, Math.min(1, (currentTime - enemyContactProgressStartsAt) / (enemyContactExpectedAt - enemyContactProgressStartsAt)))
    : null
  const enemyContactProgressDuration = typeof enemyContactExpectedAt === 'number' && typeof enemyContactProgressStartsAt === 'number'
    ? enemyContactExpectedAt - enemyContactProgressStartsAt
    : null
  const detectedObjectIds = darkForestDetectedObjectIds(objects, currentUsername, currentTime, universe?.darkforest === true)
  const detectedEnemyShipId = Object.entries(objects).find(([id, object]) =>
    object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE' &&
    typeof object.owner === 'string' && object.owner !== currentUsername && detectedObjectIds.has(id),
  )?.[0] ?? null
  const tutorialObjectId = combatTutorialActive
    ? combatTutorialStep === 1 ? assignedShipId : combatTutorialStep === 2 ? universe?.career_state?.enemy_contact_star_id ?? null : null
    : enemyContactTutorialActive
    ? enemyContactStep === 0 ? universe?.career_state?.enemy_contact_ship_id ?? detectedEnemyShipId : universe?.career_state?.enemy_contact_star_id ?? null
    : tutorialStep === 2 ? assignedStarId : tutorialStep === 3 ? assignedShipId : null
  const controlsSelectedObject = Boolean(currentUsername && selectedObject?.owner === currentUsername)
  const selectedDetected = Boolean(selectedObject && (
    universe?.darkforest !== true || selectedObject.owner === currentUsername || detectedObjectIds.has(selectedObjectId ?? '')
  ))
  const maneuverBlocked = typeof selectedObject?.maneuver_blocked_till === 'number' && selectedObject.maneuver_blocked_till > currentTime
  const unsafeTransferRadius = Boolean(transferTargetId && orbitRadiusBlocked(transferRadius, blockedOrbitRadii(objects, selectedObjectId, transferTargetId, currentTime)))
  const pendingDeparture = maneuverBlocked ? Object.values(selectedObject?.curves ?? {}).find(curve => curve?.motion_type === 'ORBIT' && (curve.valid_from ?? -Infinity) <= currentTime && typeof curve.valid_till === 'number' && curve.valid_till > currentTime)?.valid_till : undefined
  const [abortingTransfer, setAbortingTransfer] = useState(false)
  const guns = Object.entries(selectedObject?.objects ?? {}).filter(([, attached]) => attached.type === 'GUN')
  const activeGun = aimingGunId ? selectedObject?.objects?.[aimingGunId] : undefined
  const activeGunCooldown = typeof activeGun?.cooldown_seconds === 'number' ? activeGun.cooldown_seconds : 1
  const activeGunKey = aimingGunId && selectedObjectId ? `${selectedObjectId}:${aimingGunId}` : null
  const activeGunReadyAt = activeGunKey
    ? Math.max(
      typeof activeGun?.last_fired_at === 'number' ? activeGun.last_fired_at + activeGunCooldown : Number.NEGATIVE_INFINITY,
      localGunCooldowns[activeGunKey] ?? Number.NEGATIVE_INFINITY,
    )
    : Number.NEGATIVE_INFINITY
  const activeGunCooldownRemaining = Math.max(0, activeGunReadyAt - currentTime)
  const activeGunCooldownProgress = activeGunCooldown > 0 ? Math.max(0, Math.min(1, 1 - activeGunCooldownRemaining / activeGunCooldown)) : 1
  const players = [...new Set(Object.values(objects).map((object) => object.owner).filter((owner): owner is string => typeof owner === 'string'))]
  const participants = [...new Set([...(Object.keys(universe?.participants ?? {})), ...players])]
  const participantStates = new Map(participants.map((player) => [player, defeatState(player, objects)]))
  const localDefeat = currentUsername ? participantStates.get(currentUsername) : undefined
  const careerHintEvents = Object.values(universe?.events ?? {}).filter((event) => event?.type === 'CLUSTER_BLAST')
  const clusterBlastLossHint = levelTwoCareer && careerHintEvents.length === 1 && careerHintEvents[0]?.type === 'CLUSTER_BLAST'
    ? 'THAT EXPLAINS WHY THE ENEMY WAS SHOOTING A STAR IN THE CLUSTER. REMEMBER: YOU ONLY NEEDED TO DESTROY THE ENEMY SHIP OR ITS HOME STAR. USE THE OPENING INTEL — WHERE COULD THE ENEMY HOME STAR AND SHIP BE POSITIONED SO BOTH REMAIN OUTSIDE THE CLUSTER BLAST?'
    : null
  const localDefeatReason = [localDefeat?.reasons.join(' · '), localDefeat?.defeated ? clusterBlastLossHint : null].filter(Boolean).join(' · ')
  const opponents = currentUsername ? participants.filter((player) => player !== currentUsername) : []
  const won = Boolean(currentUsername && !localDefeat?.defeated && opponents.length && opponents.every((player) => participantStates.get(player)?.defeated))
  const matchEnded = won || localDefeat?.defeated === true
  const pendingDeathBlast = Object.values(universe?.events ?? {}).some(event => event?.type === 'STAR_DIED' && event.resolved !== true)
  const [resultVisible, setResultVisible] = useState(false)
  const resultSettled = matchEnded && !pendingDeathBlast
  const resultStarDestroyed = (localDefeat?.defeated ? [localDefeat] : opponents.map(player => participantStates.get(player))).some(state => state?.reasons.includes('ASSIGNED STAR DESTROYED.'))
  const matchEndedRef = useRef(false)
  matchEndedRef.current = matchEnded
  useEffect(() => {
    if (!matchEnded) return
    paRef.current?.stop()
    setRadioEnabled(false)
    setTransientMessages([])
    messageTimers.current.forEach(timer => window.clearTimeout(timer))
    messageTimers.current.clear()
    narrativeTimers.current.forEach(timer => window.clearTimeout(timer))
    narrativeTimers.current.clear()
  }, [matchEnded])
  useEffect(() => {
    setResultVisible(false)
    if (!resultSettled) return
    // Keep drawing the final destruction snapshot and shockwaves before
    // stopping the ticker or covering the battlefield with the result.
    const timer = window.setTimeout(() => {
      renderer.current?.endMatch()
      setResultVisible(true)
    }, resultStarDestroyed ? 4000 : 250)
    if (universe?.career === true || won || participants.filter(player => !participantStates.get(player)?.defeated).length <= 1) {
      const token = cachedAuthToken()
      if (token) void fetch(`${import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'}/universes/${encodeURIComponent(universeId)}/finish`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(error => console.warn('Could not stop finished match', error))
    }
    return () => window.clearTimeout(timer)
  }, [resultSettled, resultStarDestroyed, universeId])
  const isLoggedInCareerOwner = Boolean(universe?.career === true && currentUsername && cachedUsername() === currentUsername)
  useEffect(() => {
    const state = universe?.career_state
    if (universe?.career !== true || universe.career_level !== 2 || levelTwoCareer || universe.active !== true || !state?.opening_briefing?.completed || won || localDefeat?.defeated) return
    const step = state.radio_tutorial_step ?? 0
    if (step === 0 && currentTime >= (state.opening_briefing.completed_at ?? 0) + 5) void runRadioTutorialAction('start')
    if (step === 2 && currentTime >= (state.radio_tutorial_activated_at ?? (state.opening_briefing.completed_at ?? 0) + 5) + 2) void runRadioTutorialAction('explain')
    if (step === 4 && typeof state.radio_bearings_at === 'number' && currentTime >= state.radio_bearings_at) void runRadioTutorialAction('bearings_start')
  }, [universe, currentTime, levelTwoCareer, won, localDefeat?.defeated])
  const interaction = useRef({ objects, selectedObjectId, selectedObject, controlsSelectedObject, maneuverBlocked, currentTime, aimingGunId, fleetAimMode, orbitTransferMode, combatTutorialStep, assignedShipId, enemyStarId: universe?.career_state?.enemy_contact_star_id })
  interaction.current = { objects, selectedObjectId, selectedObject, controlsSelectedObject, maneuverBlocked, currentTime, aimingGunId, fleetAimMode, orbitTransferMode, combatTutorialStep, assignedShipId, enemyStarId: universe?.career_state?.enemy_contact_star_id }

  useEffect(() => {
    if (!host.current) return
    let mounted = true
    const galaxy = new GalaxyRenderer(
      host.current,
      (id, point) => {
        if (matchEndedRef.current) return
        console.log('Object clicked:', id)
        playUiClick()
        const current = interaction.current
        const clicked = current.objects[id]
        const ownShip = clicked?.owner === cachedPlayerId() && clicked.type === 'ARTIFICIAL' && clicked.sub_type !== 'PROJECTILE' && (clicked.life ?? 1) > 0
        if (radioEnabledRef.current && !ownShip) return
        if (current.combatTutorialStep === 0 || current.combatTutorialStep === 3) return
        if (current.combatTutorialStep === 1 && id !== current.assignedShipId) return
        if (current.combatTutorialStep === 2 && id !== current.enemyStarId) return
        if (current.combatTutorialStep === 4) {
          notifyTutorialTransferWait()
          return
        }
        if (current.orbitTransferMode && clicked?.owner === cachedPlayerId() && clicked.type === 'ARTIFICIAL' && clicked.sub_type !== 'PROJECTILE') {
          setTransferTargetId(null)
          setTransferStatus(null)
          dispatch(selectObject(id))
          if (current.combatTutorialStep === 1) void runTutorialAction('combat_ship')
          return
        }
        if (ownShip && !current.orbitTransferMode) {
          if (radioEnabledRef.current || !current.fleetAimMode && !current.aimingGunId) playModeSound('aim')
          setRadioEnabled(false)
          setTransferTargetId(null)
          setTransferStatus(null)
          setFleetAimMode(true)
          setAimingGunId(Object.entries(clicked.objects ?? {}).find(([, attached]) => attached.type === 'GUN')?.[0] ?? null)
          dispatch(selectObject(id))
          return
        }
        if (!current.orbitTransferMode && (current.fleetAimMode || current.controlsSelectedObject && current.aimingGunId) && clicked) {
          fireFleet(point)
          return
        }
        if (current.orbitTransferMode && current.controlsSelectedObject && current.selectedObject?.type === 'ARTIFICIAL' && clicked?.type === 'NATURAL' && id !== current.selectedObjectId) {
          if (current.maneuverBlocked) {
            setTransferStatus(`Maneuver blocked until t=${current.selectedObject.maneuver_blocked_till?.toFixed(1)}`)
            return
          }
          setTransferTargetId(id)
          setTransferRadius(suggestRadius(current.selectedObject, clicked, id, current.objects, current.currentTime, current.selectedObjectId))
          setTransferStatus(null)
          if (current.combatTutorialStep === 2) void runTutorialAction('combat_star')
          return
        }
        if (current.orbitTransferMode) return
        setTransferTargetId(null)
        setTransferStatus(null)
        setOrbitTransferMode(false)
        const clickedGun = clicked?.owner === currentUsername && clicked.type === 'ARTIFICIAL'
          ? Object.entries(clicked.objects ?? {}).find(([, attached]) => attached.type === 'GUN')?.[0] ?? null
          : null
        setAimingGunId(clickedGun)
        dispatch(selectObject(id))
      },
      (point) => {
        if (matchEndedRef.current) return
        if (radioEnabledRef.current) return
        playUiClick()
        const current = interaction.current
        if (current.combatTutorialStep === 4) {
          notifyTutorialTransferWait()
          return
        }
        if (current.combatTutorialStep !== null && current.combatTutorialStep < 5) return
        if (!current.orbitTransferMode && (current.fleetAimMode || current.controlsSelectedObject && current.aimingGunId)) {
          fireFleet(point)
          return
        }
        if (current.orbitTransferMode) return
        setTransferTargetId(null)
        setTransferStatus(null)
        setOrbitTransferMode(false)
        setAimingGunId(null)
        dispatch(selectObject(null))
      },
      (message) => {
        addTransientMessage(message, 'correction')
      },
      (projectileId, targetId, hitTime, clientDistance) => {
        void verifyPredictedHit(projectileId, targetId, hitTime, clientDistance)
      },
      (firstId, secondId, hitTime) => {
        void verifyObjectCollision(firstId, secondId, hitTime)
      },
    )
    renderer.current = galaxy
    void galaxy.initialize().then((ready) => {
      if (!ready || !mounted) return
      rendererReady.current = true
      const scene = latestScene.current
      galaxy.render(scene.universe, scene.selectedObjectId)
    })
    return () => {
      mounted = false
      rendererReady.current = false
      messageTimers.current.forEach((timer) => window.clearTimeout(timer))
      messageTimers.current.clear()
      narrativeTimers.current.forEach((timer) => window.clearTimeout(timer))
      narrativeTimers.current.clear()
      galaxy.destroy()
    }
  }, [dispatch])

  useEffect(() => {
    if (rendererReady.current) renderer.current?.render(universe, selectedObjectId)
  }, [universe, selectedObjectId])
  useEffect(() => { renderer.current?.setOwnerUsername(currentUsername) }, [currentUsername])
  useEffect(() => { renderer.current?.setRevealShips(revealShips && universe?.career_level === 3) }, [revealShips, universe?.career_level])
  useEffect(() => {
    setTransferTargetId(null)
    if (interaction.current.orbitTransferMode) return
    const firstGun = Object.entries(selectedObject?.objects ?? {}).find(([, attached]) => attached.type === 'GUN')?.[0]
    setAimingGunId(controlsSelectedObject && selectedObject?.type === 'ARTIFICIAL' ? firstGun ?? null : null)
  }, [selectedObjectId])
  function chooseMode(mode: 'aim' | 'transfer' | 'none') {
    if (mode !== 'none') playModeSound(mode)
    setRadioEnabled(false)
    setTransferTargetId(null)
    setTransferStatus(null)
    setOrbitTransferMode(mode === 'transfer')
    if (mode === 'transfer') dispatch(selectObject(null))
    setFleetAimMode(mode === 'aim')
    setAimingGunId(mode === 'aim' ? Object.entries(selectedObject?.objects ?? {}).find(([, gun]) => gun.type === 'GUN')?.[0] ?? null : null)
  }

  function toggleCombatMode(mode: 'aim' | 'transfer') {
    if (combatTutorialActive) {
      if (combatTutorialStep === 0 && mode === 'transfer' && !tutorialSaving) {
        chooseMode('transfer')
        void runTutorialAction('combat_orbit')
      }
      return
    }
    const active = mode === 'aim' ? !radioEnabled && !orbitTransferMode && (fleetAimMode || Boolean(aimingGunId)) : orbitTransferMode
    chooseMode(active ? 'none' : mode)
  }

  function toggleRadio() {
    if (radioTutorialActive) { void runRadioTutorialAction('finish'); return }
    if (!radioAvailable || !assignedStarId || tutorialActive || matchPaused || won || localDefeat?.defeated) return
    const enable = !radioEnabledRef.current
    chooseMode('none')
    dispatch(selectObject(null))
    setRadioEnabled(enable)
    if (enable) playModeSound('radio')
  }

  useEffect(() => {
    if (matchPaused || won || localDefeat?.defeated) return
    const keydown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || (event.target instanceof HTMLElement && (event.target.matches('input, textarea, select') || event.target.isContentEditable))) return
      const key = event.key.toLowerCase()
      if (key === 'enter') {
        if (tutorialActive) {
          const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tutorial-guide button:not(:disabled)'))
          const next = buttons[buttons.length - 1]
          if (next && !tutorialSaving) { event.preventDefault(); next.click() }
          else if (combatTutorialStep === 3) { event.preventDefault(); void sendTransfer() }
          else if (combatTutorialStep === 1 || combatTutorialStep === 2) { event.preventDefault(); renderer.current?.confirmTransferCandidate() }
          return
        }
        if (orbitTransferMode) {
          event.preventDefault()
          if (transferTargetId) void sendTransfer()
          else renderer.current?.confirmTransferCandidate()
        }
        return
      }
      if (combatTutorialStep === 0 && key === 't') { event.preventDefault(); toggleCombatMode('transfer'); return }
      if (tutorialActive && !radioTutorialActive) return
      if (radioTutorialActive && key !== 'r') return
      if (key !== 'a' && key !== 't' && key !== 'escape' && !(key === 'r' && radioAvailable)) return
      event.preventDefault()
      playUiClick()
      if (key === 'r') toggleRadio()
      else if (key === 'escape') chooseMode('none')
      else toggleCombatMode(key === 'a' ? 'aim' : 'transfer')
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })
  useEffect(() => {
    if (universe?.active !== true) return
    const timer = window.setInterval(() => setClockPulse((value) => value + 1), 250)
    return () => window.clearInterval(timer)
  }, [universe?.active])

  useEffect(() => {
    orbitIntruders.current.clear()
    discoveredEnemyStars.current.clear()
    firstEnemyShipFound.current = false
    setEnemyContactFound(false)
    livingShipsBefore.current.clear()
    setRedAlert(false)
    return () => { if (redAlertTimer.current !== null) window.clearTimeout(redAlertTimer.current) }
  }, [universeId, currentUsername])

  useEffect(() => {
    if (!universe?.objects || !currentUsername) return
    const living = new Map<string, string>()
    for (const [id, object] of Object.entries(universe.objects)) {
      if (object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE' && object.owner && (object.life ?? 1) > 0) living.set(id, object.owner)
    }
    for (const [id, owner] of livingShipsBefore.current) {
      if (!living.has(id)) addTransientMessage(owner === currentUsername ? 'RED ALERT: One of your ships has been destroyed' : 'Enemy down', owner === currentUsername ? 'alert' : 'info', owner === currentUsername ? 'friendly-ship-destroyed' : 'enemy-down')
    }
    livingShipsBefore.current = living
  }, [universe?.objects, currentUsername, universeId])

  useEffect(() => {
    if (!currentUsername || universe?.active !== true) return
    const homeStars = new Set(Object.entries(objects).filter(([, object]) => object.type === 'NATURAL' && object.owner === currentUsername).map(([id]) => id))
    const intruders = new Set<string>()
    for (const [id, object] of Object.entries(objects)) {
      if (!object.owner || object.owner === currentUsername || (object.life ?? 1) <= 0) continue
      if (object.type === 'NATURAL' && detectedObjectIds.has(id) && !discoveredEnemyStars.current.has(id)) {
        discoveredEnemyStars.current.add(id)
        if (paAvailable) setEnemyContactFound(true)
        addTransientMessage('Discovered enemy home star', 'info', 'enemy-star-discovered')
      }
      if (object.type !== 'ARTIFICIAL' || object.sub_type === 'PROJECTILE') continue
      if (paAvailable && detectedObjectIds.has(id) && !firstEnemyShipFound.current) {
        firstEnemyShipFound.current = true
        setEnemyContactFound(true)
        addTransientMessage('Enemy is here', 'info', 'enemy-is-here')
      }
      const orbit = curveList(object.curves).find(curve => curve.motion_type === 'ORBIT' && (curve.active === true || curve.valid_from !== undefined) && (curve.valid_from ?? -Infinity) <= currentTime && (curve.valid_till === undefined || curve.valid_till === -1 || currentTime < curve.valid_till))
      if (!orbit?.focus1 || !homeStars.has(orbit.focus1)) continue
      intruders.add(id)
      if (levelOneCareer || orbitIntruders.current.has(id)) continue
      addTransientMessage('RED ALERT: A new enemy ship has entered in home star orbit', 'alert', 'home-orbit-intrusion')
      setRedAlert(true)
      if (redAlertTimer.current !== null) window.clearTimeout(redAlertTimer.current)
      redAlertTimer.current = window.setTimeout(() => { setRedAlert(false); redAlertTimer.current = null }, 2200)
    }
    orbitIntruders.current = intruders
  }, [universe, objects, currentUsername, currentTime, detectedObjectIds, levelOneCareer])

  useEffect(() => {
    const briefing = universe?.career_state?.opening_briefing
    if (!currentUsername || universe?.career !== true || universe.career_level !== 2 || levelTwoCareer || universe.active !== true || !briefing?.completed || won || localDefeat?.defeated) return
    const elapsed = currentTime - (briefing.completed_at ?? 0)
    if (elapsed >= 30 && searchHintSent.current !== universeId) {
      searchHintSent.current = universeId
      addTransientMessage('HINT 1: You can explore stars using orbit transfer. Press T, select the ship, then select the destination star.', 'info', 'orbit-hint')
    }
  }, [universe, currentTime, universeId, levelTwoCareer, currentUsername, won, localDefeat?.defeated])

  useEffect(() => {
    const delay = 0
    setTutorialRevealed(delay === 0)
    if (delay === 0) return
    const timer = window.setTimeout(() => setTutorialRevealed(true), delay)
    return () => window.clearTimeout(timer)
  }, [tutorialStep, enemyContactStep, combatTutorialStep])

  useEffect(() => {
    if (!levelOneCareer || tutorialStep !== 6 || enemyContactStep !== null || !detectedEnemyShipId) return
    const requestKey = `${universeId}:${detectedEnemyShipId}`
    if (enemyContactRequested.current === requestKey) return
    enemyContactRequested.current = requestKey
    void runTutorialAction('enemy_contact', detectedEnemyShipId)
  }, [levelOneCareer, tutorialStep, enemyContactStep, detectedEnemyShipId, universeId])
  useEffect(() => {
    if (combatTutorialStep === null || combatTutorialStep < 1 || combatTutorialStep > 3) return
    setOrbitTransferMode(true)
    setFleetAimMode(false)
    setAimingGunId(null)
    if (combatTutorialStep === 1) dispatch(selectObject(null))
    else if (assignedShipId) dispatch(selectObject(assignedShipId))
  }, [combatTutorialStep, assignedShipId, dispatch])
  useEffect(() => {
    const targetId = universe?.career_state?.enemy_contact_star_id
    if (combatTutorialStep !== 3 || !orbitTransferMode || transferTargetId || !targetId || !objects[targetId] || selectedObject?.type !== 'ARTIFICIAL' || transferSending.current) return
    setTransferTargetId(targetId)
    setTransferRadius(suggestRadius(selectedObject, objects[targetId], targetId, objects, currentTime, selectedObjectId))
  }, [combatTutorialStep, orbitTransferMode, transferTargetId, universe?.career_state?.enemy_contact_star_id, selectedObject, selectedObjectId, objects, currentTime])
  useEffect(() => {
    const enemyStarId = universe?.career_state?.enemy_contact_star_id
    if (combatTutorialStep !== 4 || !enemyStarId || !detectedObjectIds.has(enemyStarId)) return
    void runTutorialAction('combat_radar_locked')
  }, [combatTutorialStep, detectedObjectIds, universe?.career_state?.enemy_contact_star_id])
  useEffect(() => {
    if (tutorialStep !== 6 || enemyContactStep !== 2 || combatTutorialStep !== null) return
    combatStartTimer.current = window.setTimeout(() => {
      combatStartTimer.current = null
      void runTutorialAction('begin_combat')
    }, 2000)
    return () => {
      if (combatStartTimer.current !== null) window.clearTimeout(combatStartTimer.current)
      combatStartTimer.current = null
    }
  }, [tutorialStep, enemyContactStep, combatTutorialStep])

  useLayoutEffect(() => {
    const playerCardTutorial = initialTutorialActive && tutorialStep === 1
    const actionPanelTutorial = combatTutorialActive && combatTutorialStep === 0
    const transferSendTutorial = combatTutorialActive && combatTutorialStep === 3
    const agentStatusTutorial = combatTutorialActive && combatTutorialStep === 5
    if (!tutorialActive || !tutorialRevealed || (!tutorialObjectId && !playerCardTutorial && !actionPanelTutorial && !transferSendTutorial && !agentStatusTutorial && !radioTutorialActive)) {
      setTutorialPointer(null)
      return
    }
    let frame = 0
    const updatePointer = () => {
      const bounds = radioTutorialActive ? radioButtonRef.current?.getBoundingClientRect() : playerCardTutorial
        ? playerCardRef.current?.getBoundingClientRect()
        : actionPanelTutorial
          ? transferModeButtonRef.current?.getBoundingClientRect()
        : transferSendTutorial
          ? floatingTransferRef.current?.getBoundingClientRect()
        : agentStatusTutorial
          ? agentCardRef.current?.getBoundingClientRect()
        : tutorialObjectId ? renderer.current?.getObjectTutorialBounds(tutorialObjectId) : null
      setTutorialPointer(bounds ? {
        left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
        shape: radioTutorialActive || playerCardTutorial || actionPanelTutorial || transferSendTutorial || agentStatusTutorial ? 'rectangle' : 'circle',
        tone: enemyContactTutorialActive ? 'red' : 'green',
      } : null)
      frame = window.requestAnimationFrame(updatePointer)
    }
    updatePointer()
    return () => window.cancelAnimationFrame(frame)
  }, [tutorialActive, radioTutorialActive, initialTutorialActive, enemyContactTutorialActive, combatTutorialActive, combatTutorialStep, tutorialStep, tutorialRevealed, tutorialObjectId, currentUsername, participants.length])

  useEffect(() => {
    // Reset the legacy muted effect, then give own radar fields a dedicated
    // brighter green pulse during their tutorial explanation.
    renderer.current?.setTutorialRadarMuted(false)
    renderer.current?.setTutorialRadarHighlighted(initialTutorialActive && tutorialRevealed && tutorialStep === 4)
  }, [initialTutorialActive, tutorialRevealed, tutorialStep])

  useEffect(() => {
    if (!tutorialIntermission) return
    // The final observation beat is intentionally shorter: let the player
    // watch the restored radar field for two seconds before prompting them.
    const intermissionDuration = tutorialStep === 5 ? 2000 : 3000
    const elapsed = typeof tutorialIntermissionStartedAt === 'number' ? Math.max(0, Date.now() - tutorialIntermissionStartedAt) : intermissionDuration
    const remaining = Math.max(0, intermissionDuration - elapsed)
    tutorialIntermissionTimer.current = window.setTimeout(() => {
      tutorialIntermissionTimer.current = null
      void runTutorialAction('auto_pause')
    }, remaining)
    return () => {
      if (tutorialIntermissionTimer.current !== null) window.clearTimeout(tutorialIntermissionTimer.current)
      tutorialIntermissionTimer.current = null
    }
  }, [tutorialIntermission, tutorialIntermissionStartedAt, tutorialStep])

  useEffect(() => {
    if (!(initialTutorialActive || enemyContactTutorialActive || combatTutorialActive) || universe?.active !== true) return
    void runTutorialAction('ensure_paused')
  }, [initialTutorialActive, enemyContactTutorialActive, combatTutorialActive, universe?.active])
  useEffect(() => {
    if (!tutorialActive) return
    renderer.current?.restoreTutorialCamera()
  }, [tutorialActive, tutorialStep, enemyContactStep])
  useEffect(() => {
    if (enemyContactProgress === null || !contactProgressFill.current || typeof enemyContactProgressStartsAt !== 'number' || !enemyContactProgressDuration || enemyContactProgressDuration <= 0) return
    let frame = 0
    const update = () => {
      const simulationTime = estimatedUniverseTime(universe, 0)
      const progress = Math.max(0, Math.min(1, (simulationTime - enemyContactProgressStartsAt) / enemyContactProgressDuration))
      if (contactProgressFill.current) contactProgressFill.current.style.transform = `scaleX(${progress})`
      frame = window.requestAnimationFrame(update)
    }
    update()
    return () => window.cancelAnimationFrame(frame)
  }, [enemyContactProgress, enemyContactProgressDuration, enemyContactProgressStartsAt, universe])
  useEffect(() => {
    const newHits = Object.entries(universe?.events ?? {})
      .filter(([id, event]) => event?.type === 'PROJECTILE_HIT' && !seenHitEvents.current.has(id))
      .sort(([, first], [, second]) => (first.hit_time ?? 0) - (second.hit_time ?? 0))
    for (const [id] of newHits) seenHitEvents.current.add(id)
    for (const [, event] of newHits) {
      if (event.projectile_id) renderer.current?.confirmProjectileHit(event.projectile_id)
      if (event.target_id) renderer.current?.flashHit(event.target_id, 0xff5d5d)
      const careerState = universe?.career_state
      if (
        levelTwoCareer
        && levelTwoClusterAttackNotified.current !== universeId
        && event.source_objectid === careerState?.level_two_enemy_home_star_id
        && event.target_id === careerState?.level_two_cluster_target_id
      ) {
        levelTwoClusterAttackNotified.current = universeId
        addTransientMessage('SOMEONE IS SHOOTING AT A STAR ON THE RIGHT SIDE OF THE UNIVERSE. BUT WHY?', 'info')
        const secondTimer = window.setTimeout(() => {
          narrativeTimers.current.delete(secondTimer)
          addTransientMessage('MAYBE THE ENEMY IS THERE. IS IT WORTH CHECKING?', 'info')
          const finalTimer = window.setTimeout(() => {
            narrativeTimers.current.delete(finalTimer)
            addTransientMessage("WHY WOULD SOMEONE GIVE AWAY THEIR LOCATION LIKE THIS? SOMETHING ISN'T ADDING UP.", 'info')
          }, 4000)
          narrativeTimers.current.add(finalTimer)
        }, 4000)
        narrativeTimers.current.add(secondTimer)
      }
    }
  }, [universe?.events, universe?.career_state, levelTwoCareer, universeId])
  useEffect(() => {
    const events = universe?.events ?? {}
    const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'

    const requestBlast = async (eventId: string, starId: string, blastAt: number) => {
      starBlastTimers.current.delete(eventId)
      const currentUniverse = latestScene.current.universe
      if (currentUniverse?.active !== true) {
        starBlastRequests.current.delete(eventId)
        return
      }
      const remaining = blastAt - estimatedUniverseTime(currentUniverse, 0)
      if (remaining > .02) {
        const timer = window.setTimeout(() => void requestBlast(eventId, starId, blastAt), Math.max(25, remaining * 1000))
        starBlastTimers.current.set(eventId, timer)
        return
      }

      // Every observer can reach this point. Flask's transaction guarantees
      // that only the first request applies blast damage.
      renderer.current?.triggerStarDeathBlast(starId)
      starBlastRequests.current.add(eventId)
      try {
        const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/stars/${encodeURIComponent(starId)}/blast`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })
        const body = await response.json().catch(() => null) as { status?: string; blast_at?: number; current_time?: number } | null
        if (body?.status === 'not_due') {
          const retrySeconds = typeof body.blast_at === 'number' && typeof body.current_time === 'number'
            ? Math.max(.05, body.blast_at - body.current_time)
            : .25
          const timer = window.setTimeout(() => void requestBlast(eventId, starId, blastAt), retrySeconds * 1000)
          starBlastTimers.current.set(eventId, timer)
        } else if (!response.ok) {
          const timer = window.setTimeout(() => void requestBlast(eventId, starId, blastAt), 1000)
          starBlastTimers.current.set(eventId, timer)
        }
      } catch {
        const timer = window.setTimeout(() => void requestBlast(eventId, starId, blastAt), 1000)
        starBlastTimers.current.set(eventId, timer)
      }
    }

    for (const [eventId, event] of Object.entries(events)) {
      if (event?.type === 'STAR_DEATH_BLAST' && !seenStarBlastEvents.current.has(eventId)) {
        seenStarBlastEvents.current.add(eventId)
        if (event.source_id) renderer.current?.triggerStarDeathBlast(event.source_id)
      }
      if (
        event?.type !== 'STAR_DIED' || event.resolved === true || !event.star_id ||
        typeof event.blast_at !== 'number' || starBlastTimers.current.has(eventId) || starBlastRequests.current.has(eventId)
      ) continue
      if (universe?.active !== true) continue
      const remaining = Math.max(0, event.blast_at - estimatedUniverseTime(universe, 0))
      const timer = window.setTimeout(() => void requestBlast(eventId, event.star_id!, event.blast_at!), remaining * 1000)
      starBlastTimers.current.set(eventId, timer)
    }
  }, [universe?.events, universe?.active, universe?.time, universe?.time_updated_at_ms, universeId])
  useEffect(() => () => {
    starBlastTimers.current.forEach((timer) => window.clearTimeout(timer))
    starBlastTimers.current.clear()
    starBlastRequests.current.clear()
    seenStarBlastEvents.current.clear()
  }, [universeId])
  function saveCareerVictory() {
    if (!won || !resultSettled || universe?.career !== true || careerCompletionRequested.current) return
    careerCompletionRequested.current = true
    setCareerCompletionState('saving')
    const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
    void fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/career/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cachedAuthToken() ?? ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }).then(async (response) => {
      const body = await response.json().catch(() => null) as { ok?: boolean } | null
      if (!response.ok || !body?.ok) throw new Error('Could not record career completion.')
      setCareerCompletionState('saved')
    }).catch(() => {
      careerCompletionRequested.current = false
      setCareerCompletionState('failed')
    })
  }
  useEffect(() => {
    saveCareerVictory()
  }, [universe?.career, universeId, won, resultSettled, currentUsername])
  useEffect(() => {
    const enabled = orbitTransferMode && !maneuverBlocked && selectedObject?.type === 'ARTIFICIAL' && transferTarget?.type === 'NATURAL'
    renderer.current?.setTransferPreview(
      enabled ? transferTargetId : null,
      transferRadius,
      (radius) => setTransferRadius(radius),
      unsafeTransferRadius,
    )
  }, [maneuverBlocked, orbitTransferMode, selectedObject, selectedObject?.type, transferRadius, transferTarget?.type, transferTargetId, unsafeTransferRadius])
  useEffect(() => {
    renderer.current?.setTransferArrow(orbitTransferMode && controlsSelectedObject && !maneuverBlocked ? selectedObjectId : null)
  }, [orbitTransferMode, controlsSelectedObject, maneuverBlocked, selectedObjectId])
  useEffect(() => {
    renderer.current?.setTransferSnap(orbitTransferMode && (!tutorialActive || transferTutorialActive), controlsSelectedObject && selectedObject?.type === 'ARTIFICIAL' ? selectedObjectId : null)
  }, [orbitTransferMode, tutorialActive, transferTutorialActive, controlsSelectedObject, selectedObject?.type, selectedObjectId])
  useEffect(() => {
    const sources = (fleetAimMode || aimingGunId && controlsSelectedObject) && !orbitTransferMode
      ? fleetGuns(objects, currentUsername).map(({ objectId, range }) => ({ id: objectId, range })) : []
    renderer.current?.setAimPreview(sources)
  }, [objects, currentUsername, aimingGunId, controlsSelectedObject, orbitTransferMode, fleetAimMode])
  useEffect(() => {
    if (!orbitTransferMode || !transferTargetId || maneuverBlocked || (tutorialActive && combatTutorialStep !== 3)) return
    let frame = 0
    const update = () => {
      const bounds = renderer.current?.getObjectTutorialBounds(transferTargetId)
      const button = floatingTransferRef.current
      if (button && bounds) {
        button.style.left = `${Math.max(80, Math.min(window.innerWidth - 80, bounds.left + bounds.width / 2))}px`
        button.style.top = `${Math.max(85, Math.min(window.innerHeight - 40, bounds.top + bounds.height + 12))}px`
        button.style.visibility = 'visible'
      } else if (button) button.style.visibility = 'hidden'
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [orbitTransferMode, transferTargetId, maneuverBlocked, tutorialActive, combatTutorialStep])

  async function retryCareerLevel() {
    if (levelOneCareer) {
      window.location.assign('/invite/level1?reset=1')
      return
    }
    const token = cachedAuthToken()
    if (!token) {
      window.location.assign('/?stage=intro-universe')
      return
    }
    setCareerRetrying(true)
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/auth/career/invite/level${universe?.career_level}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset: true }),
      })
      const body = await response.json() as { ok?: boolean; universe_id?: string }
      if (!response.ok || !body.ok || !body.universe_id) throw new Error('Could not reset career level.')
      window.location.assign(`/game?universe=${encodeURIComponent(body.universe_id)}`)
    } catch {
      setCareerRetrying(false)
      addTransientMessage('COULD NOT RESET CAREER LEVEL. PLEASE RETRY.', 'correction')
    }
  }

  async function abortTransfer() {
    if (!selectedObjectId || pendingDeparture === undefined || abortingTransfer) return
    setAbortingTransfer(true)
    playUiClick()
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/transfers/abort`, {
        method: 'POST', headers: { Authorization: `Bearer ${cachedAuthToken() ?? ''}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ objectid: selectedObjectId, departure: pendingDeparture }),
      })
      const body = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || !body.ok) throw new Error(body.error ?? 'Could not abort transfer.')
      addTransientMessage('ORBIT TRANSFER ABORTED', 'info')
    } catch (error) {
      addTransientMessage(error instanceof Error ? error.message : 'Could not abort transfer.', 'correction')
    } finally {
      setAbortingTransfer(false)
    }
  }

  async function sendTransfer() {
    if (matchEndedRef.current) return
    if (!selectedObjectId || !transferTargetId || maneuverBlocked || unsafeTransferRadius || transferSending.current) return
    transferSending.current = true
    playUiClick()
    setTransferStatus('Sending maneuver…')
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/transfers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objectid1: selectedObjectId, objectid2: transferTargetId, radnew: transferRadius }),
      })
      const body = await response.json() as { ok?: boolean; error?: string; t2?: number }
      if (!response.ok || !body.ok) throw new Error(body.error ?? 'Transfer request failed.')
      setTransferStatus(`Maneuver scheduled · arrival t=${body.t2?.toFixed(1) ?? '?'}`)
      setTransferTargetId(null)
      setOrbitTransferMode(false)
      if (combatTutorialStep === 3) {
        addTransientMessage('TUTORIAL ACCELERATION · WE’RE SPEEDING THIS UP 3× FOR THE TUTORIAL ONLY.', 'info')
        void runTutorialAction('combat_transfer_sent')
      }
      setFleetAimMode(true)
      setAimingGunId(guns[0]?.[0] ?? null)
    } catch (error) {
      setTransferStatus(error instanceof Error ? error.message : 'Transfer request failed.')
      if (combatTutorialStep === 3) addTransientMessage(error instanceof Error ? error.message : 'Transfer request failed.', 'correction')
    } finally {
      transferSending.current = false
    }
  }

  function fireFleet(target: { x: number; y: number }) {
    if (matchEndedRef.current) return
    let inRange = false
    for (const { objectId, gunId, object, range } of fleetGuns(interaction.current.objects, cachedPlayerId())) {
      const source = renderer.current?.getObjectPosition(objectId) ?? positionOf(object)
      if (!source || Math.hypot(target.x - source.x, target.y - source.y) > range) continue
      inRange = true
      void fireShotRef.current?.(objectId, gunId, source, target)
    }
    if (!inRange) addTransientMessage('Cursor is not present in range of any ships', 'info')
  }

  async function fireShot(objectId: string, gunId: string, source: { x: number; y: number }, target: { x: number; y: number }) {
    const shotStart = renderer.current?.getObjectPosition(objectId) ?? source
    const rotation = Math.atan2(target.y - shotStart.y, target.x - shotStart.x) * 180 / Math.PI
    const clientFiredAt = renderer.current?.getSimulationTime() ?? 0
    // GalaxyRenderer's map callback is created once; use the ref-backed
    // current selection rather than the callback's initial React closure.
    const gun = interaction.current.objects[objectId]?.objects?.[gunId]
    if (!gun || gun.type !== 'GUN') return
    const speed = typeof gun?.velocity === 'number' ? gun.velocity : 0
    const hitRadius = typeof gun?.hit_radius === 'number' ? gun.hit_radius : 0
    const range = gunRange(gun.range)
    const distance = Math.hypot(target.x - shotStart.x, target.y - shotStart.y)
    if (distance > range || distance < 0.001) return
    const cooldownSeconds = typeof gun?.cooldown_seconds === 'number' ? gun.cooldown_seconds : 1
    const cooldownKey = `${objectId}:${gunId}`
    const readyAt = Math.max(
      typeof gun?.last_fired_at === 'number' ? gun.last_fired_at + cooldownSeconds : Number.NEGATIVE_INFINITY,
      localGunCooldownsRef.current[cooldownKey] ?? Number.NEGATIVE_INFINITY,
    )
    if (clientFiredAt < readyAt) return
    localGunCooldownsRef.current = { ...localGunCooldownsRef.current, [cooldownKey]: clientFiredAt + cooldownSeconds }
    setLocalGunCooldowns(localGunCooldownsRef.current)
    const localProjectileId = `local-projectile-${Date.now()}-${Math.random().toString(36).slice(2)}`
    renderer.current?.launchLocalProjectile(
      localProjectileId,
      objectId,
      shotStart,
      rotation,
      speed,
      hitRadius,
      clientFiredAt,
      Number.isFinite(range) && range > 0 ? range : 400,
    )
    playGunFire()
    setTransferStatus('Firing…')
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objectid: objectId,
          gun_id: gunId,
          rotation,
          client_fired_at: clientFiredAt,
          client_shot_id: localProjectileId,
        }),
      })
      const body = await response.json() as { ok?: boolean; error?: string; projectile_id?: string; fired_at?: number }
      if (!response.ok || !body.ok) throw new Error(body.error ?? 'Shot request failed.')
      if (body.projectile_id && typeof body.fired_at === 'number') {
        const firedAt = body.fired_at
        renderer.current?.promoteLocalProjectile(localProjectileId, body.projectile_id, firedAt)
        localGunCooldownsRef.current = { ...localGunCooldownsRef.current, [cooldownKey]: firedAt + cooldownSeconds }
        setLocalGunCooldowns(localGunCooldownsRef.current)
      }
      setTransferStatus('Shot fired.')
    } catch (error) {
      renderer.current?.discardLocalProjectile(localProjectileId)
      const nextCooldowns = { ...localGunCooldownsRef.current }
      delete nextCooldowns[cooldownKey]
      localGunCooldownsRef.current = nextCooldowns
      setLocalGunCooldowns(nextCooldowns)
      setTransferStatus(error instanceof Error ? error.message : 'Shot request failed.')
    }
  }
  // The renderer is initialized once, so its pointer callbacks must call the
  // current render's firing function rather than retaining an old closure.
  fireShotRef.current = fireShot

  async function runTutorialAction(action: 'next' | 'back' | 'auto_pause' | 'ensure_paused' | 'enemy_contact' | 'contact_next' | 'contact_back' | 'begin_combat' | 'combat_ship' | 'combat_orbit' | 'combat_star' | 'combat_transfer_sent' | 'combat_radar_locked' | 'combat_status_next' | 'combat_finish', objectId?: string) {
    if (!universeId || tutorialRequestInFlight.current) return
    tutorialRequestInFlight.current = true
    setTutorialSaving(true)
    if (action === 'next' || action === 'back') playUiClick()
    const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
    try {
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/tutorial`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, object_id: objectId }),
      })
      const body = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(body?.error ?? `Tutorial request failed (${response.status}).`)
    } catch (error) {
      addTransientMessage(error instanceof Error ? error.message : 'Could not save tutorial progress.', 'correction')
    } finally {
      tutorialRequestInFlight.current = false
      setTutorialSaving(false)
    }
  }

  async function runRadioTutorialAction(action: 'start' | 'finish' | 'explain' | 'explain_finish' | 'bearings_start' | 'bearings_finish') {
    if (tutorialRequestInFlight.current) return
    const token = cachedAuthToken()
    if (!token) return
    tutorialRequestInFlight.current = true
    setTutorialSaving(true)
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/career/radio-tutorial`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      if (!response.ok) throw new Error('Could not update radio tutorial.')
      if (action === 'finish') { chooseMode('none'); dispatch(selectObject(null)); setRadioEnabled(true); playModeSound('radio') }
    } catch (error) {
      addTransientMessage(error instanceof Error ? error.message : 'Could not save tutorial progress.', 'correction')
    } finally {
      tutorialRequestInFlight.current = false
      setTutorialSaving(false)
    }
  }

  async function runOpeningBriefingAction(action: 'next' | 'back') {
    if (!universeId || tutorialRequestInFlight.current) return
    const token = cachedAuthToken()
    if (!token) {
      addTransientMessage('LOGIN REQUIRED TO START THIS CAREER MISSION.', 'correction')
      return
    }
    tutorialRequestInFlight.current = true
    setTutorialSaving(true)
    playUiClick()
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/career/briefing`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const body = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(body?.error ?? `Briefing request failed (${response.status}).`)
    } catch (error) {
      addTransientMessage(error instanceof Error ? error.message : 'Could not advance mission briefing.', 'correction')
    } finally {
      tutorialRequestInFlight.current = false
      setTutorialSaving(false)
    }
  }

  function addTransientMessage(text: string, tone: TransientMessage['tone'] = 'info', narration?: PAAnnouncement) {
    if (matchEndedRef.current) return
    const id = nextMessageId.current++
    const message: TransientMessage = { id, text, tone, level: 1, narration, receivedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }
    setTransientMessages((messages) => [...messages, message])
    setMessageHistory((messages) => [...messages, message])
    if (narration && paRef.current) paRef.current.enqueue(narration)
    else playMessageNotification()
    const timer = window.setTimeout(() => {
      messageTimers.current.delete(id)
      setTransientMessages((messages) => messages.filter((message) => message.id !== id))
    }, 4000)
    messageTimers.current.set(id, timer)
  }

  function notifyTutorialTransferWait() {
    const now = Date.now()
    // The map can receive several pointer events from a single tap. Keep the
    // notification useful without filling the message log with duplicates.
    if (now - tutorialWaitNoticeAt.current < 1_200) return
    tutorialWaitNoticeAt.current = now
    addTransientMessage('TUTORIAL IN PROGRESS · LET’S WAIT TILL THE TRANSFER IS COMPLETE.', 'info')
  }

  async function verifyPredictedHit(projectileId: string, targetId: string, hitTime: number, clientDistance: number) {
    // The client is authoritative for a predicted projectile contact. Commit
    // its visual result immediately; Flask only persists the reported hit.
    renderer.current?.resolveHitVerification(projectileId, 'confirmed')
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/projectiles/${encodeURIComponent(projectileId)}/verify-hit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_id: targetId, hit_time: hitTime, client_distance: clientDistance }),
      })
    } catch {
      // The next Firebase update remains authoritative for persistent state;
      // never roll back the player's immediate confirmed-hit feedback.
    }
  }

  async function verifyObjectCollision(firstId: string, secondId: string, hitTime: number) {
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/collisions/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ object_id_1: firstId, object_id_2: secondId, hit_time: hitTime }),
      })
      const body = await response.json() as { ok?: boolean; status?: 'confirmed' | 'rejected'; reason?: string }
      if (response.ok && body.ok && body.status === 'confirmed') {
        renderer.current?.flashHit(firstId, 0xff5d5d)
        renderer.current?.flashHit(secondId, 0xff5d5d)
      } else if (body.reason) {
        console.debug('Collision rejected:', body.reason)
      }
    } catch {
      addTransientMessage('COLLISION VERIFICATION · RETRYING', 'verification')
    }
  }

  const tutorialMapColorVisible = (initialTutorialActive && tutorialStep === 4) || (enemyContactTutorialActive && enemyContactStep === 1) || (combatTutorialActive && (combatTutorialStep ?? 0) >= 1)

  async function setMatchActive(active: boolean) {
    if (!isMatchCreator || matchStatePending) return
    playUiClick()
    setMatchStatePending(true)
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/active`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: currentUsername, active }),
      })
      const body = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || !body.ok) throw new Error(body.error ?? 'Could not update match state.')
    } catch (error) {
      setInviteStatus(error instanceof Error ? error.message : 'MATCH STATE UPDATE FAILED')
    } finally {
      setMatchStatePending(false)
    }
  }

  async function copyInviteLink() {
    const inviteLink = `${window.location.origin}/invite/universe/${encodeURIComponent(universeId)}`
    try {
      await navigator.clipboard.writeText(inviteLink)
      playUiClick()
      setInviteStatus('INVITE LINK COPIED')
    } catch {
      setInviteStatus(`COPY THIS LINK · ${inviteLink}`)
    }
  }

  return (
    <div data-mode-theme={redAlert ? 'alert' : orbitTransferMode ? 'transfer' : 'default'} className={`galaxy-shell${tutorialActive ? ' tutorial-active' : ''}${combatTutorialActive ? ' combat-tutorial' : ''}${transferTutorialActive ? ' combat-target-lock' : ''}${tutorialMapColorVisible ? ' tutorial-map-color-visible' : ''}${matchPaused ? ' match-paused' : ''}`}>
      <div ref={host} className="galaxy-view" aria-label="Galaxy map" />
      {radioMounted && radioAvailable && assignedStarId && <div ref={radioOverlay} className={`game-radio-overlay${radioEnabled ? ' radio-enter' : ' radio-exit'}`}><RadioSignalPreview embedded getSources={getRadioSources} noiseSettings={{ amplitude: defaultRadioParams.noiseAmplitude, count: defaultRadioParams.noiseCount, sigma: defaultRadioParams.noiseSigma }} /></div>}
      <div className={`intrusion-alert-overlay${redAlert ? ' active' : ''}`} aria-hidden="true" />
      {combatTutorialStep === 4 && <div
        className="tutorial-wait-lock"
        aria-label="Tutorial transfer in progress"
        aria-hidden="true"
      />}
      {(!tutorialActive || radioTutorialActive || (combatTutorialActive && combatTutorialStep !== null && combatTutorialStep <= 3)) && !matchPaused && <div className={`combat-mode-toolbar${radioTutorialActive ? ' radio-tutorial-toolbar' : ''}${combatTutorialActive ? ' transfer-tutorial-toolbar' : ''}`}>
        <button type="button" disabled={transferTutorialActive} aria-pressed={!orbitTransferMode && (fleetAimMode || Boolean(aimingGunId))} onClick={() => { playUiClick(); toggleCombatMode('aim') }}><kbd>A</kbd> AIMING</button>
        <button ref={transferModeButtonRef} className="transfer-mode-button" type="button" disabled={combatTutorialActive && combatTutorialStep !== 0} aria-pressed={orbitTransferMode} onClick={() => { playUiClick(); toggleCombatMode('transfer') }}><kbd>T</kbd> ORBIT TRANSFER</button>
        {radioAvailable && <button ref={radioButtonRef} className="radio-mode-button" type="button" aria-pressed={radioEnabled} disabled={!assignedStarId || won || localDefeat?.defeated || (radioTutorialActive && tutorialSaving)} onClick={() => { playUiClick(); toggleRadio() }}><kbd>R</kbd> RADIO RECEIVER</button>}
        {!radioTutorialActive && !transferTutorialActive && (aimingGunId || fleetAimMode || orbitTransferMode || radioEnabled) && <button type="button" onClick={() => { playUiClick(); chooseMode('none') }}><kbd>ESC</kbd> CANCEL</button>}
      </div>}
      {tutorialActive && !transferTutorialActive && aimingGunId && <button type="button" className="aim-cancel-overlay" onClick={() => { playUiClick(); chooseMode('none') }}>
        <b>×</b><span>CANCEL AIMING MODE</span>
      </button>}
      {orbitTransferMode && !transferTargetId && !maneuverBlocked && <div className="transfer-choice-overlay" role="status">
        {controlsSelectedObject && selectedObject?.type === 'ARTIFICIAL' ? 'CHOOSE ANY STAR YOU WANT TO TRANSFER ORBIT TO' : 'SELECT ONE OF YOUR SHIPS'}
      </div>}
      {(!tutorialActive || combatTutorialStep === 3) && orbitTransferMode && transferTargetId && !maneuverBlocked && <button ref={floatingTransferRef} type="button" className="floating-transfer-send" disabled={unsafeTransferRadius} onClick={() => void sendTransfer()}>{unsafeTransferRadius ? 'UNSAFE ORBIT' : 'SEND TRANSFER ›'}</button>}
      <aside className={`game-sidebar game-sidebar-left${leftCollapsed ? ' collapsed' : ''}`}>
        <button className="sidebar-collapse" onClick={() => setLeftCollapsed((value) => !value)}>{leftCollapsed ? '›' : '‹'}</button>
        <span className="sidebar-title">UNIVERSE ID · {universeId}</span>
        {regularMatch && <section className="match-control">
          <span className="sidebar-title">MATCH STATE</span>
          {isMatchCreator ? <button type="button" className={matchPaused ? 'match-start glowing' : 'match-pause'} disabled={matchStatePending} onClick={() => void setMatchActive(matchPaused)}>
            {matchStatePending ? 'SYNCING…' : matchPaused ? 'START MATCH' : 'PAUSE MATCH'}
          </button> : <output>{matchPaused ? 'PAUSED · WAITING FOR HOST' : 'MATCH ACTIVE'}</output>}
        </section>}
        {regularMatch && isMatchCreator && <section className="match-control invite-control">
          <span className="sidebar-title">INVITE LINK</span>
          <button type="button" onClick={() => void copyInviteLink()}>COPY INVITE LINK</button>
          {inviteStatus && <small>{inviteStatus}</small>}
        </section>}
        <span className="sidebar-title">PLAYERS</span>
        {participants.map((player) => {
          const owned = Object.entries(objects).filter(([, object]) => object.owner === player)
          const hasRadarContact = player === currentUsername || universe?.darkforest !== true || owned.some(([id]) => detectedObjectIds.has(id))
          const knownOwned = hasRadarContact ? owned.filter(([id]) => detectedObjectIds.has(id) || player === currentUsername || universe?.darkforest !== true) : []
          const stars = knownOwned.filter(([, object]) => object.type === 'NATURAL')
          // Ship silhouettes are strategic information in Dark Forest. Keep
          // their count visible even before a radar scan; only their health
          // and the opponent's stars require a signal lock.
          const ships = owned.filter(([, object]) => object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE')
          const agentOnline = universe?.participants?.[player]?.type === 'AGENT' || player === 'agent_level_1'
          const state = participantStates.get(player) ?? { defeated: false, reasons: [] }
          const defeated = state.defeated && hasRadarContact
          return <div ref={player === currentUsername ? playerCardRef : player === 'agent_level_1' ? agentCardRef : undefined} key={player} className={`player-card${player === currentUsername || agentOnline ? ' online' : ' offline'}${defeated ? ' defeated' : ''}`}>
            <strong className="player-card-heading"><span className="player-name" title={player}>{player}</span><small>{defeated ? 'DEFEATED' : player === currentUsername || agentOnline ? 'ONLINE' : 'OFFLINE'}</small></strong>
            {hasRadarContact ? <>
              {stars.map(([id, star]) => <StatusBar key={id} label={`STAR ${id.slice(-4)}`} value={lifePercent(star)} />)}
              <ShipCount ships={ships} />
            </> : <>
              <small>RADAR SIGNAL REQUIRED</small>
              <ShipCount ships={ships} />
            </>}
          </div>
        })}
        <div className="sidebar-music">{universe?.career === true && universe.career_level === 2 ? <MusicPlayer trackId={enemyContactFound ? 'level2Combat' : 'level2Search'} /> : universe?.career === true && universe.career_level === 3 ? <MusicPlayer trackId={enemyContactFound ? 'level3Combat' : 'level3Search'} /> : musicControl}</div>
        {paAvailable && <PAControl muted={paMuted} speaking={paSpeaking} onMuteChange={value => { setPaMuted(value); localStorage.setItem('dark-forest-pa-muted', String(value)); paRef.current?.setMuted(value) }}/ >}
        {universe?.career === true && universe.career_level === 3 && <section className="match-control">
          <button type="button" aria-pressed={revealShips} onClick={() => { playUiClick(); setRevealShips(value => !value) }}>{revealShips ? 'HIDE ENEMY SHIPS' : 'REVEAL ALL SHIPS'}</button>
        </section>}
        <section className="message-history" aria-live="polite">
          <span className="sidebar-title">MESSAGE LOG</span>
          {messageHistory.length === 0 ? <small>NO MESSAGES RECEIVED.</small> : messageHistory.slice().reverse().map((message) => (
            <article key={message.id} className={`message-history-entry ${message.tone}`}>
              <time>{message.receivedAt}</time><span>{message.text}</span>
            </article>
          ))}
        </section>
      </aside>
      {resultVisible && localDefeat?.defeated && <TerminalOverlay
        tone="lost"
        reason={localDefeatReason}
        actions={universe?.career === true
          ? <button type="button" disabled={careerRetrying} onClick={() => void retryCareerLevel()}>{careerRetrying ? 'RESETTING…' : 'TRY AGAIN'}</button>
          : <button type="button" onClick={() => { window.location.assign('/?stage=intro-universe') }}>RETURN HOME</button>}
      />}
      {resultVisible && won && <TerminalOverlay
        tone="won"
        reason="ALL OTHER PLAYERS ARE DEFEATED."
        actions={isLoggedInCareerOwner
          ? <button type="button" disabled={careerCompletionState === 'saving'} onClick={() => { if (careerCompletionState === 'saved') window.location.assign('/?stage=intro-universe'); else saveCareerVictory() }}>
              {careerCompletionState === 'saving' ? 'RECORDING VICTORY…' : careerCompletionState === 'saved' ? levelOneCareer ? 'LEVEL 2 ›' : 'RETURN TO CAREER ›' : 'RETRY CAREER SAVE'}
            </button>
          : <>
              <button type="button" disabled={universe?.career === true && careerCompletionState === 'saving'} onClick={() => { if (universe?.career !== true || careerCompletionState === 'saved') window.location.assign('/intro/login'); else saveCareerVictory() }}>{universe?.career === true && careerCompletionState !== 'saved' ? careerCompletionState === 'saving' ? 'RECORDING VICTORY…' : 'RETRY CAREER SAVE' : 'LOGIN / SIGN UP TO PROCEED'}</button>
            </>}
      />}
      {enemyContactProgress !== null && <div className="enemy-contact-progress" aria-label="Incoming radar contact"><i ref={contactProgressFill} style={{ transform: `scaleX(${enemyContactProgress})` }} /></div>}
      <div className="transient-messages" aria-live="polite">
        {transientMessages.map((message) => (
          <aside key={message.id} className={`transient-message ${message.tone}`} role="status">{message.text}</aside>
        ))}
      </div>
      <aside className={`game-sidebar game-sidebar-right${rightCollapsed ? ' collapsed' : ''}`}>
        <button className="sidebar-collapse" onClick={() => setRightCollapsed((value) => !value)}>{rightCollapsed ? '‹' : '›'}</button>
        <span className="sidebar-title">COMMAND CENTER</span>
        <div className="command-tab-content">
        {selectedObjectId && selectedObject && <div className={`selected-status ${selectedObject.owner ? selectedObject.owner === currentUsername ? 'owned' : 'hostile' : 'neutral'}`}>
          {selectedDetected ? <>
            <strong>{shortId(selectedObjectId)}</strong><span>TYPE · {selectedObject.type ?? 'UNKNOWN'}</span><span>SUBTYPE · {selectedObject.sub_type ?? 'UNKNOWN'}</span>
            <StatusBar label="LIFE" value={lifePercent(selectedObject)} />
          </> : <>
            <strong>UNKNOWN STAR</strong><span>RADAR CONTACT REQUIRED</span>
          </>}
        </div>}
      <div className="zoom-controls" aria-label="Map zoom controls">
        <button type="button" aria-label="Zoom in" onClick={(event) => { playUiClick(); renderer.current?.zoomBy(1.2, { x: event.clientX, y: event.clientY }) }}>+</button>
        <button type="button" aria-label="Zoom out" onClick={(event) => { playUiClick(); renderer.current?.zoomBy(1 / 1.2, { x: event.clientX, y: event.clientY }) }}>−</button>
      </div>
      {!transferTutorialActive && !radioEnabled && controlsSelectedObject && selectedObject?.type === 'ARTIFICIAL' && (
        <div ref={actionPanelRef} className="transfer-panel">
          {guns.length > 0 && (
            <div className="gun-actions">
              <span className="transfer-title">GUNS</span>
              {aimingGunId ? (
                <>
                  <span className="aiming-status">AIMING · click any map point</span>
                  {activeGunCooldownRemaining > 0 && <div className="gun-cooldown" aria-label={`Gun ready in ${activeGunCooldownRemaining.toFixed(1)} seconds`}><i style={{ transform: `scaleX(${activeGunCooldownProgress})` }} /><span>RECHARGING</span></div>}
                  <button type="button" onClick={() => { playUiClick(); chooseMode('none') }}>CANCEL AIM</button>
                </>
              ) : guns.map(([gunId, gun]) => (
                <button key={gunId} type="button" onClick={() => { playUiClick(); setOrbitTransferMode(false); setTransferTargetId(null); setAimingGunId(gunId); setTransferStatus(null) }}>
                  AIM {gunId}{typeof gun.velocity === 'number' ? ` · ${gun.velocity}` : ''}
                </button>
              ))}
            </div>
          )}
          <div className="gun-actions">
            <span className="transfer-title">ORBIT</span>
            {pendingDeparture !== undefined && !tutorialActive && <button type="button" disabled={abortingTransfer} onClick={() => void abortTransfer()}>{abortingTransfer ? 'ABORTING…' : 'ABORT TRANSFER'}</button>}
            {!orbitTransferMode ? (
              <button type="button" disabled={maneuverBlocked} onClick={() => { playModeSound('transfer'); setAimingGunId(null); setOrbitTransferMode(true); setTransferStatus(null) }}>
                ORBIT TRANSFER
              </button>
            ) : (
              <>
                <button type="button" onClick={() => { playUiClick(); setOrbitTransferMode(false); setTransferTargetId(null); setTransferStatus(null) }}>CANCEL TRANSFER</button>
                {maneuverBlocked ? (
                  <span className="transfer-blocked">MANEUVER BLOCKED UNTIL t={selectedObject.maneuver_blocked_till?.toFixed(1)}</span>
                ) : !transferTarget ? (
                  <span>Select a NATURAL object as destination.</span>
                ) : (
                  <>
                    <label>ORBIT RADIUS <output>{Math.round(transferRadius)}</output></label>
                    <span className="transfer-hint">Drag the green dotted orbit on the map.</span>
                    <button ref={transferSendRef} className="transfer-send" type="button" disabled={unsafeTransferRadius} onClick={() => void sendTransfer()}>{unsafeTransferRadius ? 'UNSAFE ORBIT' : 'SEND TRANSFER'}</button>
                  </>
                )}
              </>
            )}
          </div>
          {transferStatus && <small>{transferStatus}</small>}
        </div>
      )}
      <section className="owned-objects-panel">
        <span className="sidebar-title">MY OBJECTS</span>
        {Object.entries(objects)
          .filter(([, object]) => object.owner === currentUsername && object.sub_type !== 'PROJECTILE')
          .map(([id, object]) => (
            <button className="object-status" key={id} onClick={() => { if (object.type === 'ARTIFICIAL' && !orbitTransferMode && !tutorialActive) chooseMode('aim'); dispatch(selectObject(id)) }}>
              <span>{object.type === 'NATURAL' ? 'STAR' : 'SHIP'} · {shortId(id)}</span>
              <StatusBar label={(object.life ?? 1) <= 0 ? 'DESTROYED' : 'LIFE'} value={lifePercent(object)} />
            </button>
          ))}
      </section>
      </div>
      </aside>
      {tutorialPointer && <TutorialPointer pointer={tutorialPointer} />}
      {radioTutorialActive && <section className="tutorial-guide" role="dialog"><p>You can use a radio telescope to get a hint of where the enemy might be. Let's first turn on our telescope. Press R.</p></section>}
      {radioExplanationActive && <section className="tutorial-guide radio-explanation-guide" role="dialog" aria-label="Radio signal explanation"><img src={`${import.meta.env.BASE_URL}icons/radio-tutorial-signal.png`} alt="Radio telescope showing a strong continuous signal highlighted in red"/><p>The radio is noisy, but enemy stars generally give out continuous and relatively high radio signals.</p><div><button type="button" disabled={tutorialSaving} onClick={() => void runRadioTutorialAction('explain_finish')}>NEXT ›</button></div></section>}
      {radioBearingsActive && assignedStarId && <RadioBearingGuide renderer={renderer} objects={objects} homeId={assignedStarId} saving={tutorialSaving} onNext={() => void runRadioTutorialAction('bearings_finish')} />}
      {openingBriefing && openingBriefingMessages.length > 0 && <OpeningBriefingGuide
        message={openingBriefingMessages[openingBriefingStep]}
        step={openingBriefingStep}
        total={openingBriefingMessages.length}
        saving={tutorialSaving}
        onBack={() => void runOpeningBriefingAction('back')}
        onNext={() => void runOpeningBriefingAction('next')}
      />}
      {initialTutorialActive && tutorialStep !== null && <TutorialGuide
          step={tutorialStep}
          revealed={tutorialRevealed}
          saving={tutorialSaving}
          onBack={() => void runTutorialAction('back')}
          onNext={() => void runTutorialAction('next')}
        />}
      {enemyContactTutorialActive && enemyContactStep !== null && <EnemyContactGuide
          step={enemyContactStep}
          saving={tutorialSaving}
          onBack={() => void runTutorialAction('contact_back')}
          onNext={() => void runTutorialAction('contact_next')}
        />}
      {combatTutorialActive && combatTutorialStep !== null && <CombatTutorialGuide
        step={combatTutorialStep} saving={tutorialSaving}
        onNext={() => void runTutorialAction(combatTutorialStep === 5 ? 'combat_status_next' : 'combat_finish')}
      />}
    </div>
  )
}

function RadioBearingGuide({ renderer, objects, homeId, saving, onNext }: { renderer: { current: GalaxyRenderer | null }; objects: Record<string, UniverseObject>; homeId: string; saving: boolean; onNext: () => void }) {
  const [geometry, setGeometry] = useState<{ home: { x: number; y: number }; targets: { x: number; y: number }[] } | null>(null)
  useEffect(() => {
    let frame = 0
    const update = () => {
      const galaxy = renderer.current
      const home = galaxy?.getObjectTutorialBounds(homeId)
      const origin = objects[homeId] && positionOf(objects[homeId])
      if (galaxy && home && origin) {
        // Level 2's two candidate stars share the broad rightward signal bearing.
        // Select by geometry, rather than disclosing the actual owner.
        const candidates = Object.entries(objects).filter(([id, object]) => id !== homeId && object.type === 'NATURAL').map(([id, object]) => ({ id, point: positionOf(object) })).filter(({ point }) => point && point.x > origin.x && point.y >= origin.y && Math.atan2(point.y - origin.y, point.x - origin.x) < .6).sort((a, b) => (b.point?.x ?? 0) - (a.point?.x ?? 0)).slice(0, 2)
        const targets = candidates.flatMap(({ id }) => {
          const bounds = galaxy.getObjectTutorialBounds(id)
          return bounds ? [{ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }] : []
        })
        setGeometry({ home: { x: home.left + home.width / 2, y: home.top + home.height / 2 }, targets })
      }
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [renderer, objects, homeId])
  const cone = geometry && geometry.targets.length > 0 ? (() => {
    const angles = geometry.targets.map(target => Math.atan2(target.y - geometry.home.y, target.x - geometry.home.x))
    const distance = Math.max(...geometry.targets.map(target => Math.hypot(target.x - geometry.home.x, target.y - geometry.home.y))) + 65
    const padding = Math.PI / 15
    return [Math.min(...angles) - padding, Math.max(...angles) + padding].map(angle => ({ x: geometry.home.x + distance * Math.cos(angle), y: geometry.home.y + distance * Math.sin(angle) }))
  })() : []
  return <>
    {geometry && <svg className="tutorial-pointer radio-bearing-pointer" aria-hidden="true">
      {cone.map((edge, index) => <line key={index} x1={geometry.home.x} y1={geometry.home.y} x2={edge.x} y2={edge.y} pathLength="100" className="radio-bearing-line" />)}
      {geometry.targets.map((target, index) => <g key={index}>
        <circle cx={target.x} cy={target.y} r="25" className="radio-bearing-circle" />
      </g>)}
    </svg>}
    <section className="tutorial-guide" role="dialog"><p>You can see the possible sources of those radio waves, which might mean the enemy is in one of those stars.</p><div><button type="button" disabled={saving} onClick={onNext}>NEXT ›</button></div></section>
  </>
}

function OpeningBriefingGuide({ message, step, total, saving, onBack, onNext }: { message: string; step: number; total: number; saving: boolean; onBack: () => void; onNext: () => void }) {
  return <section className="tutorial-guide opening-briefing-guide" role="dialog" aria-modal="true" aria-label="Mission briefing">
    <p>{message}</p>
    <div>
      {step > 0 && <button type="button" onClick={onBack}>‹ BACK</button>}
      <button type="button" onClick={onNext}>{saving ? 'STARTING…' : step + 1 >= total ? 'BEGIN ›' : 'NEXT ›'}</button>
    </div>
  </section>
}

function CombatTutorialGuide({ step, saving, onNext }: { step: number; saving: boolean; onNext: () => void }) {
  const message = [
    'LET’S TRANSFER ORBIT. PRESS T OR CLICK ORBIT TRANSFER TO ENTER TRANSFER MODE.',
    'NOW SELECT THE SHIP YOU WOULD LIKE TO MOVE. THIS IS YOUR SHIP. POINT AT IT AND CLICK OR PRESS ENTER.',
    'NOW SELECT THE STAR YOU WANT TO VISIT. LET’S VISIT THIS SUSPECT STAR. CLICK IT OR PRESS ENTER WHILE IT IS HIGHLIGHTED.',
    'DRAG THE DOTTED CIRCLE TO ADJUST YOUR NEW ORBIT. CLICK SEND TRANSFER OR PRESS ENTER TO CONFIRM.',
    '',
    'YOU GOT IT! IT IS THE ENEMY STAR. WE CAN SEE ITS STATUS.',
    'OH NO, THEY ARE SHOOTING AT OUR STAR. A SHIP IS LESS RESILIENT THAN A STAR — SHOOT IT DOWN. YOU GOT THIS. BEST OF LUCK.',
  ][step] ?? ''
  const button = step === 5 ? 'NEXT ›' : 'FINISH ›'
  return <section className="tutorial-guide" role="dialog"><p>{message}</p>{step >= 5 && <div><button type="button" onClick={onNext}>{saving ? 'SAVING…' : button}</button></div>}</section>
}

function TutorialGuide({ step, revealed, saving, onBack, onNext }: { step: number; revealed: boolean; saving: boolean; onBack: () => void; onNext: () => void }) {
  const messages = [
    'WELCOME TO THE DARK FOREST UNIVERSE.',
    'YOU LOSE IF YOUR STAR LOSES LIFE OR ALL YOUR SHIPS ARE DESTROYED.',
    'THIS IS YOUR HOME STAR.',
    'AND THIS IS A SHIP OWNED BY YOU.',
    'THESE ARE YOUR RADARS. TO SEE AN ENEMY STAR OR SHIP, IT MUST BE INSIDE YOUR RADAR.',
    'WE CAN WAIT AND SEE IF WE CAN DETECT AN ENEMY.',
  ]
  const message = messages[step] ?? ''
  if (!revealed) return <section className="tutorial-guide tutorial-wait" role="status" aria-live="polite"><span>…</span></section>
  return <section className="tutorial-guide" role="dialog" aria-modal="true" aria-label="Tutorial guidance">
    <p>{message}</p>
    <div>
      {step > 0 && <button type="button" onClick={onBack}>‹ BACK</button>}
      <button type="button" onClick={onNext}>{saving ? 'SAVING…' : step === 5 ? 'BEGIN ›' : 'NEXT ›'}</button>
    </div>
  </section>
}

function EnemyContactGuide({ step, saving, onBack, onNext }: { step: number; saving: boolean; onBack: () => void; onNext: () => void }) {
  const message = step === 0
    ? 'THIS IS AN ENEMY SHIP. IT JUST CAME UNDER YOUR RADAR. YOU CAN ALSO SEE ITS PATH WHEN IT COMES UNDER YOUR RADAR.'
    : 'ITS CURVE SUGGESTS THIS IS ITS HOME STAR — THE SYSTEM IT MAY BE COMING FROM.'
  return <section className="tutorial-guide enemy-contact-guide" role="dialog" aria-modal="true" aria-label="Enemy contact guidance">
    <p>{message}</p>
    <div>
      {step > 0 && <button type="button" onClick={onBack}>‹ BACK</button>}
      <button type="button" onClick={onNext}>{saving ? 'SAVING…' : step === 1 ? 'CONTINUE ›' : 'NEXT ›'}</button>
    </div>
  </section>
}

function TutorialPointer({ pointer }: { pointer: { left: number; top: number; width: number; height: number; shape: 'circle' | 'rectangle'; tone: 'green' | 'red' } }) {
  const { shape, tone, ...style } = pointer
  return <div className={`tutorial-pointer ${shape} ${tone}`} aria-hidden="true" style={style} />
}

function TerminalOverlay({ tone, reason, actions }: { tone: 'won' | 'lost'; reason: string; actions?: ReactNode }) {
  return <section className={`terminal-overlay ${tone}`} role="status" aria-live="assertive">
    <div><strong>{tone === 'won' ? 'YOU WON' : 'YOU LOST'}</strong><span>{reason}</span>{actions}</div>
  </section>
}


function defeatState(player: string, objects: Record<string, UniverseObject>) {
  const owned = Object.values(objects).filter((object) => object.owner === player)
  const stars = owned.filter((object) => object.type === 'NATURAL')
  const ships = owned.filter((object) => object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE')
  const starsDestroyed = stars.length > 0 && stars.every((star) => (star.life ?? 1) <= 0)
  const shipsDestroyed = ships.length === 0 || ships.reduce((total, ship) => total + Math.max(0, ship.life ?? 1), 0) <= 0
  const reasons = [
    ...(starsDestroyed ? ['ASSIGNED STAR DESTROYED.'] : []),
    ...(shipsDestroyed ? ['NO SHIPS REMAIN.'] : []),
  ]
  return { defeated: starsDestroyed || shipsDestroyed, reasons }
}

function formatHitDifference(diagnostics: {
  client_hit_time?: number
  client_distance?: number
  flask_evaluated_at?: number
  flask_distance?: number
  hit_radius?: number
}) {
  const client = typeof diagnostics.client_distance === 'number' ? diagnostics.client_distance.toFixed(1) : '?'
  const flask = typeof diagnostics.flask_distance === 'number' ? diagnostics.flask_distance.toFixed(1) : 'unavailable'
  const radius = typeof diagnostics.hit_radius === 'number' ? diagnostics.hit_radius.toFixed(1) : '?'
  const clientTime = typeof diagnostics.client_hit_time === 'number' ? diagnostics.client_hit_time.toFixed(2) : '?'
  const flaskTime = typeof diagnostics.flask_evaluated_at === 'number' ? diagnostics.flask_evaluated_at.toFixed(2) : '?'
  return `HIT DESYNC · CLIENT d=${client} t=${clientTime} · FLASK d=${flask} / r=${radius} t=${flaskTime}`
}

function StatusBar({ label, value }: { label: string; value: number }) {
  const percent = Math.max(0, Math.min(100, value))
  return <label className="status-bar"><span>{label}</span><i><b style={{ width: `${percent}%` }} /></i><output>{Math.round(percent)}%</output></label>
}

function ShipCount({ ships }: { ships: [string, UniverseObject][] }) {
  const remaining = ships.filter(([, ship]) => (ship.life ?? 1) > 0).length
  return <span className="ship-count">SHIPS <b>{remaining} / {ships.length}</b></span>
}

function lifePercent(object: UniverseObject) {
  if (typeof object.life !== 'number') return 100
  const max = typeof object.max_life === 'number' && object.max_life > 0
    ? object.max_life
    : object.type === 'NATURAL' ? 1000 : object.type === 'ARTIFICIAL' ? 200 : object.life
  return max > 0 ? object.life / max * 100 : 0
}

function shortId(id: string) {
  return id.length > 18 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id
}

function positionOf(object: UniverseObject) {
  const x = object.location?.x ?? object.position?.x ?? object.x
  const y = object.location?.y ?? object.position?.y ?? object.y
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : null
}

function gunRange(value: unknown) {
  const range = typeof value === 'number' ? value : Number(import.meta.env.VITE_PROJECTILE_RANGE ?? 400)
  return Number.isFinite(range) && range > 0 ? range : 400
}

function fleetGuns(objects: Record<string, UniverseObject>, owner: string | null) {
  if (!owner) return []
  return Object.entries(objects).flatMap(([objectId, object]) => {
    if (object.owner !== owner || object.type !== 'ARTIFICIAL' || object.sub_type === 'PROJECTILE' || (object.life ?? 1) <= 0) return []
    return Object.entries(object.objects ?? {}).filter(([, gun]) => gun.type === 'GUN').map(([gunId, gun]) => ({ objectId, object, gunId, range: gunRange(gun.range) }))
  })
}

function darkForestDetectedObjectIds(
  objects: Record<string, UniverseObject>,
  playerId: string | null,
  simulationTime: number,
  darkForest: boolean,
) {
  const entries = Object.entries(objects)
  if (!darkForest || !playerId) return new Set(entries.map(([id]) => id))
  const predicted = predictPositions(objects, simulationTime)
  const positionFor = (id: string, object: UniverseObject) => predicted.get(id) ?? positionOf(object)
  const radars = entries.flatMap(([id, object]) => {
    if (object.owner !== playerId) return []
    const position = positionFor(id, object)
    if (!position) return []
    return Object.values(object.objects ?? {})
      .filter((attached) => attached.type === 'RADAR' && typeof attached.radius === 'number' && attached.radius > 0)
      .map((attached) => ({ position, radius: attached.radius! }))
  })
  const detected = new Set<string>()
  for (const [id, object] of entries) {
    if (object.owner === playerId || (object.source_objectid && objects[object.source_objectid]?.owner === playerId)) {
      detected.add(id)
      continue
    }
    const position = positionFor(id, object)
    if (position && radars.some((radar) => Math.hypot(position.x - radar.position.x, position.y - radar.position.y) <= radar.radius)) detected.add(id)
  }
  return detected
}

function estimatedUniverseTime(universe: RootState['universe']['universe'], _clockPulse: number) {
  const base = universe?.time ?? 0
  const anchor = universe?.time_updated_at_ms
  if (universe?.active !== true || typeof anchor !== 'number' || !Number.isFinite(anchor)) return base
  return base + Math.max(0, (Date.now() - anchor) / 1000)
}

function suggestRadius(source: UniverseObject, target: UniverseObject, targetId: string, objects: Record<string, UniverseObject>, time: number, sourceId: string | null) {
  const sourcePosition = (sourceId ? predictPositions(objects, time).get(sourceId) : undefined) ?? positionOf(source)
  const targetPosition = positionOf(target)
  if (!sourcePosition || !targetPosition) return 100
  const distance = Math.hypot(sourcePosition.x - targetPosition.x, sourcePosition.y - targetPosition.y)
  const preferred = distinctTransferRadius(Math.max(150, distance * 0.2), source, targetId)
  const blocked: [number, number][] = []
  for (const [id, object] of Object.entries(objects)) {
    const clearance = Math.max(2, source.border_radius ?? 0, source.hit_radius ?? 0, object.border_radius ?? 0, object.hit_radius ?? 0) + 10
    if (object.type === 'NATURAL') {
      const p = positionOf(object)
      if (p) {
        const d = Math.hypot(p.x - targetPosition.x, p.y - targetPosition.y)
        blocked.push([Math.max(0, d - clearance), d + clearance])
      }
    }
    if (object.type !== 'ARTIFICIAL' || object.sub_type === 'PROJECTILE' || (object.life ?? 1) <= 0) continue
    for (const curve of curveList(object.curves)) {
      if (curve.motion_type !== 'ORBIT' || curve.eccentricity !== 0 || !curve.focus1 || typeof curve.major_axis !== 'number' || (curve.valid_till !== undefined && curve.valid_till !== -1 && curve.valid_till <= time)) continue
      if (curve.active === false && curve.valid_from === undefined) continue
      const focus = positionOf(objects[curve.focus1] ?? {})
      if (!focus) continue
      const d = Math.hypot(focus.x - targetPosition.x, focus.y - targetPosition.y)
      if (id === sourceId && curve.focus1 !== targetId) continue
      blocked.push([Math.max(0, Math.abs(d - curve.major_axis) - clearance), d + curve.major_axis + clearance])
    }
  }
  // The forbidden intervals contain every radius that intersects a known
  // circular orbit or passes within a star's clearance. Pick the closest
  // available radius on either side of the preferred value.
  const candidates = [Math.max(20, preferred), 20, ...blocked.flatMap(([low, high]) => [Math.floor(low - 1), Math.ceil(high + 1)])]
    .filter(radius => radius >= 20 && blocked.every(([low, high]) => radius < low || radius > high))
  return candidates.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))[0] ?? preferred
}

function distinctTransferRadius(radius: number, ship: UniverseObject | undefined, targetId: string | null) {
  if (!ship || !targetId) return radius
  const currentOrbit = curveList(ship.curves).find((curve) => curve.focus1 === targetId && curve.active !== false)
  const existingRadius = currentOrbit?.major_axis
  if (typeof existingRadius !== 'number' || Math.abs(radius - existingRadius) > Math.max(2, existingRadius * 0.02)) return radius
  return existingRadius + Math.max(10, existingRadius * 0.2)
}

function curveList(curves: UniverseObject['curves']) {
  return Array.isArray(curves)
    ? curves.filter((curve): curve is NonNullable<typeof curve> => Boolean(curve))
    : Object.values(curves ?? {}).filter((curve): curve is NonNullable<typeof curve> => Boolean(curve))
}
