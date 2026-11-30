import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Brand } from '../components/layout/SidebarNavigation'
import { ApiError, apiRequest } from '../lib/api'
import { useAuth } from './auth-context'

const inputClass = 'mt-2 min-h-11 w-full rounded-xl border border-edge bg-white px-3 disabled:bg-canvas'
const buttonClass = 'min-h-11 w-full rounded-xl bg-accent px-4 font-semibold text-white hover:bg-[#194e3b] disabled:cursor-not-allowed disabled:opacity-60'
const emailPattern = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/
const requestTimeout = 15000

function Field({ id, label, error, ...props }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">{label}</label>
      <input id={id} name={id} className={inputClass} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} {...props} />
      {error && <p id={`${id}-error`} className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  )
}

export function RegisterPage() {
  const { isAuthenticated } = useAuth()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [code, setCode] = useState('')
  const [proof, setProof] = useState(null)
  const [step, setStep] = useState('details')
  const [errors, setErrors] = useState({})
  const [message, setMessage] = useState('')
  const [formError, setFormError] = useState('')
  const [pending, setPending] = useState('')
  const [cooldowns, setCooldowns] = useState({})
  const [now, setNow] = useState(() => Date.now())
  const request = useRef(null)
  const heading = useRef(null)
  const normalizedEmail = email.trim().toLowerCase()
  const cooldownUntil = cooldowns[normalizedEmail] ?? 0
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000))

  useEffect(() => {
    document.title = 'Create account | Recall'
    return () => {
      const active = request.current
      request.current = null
      clearTimeout(active?.timeout)
      active?.controller.abort()
    }
  }, [])

  useEffect(() => {
    heading.current?.focus()
  }, [step])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!proof) return undefined
    const timer = setTimeout(() => {
      if (request.current?.action === 'register') return
      setProof(null)
      setCode('')
      setMessage('')
      setStep('verify')
      setFormError('Your verification expired. Request a new code to continue.')
    }, Math.max(0, proof.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [proof])

  if (isAuthenticated) return <Navigate to="/dashboard" replace />

  function resetVerification() {
    clearTimeout(request.current?.timeout)
    request.current?.controller.abort()
    request.current = null
    setProof(null)
    setCode('')
    setStep('details')
    setErrors({})
    setFormError('')
    setMessage('')
  }

  function validateDetails() {
    const next = {}
    if (name.trim().length < 2 || name.trim().length > 80) next.name = 'Enter a name between 2 and 80 characters.'
    if (!normalizedEmail) next.email = 'Enter your email address.'
    else if (normalizedEmail.length > 254 || !emailPattern.test(normalizedEmail)) next.email = 'Enter a valid email address of no more than 254 characters.'
    if (password.length < 12) next.password = 'Use at least 12 characters.'
    else if (new TextEncoder().encode(password).length > 72) next.password = 'Use no more than 72 UTF-8 bytes.'
    if (!confirmPassword || password !== confirmPassword) next.confirmPassword = 'Passwords must match.'
    setErrors(next)
    if (Object.keys(next).length) {
      setFormError('Please check the highlighted fields.')
      document.getElementById(Object.keys(next)[0])?.focus()
    }
    return Object.keys(next).length === 0
  }

  async function runRequest(action, endpoint, body, onSuccess) {
    if (request.current) return
    const controller = new AbortController()
    const active = { controller, action, timeout: null }
    request.current = active
    let timedOut = false
    let timeout
    setPending(action)
    setFormError('')
    setErrors({})
    try {
      const response = await Promise.race([
        apiRequest(endpoint, { method: 'POST', body, signal: controller.signal }),
        new Promise((resolve, reject) => {
          timeout = setTimeout(() => {
            timedOut = true
            controller.abort()
            reject(new Error('Request timed out'))
          }, requestTimeout)
          active.timeout = timeout
        }),
      ])
      if (request.current === active && !controller.signal.aborted) onSuccess(response)
    } catch (error) {
      if (request.current !== active || (controller.signal.aborted && !timedOut)) return
      if (timedOut) {
        if (action === 'send') {
          setCooldowns((previous) => ({ ...previous, [body.email]: Date.now() + 60000 }))
          setNow(Date.now())
          setStep('verify')
          setFormError('Delivery could not be confirmed. Check your inbox before requesting another code.')
        } else if (action === 'verify') {
          setCode('')
          setFormError('Verification could not be confirmed. Request another code when the resend option is available.')
        } else {
          setProof(null)
          setMessage('')
          setStep('recovery')
          setFormError('Account creation could not be confirmed. Try logging in. If your account was not created, request a new code to restart verification.')
        }
        return
      }
      if (action === 'register' && proof && Date.now() >= proof.expiresAt) {
        setProof(null)
        setCode('')
        setMessage('')
        setStep('verify')
        setFormError('Your verification expired. Request a new code to continue.')
        return
      }
      if (action === 'send' && error instanceof ApiError && error.status === 400) {
        setCooldowns((previous) => ({ ...previous, [body.email]: 0 }))
      }
      if (error instanceof ApiError && error.status === 400 && Array.isArray(error.errors)) {
        const next = {}
        for (const detail of error.errors) {
          if (detail && ['name', 'email', 'password', 'code'].includes(detail.field) && typeof detail.message === 'string') {
            next[detail.field] = detail.message
          }
        }
        setErrors(next)
        if (step !== 'details' && (next.name || next.email || next.password)) {
          setProof(null)
          setCode('')
          setMessage('')
          setStep('details')
        }
        setFormError(Object.keys(next).length ? 'Please check the highlighted fields.' : 'Please check your details and try again.')
      } else if (error instanceof ApiError && error.status === 400) {
        setFormError(action === 'verify' ? 'Invalid or expired verification code. Please try again or request a new code.' : error.message)
        if (action === 'register') {
          setMessage('')
          setStep('recovery')
        }
      } else if (error instanceof ApiError && error.status === 429) {
        setFormError(error.message)
      } else if (error instanceof ApiError && error.status === null) {
        if (action === 'register') {
          setProof(null)
          setMessage('')
          setStep('recovery')
          setFormError('Account creation could not be confirmed. Try logging in. If your account was not created, request a new code to restart verification.')
        } else if (action === 'verify') {
          setFormError('Verification could not be confirmed. Request another code when the resend option is available.')
        } else {
          setCooldowns((previous) => ({ ...previous, [body.email]: Date.now() + 60000 }))
          setNow(Date.now())
          setStep('verify')
          setFormError('Delivery could not be confirmed. Check your inbox before requesting another code.')
        }
      } else {
        setFormError('Something went wrong. Please try again later.')
      }
    } finally {
      clearTimeout(timeout)
      if (request.current === active) {
        request.current = null
        setPending('')
      }
    }
  }

  function sendCode(event) {
    event.preventDefault()
    if (request.current || Date.now() < cooldownUntil || (step === 'details' && !validateDetails())) return
    setProof(null)
    setCode('')
    setMessage('')
    setNow(Date.now())
    setCooldowns((previous) => ({ ...previous, [normalizedEmail]: Date.now() + 60000 }))
    runRequest('send', 'auth/verification/send', { email: normalizedEmail }, (response) => {
      setNow(Date.now())
      setCooldowns((previous) => ({ ...previous, [normalizedEmail]: Date.now() + 60000 }))
      setStep('verify')
      setMessage(response.message)
    })
  }

  function verifyCode(event) {
    event.preventDefault()
    if (request.current) return
    if (!/^[0-9]{6}$/.test(code)) {
      setErrors({ code: 'Enter the six-digit code.' })
      setFormError('Please check the highlighted field.')
      document.getElementById('code')?.focus()
      return
    }
    const startedAt = Date.now()
    runRequest('verify', 'auth/verification/verify', { email: normalizedEmail, code }, (response) => {
      const { registrationProof, expiresIn } = response.data ?? {}
      if (typeof registrationProof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(registrationProof) || !Number.isFinite(expiresIn) || expiresIn <= 0 || startedAt + expiresIn * 1000 <= Date.now()) {
        setFormError('The verification response was invalid or expired. Request a new code.')
        return
      }
      setCode('')
      setProof({ value: registrationProof, expiresAt: startedAt + expiresIn * 1000 })
      setMessage('Email verified. Complete your registration before the verification expires.')
      setStep('verified')
    })
  }

  function register(event) {
    event.preventDefault()
    if (request.current) return
    if (!proof || Date.now() >= proof.expiresAt) {
      setProof(null)
      setCode('')
      setMessage('')
      setStep('verify')
      setFormError('Your verification expired. Request a new code to continue.')
      return
    }
    runRequest('register', 'auth/register', { name: name.trim(), email: normalizedEmail, password, registrationProof: proof.value }, () => {
      setName('')
      setEmail('')
      setPassword('')
      setConfirmPassword('')
      setCode('')
      setProof(null)
      setMessage('')
      setStep('complete')
    })
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-10 sm:px-8">
      <div className="w-full max-w-md">
        <div className="mb-8"><Brand /></div>
        <section aria-labelledby="register-title" className="rounded-3xl border border-edge bg-white p-6 shadow-sm sm:p-9">
          <h1 id="register-title" ref={heading} tabIndex={-1} className="text-3xl font-bold tracking-tight">
            {step === 'verify' ? 'Verify your email' : step === 'verified' ? 'Complete registration' : step === 'recovery' ? 'Continue registration' : step === 'complete' ? 'Account created' : 'Create account'}
          </h1>
          {step === 'complete' ? (
            <div className="mt-6"><p role="status">Your account has been created. Log in to continue.</p><Link className="mt-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline" to="/login">Log in</Link></div>
          ) : (
            <>
              <p className="mt-2 text-muted">Verify your email to join Recall.</p>
              {step === 'details' && (
                <form className="mt-7 space-y-5" onSubmit={sendCode} noValidate>
                  <Field id="name" label="Name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" error={errors.name} disabled={Boolean(pending)} />
                  <Field id="email" label="Email" type="email" value={email} onChange={(event) => { setEmail(event.target.value); setProof(null); setCode('') }} autoComplete="email" error={errors.email} disabled={Boolean(pending)} />
                  <Field id="password" label="Password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" error={errors.password} disabled={Boolean(pending)} />
                  <Field id="confirmPassword" label="Confirm password" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" error={errors.confirmPassword} disabled={Boolean(pending)} />
                  <p className="text-sm text-muted">Use at least 12 characters and no more than 72 UTF-8 bytes.</p>
                  <button className={buttonClass} disabled={Boolean(pending) || cooldown > 0}>{pending === 'send' ? 'Sending…' : cooldown > 0 ? `Try again in ${cooldown}s` : 'Send verification code'}</button>
                </form>
              )}
              {step === 'verify' && (
                <form className="mt-7 space-y-5" onSubmit={verifyCode} noValidate>
                  <p className="text-sm text-muted">Verification email: {normalizedEmail}</p>
                  <Field id="code" label="Verification code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} error={errors.code} disabled={Boolean(pending)} />
                  <button className={buttonClass} disabled={Boolean(pending)}>{pending === 'verify' ? 'Verifying…' : 'Verify email'}</button>
                  <button type="button" onClick={sendCode} disabled={Boolean(pending) || cooldown > 0} className="min-h-11 font-semibold text-accent hover:underline disabled:text-muted disabled:no-underline">{pending === 'send' ? 'Sending…' : cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}</button>
                </form>
              )}
              {step === 'verified' && (
                <form className="mt-7" onSubmit={register}>
                  <button className={buttonClass} disabled={Boolean(pending)}>{pending === 'register' ? 'Creating account…' : 'Create account'}</button>
                </form>
              )}
              {step === 'recovery' && (
                <div className="mt-7 space-y-3">
                  <button type="button" onClick={sendCode} disabled={Boolean(pending) || cooldown > 0} className={buttonClass}>
                    {pending === 'send' ? 'Sending…' : cooldown > 0 ? `Request a new code in ${cooldown}s` : 'Request a new code'}
                  </button>
                  <Link to="/login" className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Try logging in</Link>
                </div>
              )}
              <p role="status" className="mt-4 text-sm text-muted">{message}</p>
              <p role="alert" className="mt-2 text-sm text-red-700">{formError}</p>
              {step !== 'details' && <button type="button" onClick={resetVerification} disabled={Boolean(pending)} className="mt-3 min-h-11 text-sm font-semibold text-accent hover:underline disabled:opacity-60">Change email or details</button>}
              <p className="mt-4 text-sm text-muted">Already have an account? <Link to="/login" className="font-semibold text-accent hover:underline">Log in</Link></p>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
