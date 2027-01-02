import { useEffect } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { subscribeToUniverse } from './firebase/listener'
import type { AppDispatch, RootState } from './store'
import { GalaxyView } from './components/GalaxyView'
import { MusicPlayer } from './components/MusicPlayer'
import { IntroPage } from './components/IntroPage'
import { LoginPage } from './components/LoginPage'
import { UniversePage } from './components/UniversePage'
import { CreateUniversePage } from './components/CreateUniversePage'
import { DarkForestIntroPage } from './components/DarkForestIntroPage'
import { currentUniverseId } from './firebase/listener'
import { cachedAuthToken, cachedPlayerId } from './session'
import { LevelOneInvitePage } from './components/LevelOneInvitePage'
import { UniverseInvitePage } from './components/UniverseInvitePage'
import { EffectsPlayground } from './components/EffectsPlayground'
import { AssetPlayground } from './components/AssetPlayground'

export default function App() {
  const dispatch = useDispatch<AppDispatch>()
  const universe = useSelector((state: RootState) => state.universe.universe)
  const isIntro = window.location.pathname === '/' || window.location.pathname === '/intro'
  const isPlayground = window.location.pathname === '/dev/playground'
  const isAssetPlayground = window.location.pathname === '/dev/playasset'
  const isLogin = window.location.pathname === '/intro/login'
  const isDarkForestIntro = window.location.pathname === '/intro/darkforest'
  const isUniverseSelection = window.location.pathname === '/intro/universe'
  const isUniverseCreation = window.location.pathname === '/intro/universe/new'
  const isLevelOneInvite = window.location.pathname === '/invite/level1'
  const invitedUniverseId = /^\/invite\/universe\/([^/]+)$/.exec(window.location.pathname)?.[1]
  const isUniverseInvite = Boolean(invitedUniverseId)
  const isGame = !isPlayground && !isAssetPlayground && !isIntro && !isLogin && !isDarkForestIntro && !isUniverseSelection && !isUniverseCreation && !isLevelOneInvite && !isUniverseInvite
  useEffect(() => {
    if (!isGame) return
    return subscribeToUniverse(dispatch)
  }, [dispatch, isGame])
  useEffect(() => {
    if (!isGame) return
    const username = cachedPlayerId()
    if (!username) return
    const universeId = currentUniverseId()
    const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
    const heartbeat = () => {
      void fetch(`${apiUrl}/auth/universe/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, universe_id: universeId }),
      }).catch(() => undefined)
    }
    heartbeat()
    const timer = window.setInterval(heartbeat, 20_000)
    return () => window.clearInterval(timer)
  }, [isGame])
  useEffect(() => {
    if (!isGame || universe?.career !== true || universe.active !== true) return
    const username = cachedPlayerId()
    const authToken = cachedAuthToken()
    if (!username || !authToken) return
    const universeId = currentUniverseId()
    const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
    let requestInFlight = false
    let stopped = false
    let currentController: AbortController | null = null

    const requestAgentTick = async () => {
      // Never queue agent ticks behind a slow deployed request. The next
      // interval will try again after the current request has completed.
      if (requestInFlight || stopped) return
      requestInFlight = true
      const controller = new AbortController()
      currentController = controller
      const timeout = window.setTimeout(() => controller.abort(), 5_000)
      try {
        await fetch(`${apiUrl}/universes/${encodeURIComponent(universeId)}/agent-tick`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: '{}',
          signal: controller.signal,
        })
      } catch {
        // Firebase state remains authoritative; a later tick safely retries.
      } finally {
        window.clearTimeout(timeout)
        if (currentController === controller) currentController = null
        requestInFlight = false
      }
    }

    void requestAgentTick()
    const timer = window.setInterval(() => void requestAgentTick(), universe.career_level === 3 ? 1000 / 3 : 1_000)
    return () => {
      stopped = true
      currentController?.abort()
      window.clearInterval(timer)
    }
  }, [isGame, universe?.active, universe?.career, universe?.career_level])
  if (isPlayground) return import.meta.env.DEV ? <EffectsPlayground /> : <IntroPage />
  if (isAssetPlayground) return import.meta.env.DEV ? <AssetPlayground /> : <IntroPage />
  if (isIntro) return <IntroPage />
  if (isDarkForestIntro) return <DarkForestIntroPage />
  if (isLogin) return <LoginPage />
  if (isUniverseSelection) return <UniversePage />
  if (isUniverseCreation) return <CreateUniversePage />
  if (isLevelOneInvite) return <LevelOneInvitePage />
  if (invitedUniverseId) return <UniverseInvitePage universeId={decodeURIComponent(invitedUniverseId)} />
  return <GalaxyView musicControl={universe ? <MusicPlayer trackId={universe.career === true && universe.career_level === 1 ? (universe.career_state?.combat_tutorial_step ?? 0) >= 7 ? 'combat' : 'chase' : 'ambient'} /> : null} />
}
