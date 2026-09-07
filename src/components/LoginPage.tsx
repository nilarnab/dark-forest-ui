import { FormEvent, useEffect, useState } from 'react'
import { playUiClick } from '../audio/sfx'
import { cacheAuthToken, cacheUsername, cachedCareerGuestUserId, cachedUsername } from '../session'

function goTo(path: string) {
  window.location.assign(path)
}

export function LoginPage({ embedded = false, onBack, onAuthenticated }: { embedded?: boolean; onBack?: () => void; onAuthenticated?: () => void | Promise<void> }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!cachedUsername()) return
    void completeAuthentication()
  }, [onAuthenticated])

  async function completeAuthentication() {
    try {
      if (onAuthenticated) await onAuthenticated()
      else goTo('/intro/universe')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not save career progress.')
      setSubmitting(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    playUiClick()
    setSubmitting(true)
    setStatus('AUTHENTICATING…')
    try {
      const apiUrl = import.meta.env.VITE_SIMULATION_API_URL ?? 'http://localhost:5000'
      const response = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, guest_user_id: cachedCareerGuestUserId() }),
      })
      const body = await response.json() as { ok?: boolean; error?: string; username?: string; auth_token?: string; action?: 'login' | 'signup' }
      if (!response.ok || !body.ok || !body.username) throw new Error(body.error ?? 'Authentication failed.')
      cacheUsername(body.username)
      if (body.auth_token) cacheAuthToken(body.auth_token)
      setStatus(body.action === 'signup' ? 'ACCOUNT CREATED · ENTERING ARCADE…' : 'LOGIN ACCEPTED · ENTERING ARCADE…')
      window.setTimeout(() => {
        void completeAuthentication()
      }, 350)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Authentication failed.')
      setSubmitting(false)
    }
  }

  const form = (
    <form className="intro-panel login-panel" onSubmit={submit}>
        {onBack && <button className="intro-back" type="button" onClick={() => { playUiClick(); onBack() }}>← BACK</button>}
        <span className="intro-kicker">ARCADE 1 V 1</span>
        <h1>IDENTIFY YOURSELF</h1>
        <p className="login-signup-assurance">If you are a new user, just put any username and password and we will sign you up automatically.</p>
        <label>
          USERNAME
          <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required />
        </label>
        <label>
          PASSWORD
          <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
        </label>
        <button className="intro-mode" type="submit" disabled={submitting}>{submitting ? 'PLEASE WAIT…' : 'CONTINUE'}</button>
        {status && <output className="login-status">{status}</output>}
    </form>
  )
  return embedded ? form : <main className="intro-page">{form}</main>
}
