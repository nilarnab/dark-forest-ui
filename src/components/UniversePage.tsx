import { useEffect, useState } from 'react'
import { get, ref } from 'firebase/database'
import { playUiClick } from '../audio/sfx'
import { firebaseDatabase } from '../firebase/listener'
import { cachedAuthToken, cachedUsername } from '../session'
import { enterUniverse } from '../universeAccess'

type LookupState = 'idle' | 'checking' | 'available' | 'missing' | 'error'
const DEFAULT_ARCADE_UNIVERSE_ID = '3326'

function goTo(path: string) {
  window.location.assign(path)
}

function universeList(value: unknown): string[] {
  if (Array.isArray(value)) return []
  if (!value || typeof value !== 'object') return []
  // Membership keys are universe IDs. Prefer an explicit joined/updated time
  // when available, while still supporting the existing key-only records.
  return Object.entries(value as Record<string, unknown>)
    .sort(([, left], [, right]) => {
      const leftTime = typeof left === 'object' && left !== null && typeof (left as Record<string, unknown>).joined_at === 'number' ? (left as Record<string, number>).joined_at : 0
      const rightTime = typeof right === 'object' && right !== null && typeof (right as Record<string, unknown>).joined_at === 'number' ? (right as Record<string, number>).joined_at : 0
      return rightTime - leftTime
    })
    .map(([id]) => id)
}

function careerUniverseFromMemberships(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const career = Object.entries(value as Record<string, unknown>).find(([, membership]) =>
    typeof membership === 'object' && membership !== null && (membership as Record<string, unknown>).universe_type === 'CAREER',
  )
  return career?.[0] ?? null
}

export function UniversePage({ embedded = false, onBack, onCreateNew }: { embedded?: boolean; onBack?: () => void; onCreateNew?: () => void }) {
  const username = cachedUsername()
  const [universeId, setUniverseId] = useState('')
  const [lookup, setLookup] = useState<LookupState>('idle')
  const [universes, setUniverses] = useState<string[]>([])
  const [careerUniverseId, setCareerUniverseId] = useState<string | null>(null)
  const [careerLevel, setCareerLevel] = useState<number | null>(null)
  const [careerLoadFailed, setCareerLoadFailed] = useState(false)
  const [careerRetry, setCareerRetry] = useState(0)
  const [careerLevelComplete, setCareerLevelComplete] = useState(false)
  const [levelTwoStatus, setLevelTwoStatus] = useState<string | null>(null)

  useEffect(() => {
    if (!username) {
      if (onBack) onBack()
      else goTo('/intro/login')
    }
  }, [username, onBack])

  useEffect(() => {
    if (!username) return
    let live = true
    let running = false
    setCareerLoadFailed(false)
    const typedUniverseId = universeId.trim()
    setLookup(typedUniverseId ? 'checking' : 'idle')
    const check = async () => {
      if (running) return
      running = true
      try {
        const database = firebaseDatabase()
        const [membershipsResult, careerPointerResult, universeResult] = await Promise.allSettled([
          // Read the narrow paths used by this screen. Some Firebase rules
          // permit a member to read its membership child but not the complete
          // user record (which contains the password hash).
          get(ref(database, `users/${username}/universe_memberships`)),
          get(ref(database, `users/${username}/career_universe`)),
          typedUniverseId ? get(ref(database, `universes/${typedUniverseId}`)) : Promise.resolve(null),
        ])
        if (!live) return
        if (membershipsResult.status !== 'fulfilled') throw membershipsResult.reason
        const memberships = membershipsResult.value.val()
        // Older Firebase rules can allow universe_memberships while denying
        // the newer career_universe pointer. The picker must still work.
        const careerPointer = careerPointerResult.status === 'fulfilled' ? careerPointerResult.value.val() : null
        if (careerPointerResult.status === 'rejected') console.warn('[Firebase] Could not read career pointer; falling back to memberships.', careerPointerResult.reason)
        const careerId = typeof careerPointer === 'string'
          ? careerPointer
          : careerUniverseFromMemberships(memberships)
        const [careerStateResult, careerLevelResult] = careerId
          ? await Promise.allSettled([get(ref(database, `universes/${careerId}/career_state`)), get(ref(database, `universes/${careerId}/career_level`))])
          : [null, null]
        if (careerStateResult?.status === 'rejected') throw careerStateResult.reason
        if (careerLevelResult?.status === 'rejected') throw careerLevelResult.reason
        const careerState = careerStateResult?.status === 'fulfilled' ? careerStateResult.value.val() : null
        setCareerUniverseId(careerId)
        const currentLevel = careerLevelResult?.status === 'fulfilled' ? Number(careerLevelResult.value.val()) || 0 : 0
        const completed = careerState?.level_completed === true
        const careerIds = Object.entries(memberships ?? {}).filter(([, membership]) => (membership as { universe_type?: string } | null)?.universe_type === 'CAREER').map(([id]) => id)
        const savedLevels = await Promise.all(careerIds.filter((id) => id !== careerId).map(async (id) => {
          const snapshot = await get(ref(database, `universes/${id}`))
          const saved = snapshot.val()
          return saved?.career_owner === username && saved?.career_state?.level_completed === true ? Number(saved.career_level) || 0 : 0
        }))
        if (!live) return
        const highest = Math.max(0, currentLevel - (completed ? 0 : 1), ...savedLevels)
        setCareerLevel(highest)
        setCareerLoadFailed(false)
        setCareerLevelComplete(true)
        setUniverses([...new Set([DEFAULT_ARCADE_UNIVERSE_ID, ...universeList(memberships).filter((id) => id !== careerId && !careerIds.includes(id))])])
        if (universeResult.status === 'rejected') throw universeResult.reason
        setLookup(typedUniverseId ? (universeResult.value?.exists() ? 'available' : 'missing') : 'idle')
      } catch (error) {
        console.error('[Firebase] Could not load universe hub data:', error)
        if (live) { setLookup('error'); setCareerLoadFailed(true) }
      } finally {
        running = false
      }
    }
    void check()
    if (!typedUniverseId) return () => { live = false }
    const timer = window.setInterval(() => void check(), 800)
    return () => { live = false; window.clearInterval(timer) }
  }, [universeId, username, careerRetry])

  async function enter(id: string) {
    playUiClick()
    setLookup('checking')
    try {
      await enterUniverse(id)
      goTo(`/game?universe=${encodeURIComponent(id)}`)
    } catch {
      setLookup('error')
    }
  }

  async function enterCareerLevel(level: number) {
    const token = cachedAuthToken()
    if (!token) { setLevelTwoStatus(`PLEASE LOG IN AGAIN TO AUTHORIZE LEVEL ${level}.`); return }
    setLevelTwoStatus(`OPENING LEVEL ${level}…`)
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/auth/career/invite/level${level}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reset: true }),
      })
      const body = await response.json() as { ok?: boolean; universe_id?: string; error?: string }
      if (!response.ok || !body.ok || !body.universe_id) throw new Error(body.error ?? `Could not open Level ${level}.`)
      await enter(body.universe_id)
    } catch (error) {
      setLevelTwoStatus(error instanceof Error ? error.message : `Could not open Level ${level}.`)
    }
  }

  if (!username) return null
  const completedCareerLevel = careerLevel === null ? 0 : Math.max(0, careerLevel - (careerLevelComplete ? 0 : 1))
  const nextCareerLevel = completedCareerLevel + 1
  const universeContent = (
    <section className="intro-panel universe-panel" aria-labelledby="universe-title">
        {onBack && <button className="intro-back" type="button" onClick={() => { playUiClick(); onBack() }}>← BACK</button>}
        <span className="intro-kicker">ARCADE 1 V 1 · {username.toUpperCase()}</span>
        <div className="saved-universes">
          <span>YOUR UNIVERSES</span>
          {universes.length === 0 ? <small>NO SAVED UNIVERSES</small> : universes.slice(0, 5).map((id) => (
            <button key={id} className="intro-mode" type="button" onClick={() => void enter(id)}>{id}</button>
          ))}
        </div>
        <label>
          WANT A DIFFERENT UNIVERSE ID?
          <input value={universeId} onChange={(event) => setUniverseId(event.target.value)} placeholder="ENTER UNIVERSE ID" />
        </label>
        <output className={`universe-status ${lookup}`}>
          {lookup === 'idle' && 'ENTER A UNIVERSE ID'}
          {lookup === 'checking' && 'CHECKING…'}
          {lookup === 'available' && 'UNIVERSE AVAILABLE'}
          {lookup === 'missing' && 'UNIVERSE NOT FOUND'}
          {lookup === 'error' && 'FIREBASE LOOKUP FAILED'}
        </output>
        {lookup === 'available' && <button className="intro-mode" type="button" onClick={() => void enter(universeId.trim())}>ENTER UNIVERSE</button>}
        <button className="intro-mode create-universe" type="button" onClick={() => { playUiClick(); if (onCreateNew) onCreateNew(); else goTo('/intro/universe/new') }}>
          CREATE NEW UNIVERSE
        </button>
    </section>
  )
  const careerContent = <section className="intro-panel career-panel" aria-label="Career progress">
    <span className="intro-kicker">DARK FOREST · CAREER</span>
    <h1>CAREER</h1>
    {careerLevel === null ? careerLoadFailed ? <><small role="alert">Could not load career progress.</small><button className="intro-mode" type="button" onClick={() => setCareerRetry(value => value + 1)}>RETRY</button></> : <div className="career-loading" role="status" aria-label="Loading career progress">
      {[0, 1, 2].map(index => <div key={index} className="career-loading-row"><i /><i /></div>)}
      <small>LOADING CAREER SIGNAL…</small>
    </div> : <>
    {Array.from({ length: completedCareerLevel }, (_, index) => (
      <div key={index + 1} className="career-level complete"><span>LEVEL {index + 1}</span><strong>COMPLETE</strong>{index < 4 && <button className="career-replay" type="button" onClick={() => { playUiClick(); if (index === 0) goTo('/invite/level1?reset=1'); else void enterCareerLevel(index + 1) }}>REPLAY ›</button>}</div>
    ))}
    {nextCareerLevel === 1 && <button className="intro-mode career-next glowing" type="button" onClick={() => { playUiClick(); goTo(careerUniverseId ? '/invite/level1?reset=1' : '/invite/level1') }}>LEVEL 1 · READY · JOIN</button>}
    {nextCareerLevel >= 2 && nextCareerLevel <= 4 && <button className="intro-mode career-next glowing" type="button" onClick={() => void enterCareerLevel(nextCareerLevel)}>LEVEL {nextCareerLevel} · READY · JOIN</button>}
    {nextCareerLevel > 4 && <button className="intro-mode career-next" type="button" disabled>LEVEL {nextCareerLevel} · COMING SOON</button>}
    <small>{levelTwoStatus ?? (nextCareerLevel > 4 ? 'More career signals are being prepared.' : `Level ${nextCareerLevel} is your next career signal.`)}</small>
    </>}
  </section>
  const content = <div className="universe-hub">{universeContent}{careerContent}</div>
  return embedded ? content : <main className="intro-page">{content}</main>
}
