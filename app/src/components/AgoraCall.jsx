'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

function loadAgoraSdk() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Agora só pode ser carregado no navegador'))
  if (window.AgoraRTC) return Promise.resolve(window.AgoraRTC)
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://download.agora.io/sdk/release/AgoraRTC_N-4.24.10.js'
    script.async = true
    script.onload = () => window.AgoraRTC
      ? resolve(window.AgoraRTC)
      : reject(new Error('O SDK Agora não carregou corretamente'))
    script.onerror = () => reject(new Error('Não foi possível carregar o SDK Agora'))
    document.head.appendChild(script)
  })
}

export function AgoraCall({ user, contact }) {
  const [call, setCall] = useState(null)
  const [incoming, setIncoming] = useState(null)
  const [muted, setMuted] = useState(false)
  const [cameraOff, setCameraOff] = useState(false)
  const [error, setError] = useState('')
  const [joining, setJoining] = useState(false)
  const clientRef = useRef(null)
  const tracksRef = useRef([])
  const joinedRef = useRef(false)
  const joinAttemptRef = useRef(null)
  const callRef = useRef(null)
  const remoteUsersRef = useRef(new Set())

  useEffect(() => { callRef.current = call }, [call])

  const stopMedia = useCallback(async () => {
    const client = clientRef.current
    if (client) {
      try { await client.leave() } catch {}
      try { client.removeAllListeners() } catch {}
    }
    tracksRef.current.forEach(track => {
      try { track.stop(); track.close() } catch {}
    })
    tracksRef.current = []
    clientRef.current = null
    joinedRef.current = false
    remoteUsersRef.current.clear()
  }, [])

  const joinCall = useCallback(async (activeCall) => {
    if (joinedRef.current || joining || joinAttemptRef.current === String(activeCall.id)) return
    joinAttemptRef.current = String(activeCall.id)
    setJoining(true)
    setError('')
    try {
      const tokenResponse = await fetch('/api/agora/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId: activeCall.id, userId: user.id }),
        cache: 'no-store',
      })
      const tokenData = await tokenResponse.json()
      if (!tokenResponse.ok) throw new Error(tokenData.error || 'Não foi possível autorizar a chamada')

      const AgoraRTC = await loadAgoraSdk()
      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' })
      clientRef.current = client
      client.on('user-published', async (remoteUser, mediaType) => {
        await client.subscribe(remoteUser, mediaType)
        if (mediaType === 'audio') remoteUser.audioTrack?.play()
        if (mediaType === 'video') {
          remoteUsersRef.current.add(remoteUser.uid)
          remoteUser.videoTrack?.play('oceano-agora-remote')
        }
      })
      client.on('user-unpublished', (remoteUser) => {
        remoteUsersRef.current.delete(remoteUser.uid)
      })
      client.on('user-left', (remoteUser) => {
        remoteUsersRef.current.delete(remoteUser.uid)
      })

      await client.join(tokenData.appId, tokenData.channelName, tokenData.token, tokenData.uid)
      const audioTrack = await AgoraRTC.createMicrophoneAudioTrack()
      const localTracks = [audioTrack]
      if (activeCall.media_mode === 'video') {
        const videoTrack = await AgoraRTC.createCameraVideoTrack()
        localTracks.push(videoTrack)
        tracksRef.current = localTracks
        await client.publish(localTracks)
        requestAnimationFrame(() => videoTrack.play('oceano-agora-local'))
      } else {
        tracksRef.current = localTracks
        await client.publish(localTracks)
      }
      joinedRef.current = true
    } catch (err) {
      console.error('Agora Oceanos:', err)
      setError(err?.message || 'Falha ao entrar na chamada. Verifique a câmera e o microfone.')
      await stopMedia()
    } finally {
      setJoining(false)
    }
  }, [joining, stopMedia, user?.id])

  const finishCall = useCallback(async (notifyServer = true) => {
    const active = callRef.current
    if (notifyServer && active?.id) {
      await fetch(`/api/calls/${active.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, action: 'end' }),
      }).catch(() => {})
    }
    await stopMedia()
    setCall(null)
    joinAttemptRef.current = null
    setIncoming(null)
    setMuted(false)
    setCameraOff(false)
  }, [stopMedia, user?.id])

  useEffect(() => {
    if (call?.status === 'accepted' && !joinedRef.current) joinCall(call)
  }, [call, joinCall])

  useEffect(() => {
    if (!user?.id) return
    let alive = true
    const poll = async () => {
      try {
        const response = await fetch(`/api/calls?userId=${encodeURIComponent(user.id)}`, { cache: 'no-store' })
        if (!response.ok) return
        const rows = await response.json()
        if (!alive) return
        const active = callRef.current
        if (active) {
          const latest = rows.find(item => Number(item.id) === Number(active.id))
          if (latest && latest.status !== active.status) {
            if (latest.status === 'rejected' || latest.status === 'ended') {
              await stopMedia()
              joinAttemptRef.current = null
              if (alive) setCall(null)
            } else {
              setCall(latest)
            }
          }
        } else {
          const invitation = rows.find(item =>
            Number(item.callee_id) === Number(user.id) && item.status === 'ringing'
          )
          if (invitation) setIncoming(invitation)
          else setIncoming(current => current && !rows.some(item => Number(item.id) === Number(current.id)) ? null : current)
        }
      } catch (err) {
        console.warn('Não foi possível atualizar chamadas:', err)
      }
    }
    poll()
    const timer = setInterval(poll, 2500)
    return () => { alive = false; clearInterval(timer) }
  }, [user?.id, stopMedia])

  useEffect(() => () => { stopMedia() }, [stopMedia])

  const startCall = async (mediaMode) => {
    if (!user?.id || !contact?.id) return
    setError('')
    try {
      const response = await fetch('/api/calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callerId: user.id, calleeId: contact.id, mediaMode }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Não foi possível iniciar a chamada')
      setCall(data)
    } catch (err) {
      setError(err?.message || 'Erro ao iniciar chamada')
    }
  }

  const answerCall = async (action) => {
    if (!incoming) return
    try {
      const response = await fetch(`/api/calls/${incoming.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, action }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Não foi possível responder à chamada')
      setIncoming(null)
      if (action === 'accept') setCall(data)
    } catch (err) {
      setError(err?.message || 'Erro ao responder chamada')
    }
  }

  const toggleMute = async () => {
    const track = tracksRef.current.find(item => item.trackMediaType === 'audio')
    if (!track) return
    await track.setEnabled(muted)
    setMuted(!muted)
  }

  const toggleCamera = async () => {
    const track = tracksRef.current.find(item => item.trackMediaType === 'video')
    if (!track) return
    await track.setEnabled(cameraOff)
    setCameraOff(!cameraOff)
  }

  return (
    <>
      {contact && (
        <div style={{ display: 'flex', gap: 6, marginLeft: 'auto', alignItems: 'center' }}>
          <button type="button" onClick={() => startCall('audio')} disabled={!!call || !!incoming}
            title="Ligar por áudio" aria-label="Ligar por áudio"
            style={actionButtonStyle}>📞</button>
          <button type="button" onClick={() => startCall('video')} disabled={!!call || !!incoming}
            title="Ligar por vídeo" aria-label="Ligar por vídeo"
            style={actionButtonStyle}>🎥</button>
        </div>
      )}

      {incoming && !call && (
        <div style={overlayStyle}>
          <div style={panelStyle}>
            <div style={{ fontSize: 42, marginBottom: 8 }}>📲</div>
            <h3 style={{ margin: '0 0 8px' }}>Chamada recebida</h3>
            <p style={{ margin: '0 0 18px', opacity: .8 }}>
              {incoming.caller_name || 'Seu contato'} está ligando por {incoming.media_mode === 'audio' ? 'áudio' : 'vídeo'}.
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              <button type="button" onClick={() => answerCall('accept')} style={acceptStyle}>Atender</button>
              <button type="button" onClick={() => answerCall('reject')} style={rejectStyle}>Recusar</button>
            </div>
          </div>
        </div>
      )}

      {call && (
        <div style={overlayStyle}>
          <div style={{ ...panelStyle, width: 'min(94vw, 720px)' }}>
            <h3 style={{ margin: '0 0 8px' }}>
              {call.status === 'ringing' ? 'Chamando...' : 'Chamada com ' + (Number(call.caller_id) === Number(user.id) ? contact?.name : call.caller_name)}
            </h3>
            <p style={{ margin: '0 0 14px', opacity: .75 }}>
              {call.status === 'ringing' ? 'Aguardando a pessoa atender' : call.media_mode === 'audio' ? 'Chamada de áudio conectada' : 'Chamada de vídeo'}
            </p>
            {call.status === 'accepted' && call.media_mode === 'video' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
                <div id="oceano-agora-remote" style={videoBoxStyle}><span style={videoLabelStyle}>Contato</span></div>
                <div id="oceano-agora-local" style={videoBoxStyle}><span style={videoLabelStyle}>Você</span></div>
              </div>
            )}
            {joining && <p>Conectando câmera e microfone...</p>}
            {error && <p style={{ color: '#ff8a80', fontSize: 13 }}>{error}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              {call.status === 'accepted' && (
                <>
                  <button type="button" onClick={toggleMute} style={actionButtonStyle}>{muted ? '🔇' : '🎙️'}</button>
                  {call.media_mode === 'video' && <button type="button" onClick={toggleCamera} style={actionButtonStyle}>{cameraOff ? '🚫' : '📷'}</button>}
                </>
              )}
              <button type="button" onClick={() => finishCall(true)} style={rejectStyle}>Encerrar</button>
            </div>
          </div>
        </div>
      )}

      {error && !call && !incoming && (
        <div role="alert" style={{ position: 'fixed', bottom: 76, left: '50%', transform: 'translateX(-50%)', zIndex: 3000, background: '#3b1720', color: '#fff', padding: '10px 16px', borderRadius: 10, maxWidth: '90vw' }}>
          {error}
          <button type="button" onClick={() => setError('')} style={{ marginLeft: 12, color: '#fff', background: 'transparent', border: 0 }}>Fechar</button>
        </div>
      )}
    </>
  )
}

const actionButtonStyle = {
  border: '1px solid rgba(255,255,255,.18)',
  borderRadius: 999,
  background: '#163b54',
  color: '#fff',
  cursor: 'pointer',
  minWidth: 38,
  height: 38,
  fontSize: 18,
  padding: '0 9px',
}

const overlayStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 4000,
  background: 'rgba(0,0,0,.78)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
}

const panelStyle = {
  width: 'min(92vw, 420px)',
  background: '#102b40',
  color: '#fff',
  border: '1px solid rgba(255,255,255,.16)',
  borderRadius: 18,
  padding: 22,
  textAlign: 'center',
  boxShadow: '0 18px 60px rgba(0,0,0,.4)',
}

const videoBoxStyle = {
  minHeight: 180,
  height: 'min(32vh, 260px)',
  background: '#071522',
  borderRadius: 12,
  overflow: 'hidden',
  position: 'relative',
}

const videoLabelStyle = {
  position: 'absolute',
  zIndex: 2,
  left: 8,
  bottom: 8,
  color: '#fff',
  fontSize: 12,
  textShadow: '0 1px 4px #000',
}

const acceptStyle = { ...actionButtonStyle, background: '#138a4b', padding: '0 18px' }
const rejectStyle = { ...actionButtonStyle, background: '#b32636', padding: '0 18px' }
