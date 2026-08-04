import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import './App.css'

type Track = {
  title: string
  url: string
}

type AlbumData = {
  album_name: string
  artist: string
  album_art?: string
  tracks: Track[]
}

type BuilderTrack = {
  title: string
  url: string
}

function normalizeBase64(value: string): string {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/')
  const remainder = normalized.length % 4
  if (remainder === 0) return normalized
  return normalized + '='.repeat(4 - remainder)
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(normalizeBase64(value))
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

function toBase64Url(value: string): string {
  return value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function parseAlbumData(jsonText: string): AlbumData {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Payload must be a JSON object.')
  }

  const album_name = parsed.album_name
  const artist = parsed.artist
  const album_art = parsed.album_art
  const tracks = parsed.tracks

  if (typeof album_name !== 'string' || album_name.trim() === '') {
    throw new Error('album_name is required and must be a string.')
  }

  if (typeof artist !== 'string' || artist.trim() === '') {
    throw new Error('artist is required and must be a string.')
  }

  if (album_art !== undefined && typeof album_art !== 'string') {
    throw new Error('album_art must be a string when provided.')
  }

  if (!Array.isArray(tracks) || tracks.length === 0) {
    throw new Error('tracks is required and must contain at least one track.')
  }

  const normalizedTracks = tracks.map((track, index) => {
    if (!track || typeof track !== 'object') {
      throw new Error(`Track ${index + 1} must be an object.`)
    }

    const title = (track as Record<string, unknown>).title
    const url = (track as Record<string, unknown>).url

    if (typeof title !== 'string' || title.trim() === '') {
      throw new Error(`Track ${index + 1}: title must be a non-empty string.`)
    }

    if (typeof url !== 'string' || url.trim() === '') {
      throw new Error(`Track ${index + 1}: url must be a non-empty string.`)
    }

    return { title: title.trim(), url: url.trim() }
  })

  return {
    album_name: album_name.trim(),
    artist: artist.trim(),
    album_art: typeof album_art === 'string' && album_art.trim() ? album_art.trim() : undefined,
    tracks: normalizedTracks,
  }
}

function parseFormat(url: string): string {
  try {
    const path = new URL(url, window.location.href).pathname
    const ext = path.split('.').pop()?.toLowerCase()
    if (!ext || ext.length === 0 || ext.length > 5) return ''
    return ext.toUpperCase()
  } catch {
    return ''
  }
}

function formatSampleRate(hz: number): string {
  const khz = hz / 1000
  return Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`
}

let sharedAudioContext: AudioContext | null = null
function getAudioContext(): AudioContext {
  if (!sharedAudioContext) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    sharedAudioContext = new Ctor()
  }
  return sharedAudioContext
}

async function fetchSampleRate(url: string): Promise<number | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const arrayBuffer = await response.arrayBuffer()
    const audioBuffer = await getAudioContext().decodeAudioData(arrayBuffer)
    return audioBuffer.sampleRate
  } catch {
    return null
  }
}

function App() {
  const [encodedInput, setEncodedInput] = useState('')
  const [loadError, setLoadError] = useState('')
  const [album, setAlbum] = useState<AlbumData | null>(null)
  const [currentTrackIndex, setCurrentTrackIndex] = useState(0)

  const [builderAlbumName, setBuilderAlbumName] = useState("")
  const [builderArtist, setBuilderArtist] = useState("")
  const [builderAlbumArt, setBuilderAlbumArt] = useState('')
  const [builderTracks, setBuilderTracks] = useState<BuilderTrack[]>([])
  const [copyStatus, setCopyStatus] = useState('')
  const [sampleRates, setSampleRates] = useState<Record<string, number | null>>({})

  const builtAlbum = useMemo<AlbumData | null>(() => {
    const cleanedTracks = builderTracks
      .map((track) => ({ title: track.title.trim(), url: track.url.trim() }))
      .filter((track) => track.title !== '' || track.url !== '')

    if (!builderAlbumName.trim() || !builderArtist.trim() || cleanedTracks.length === 0) {
      return null
    }

    if (cleanedTracks.some((track) => !track.title || !track.url)) {
      return null
    }

    return {
      album_name: builderAlbumName.trim(),
      artist: builderArtist.trim(),
      album_art: builderAlbumArt.trim() || undefined,
      tracks: cleanedTracks,
    }
  }, [builderAlbumArt, builderAlbumName, builderArtist, builderTracks])

  const builtJson = useMemo(() => {
    if (!builtAlbum) return ''
    return JSON.stringify(builtAlbum, null, 2)
  }, [builtAlbum])

  const builtBase64Url = useMemo(() => {
    if (!builtJson) return ''
    return toBase64Url(encodeBase64Utf8(builtJson))
  }, [builtJson])

  const shareUrl = useMemo(() => {
    if (!builtBase64Url) return ''
    return `${window.location.origin}${window.location.pathname}?data=${builtBase64Url}`
  }, [builtBase64Url])

  const currentTrack = album?.tracks[currentTrackIndex] ?? null

  function loadFromEncodedValue(value: string) {
    try {
      const decoded = decodeBase64Utf8(value)
      const parsedAlbum = parseAlbumData(decoded)
      setAlbum(parsedAlbum)
      setCurrentTrackIndex(0)
      setLoadError('')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to decode payload.'
      setLoadError(message)
    }
  }

  function handleLoadSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!encodedInput.trim()) {
      setLoadError('Enter a base64 payload first.')
      return
    }
    loadFromEncodedValue(encodedInput)
  }

  function updateTrack(index: number, field: keyof BuilderTrack, value: string) {
    setBuilderTracks((previous) => {
      const next = [...previous]
      next[index] = { ...next[index], [field]: value }
      return next
    })
  }

  function addTrack() {
    setBuilderTracks((previous) => [...previous, { title: '', url: '' }])
  }

  function removeTrack(index: number) {
    setBuilderTracks((previous) => previous.filter((_, i) => i !== index))
  }

  const playNext = useCallback(() => {
    if (!album) return;
    setCurrentTrackIndex((index) =>
      index < album.tracks.length - 1 ? index + 1 : 0
    );
  }, [album]);

  const playPrevious = useCallback(() => {
    if (!album) return;
    setCurrentTrackIndex((index) =>
      index > 0 ? index - 1 : album.tracks.length - 1
    );
  }, [album]);

  async function copyText(value: string, successMessage: string) {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopyStatus(successMessage)
      setTimeout(() => setCopyStatus(''), 2000)
    } catch {
      setCopyStatus('Copy failed (clipboard permission unavailable).')
      setTimeout(() => setCopyStatus(''), 2000)
    }
  }

  function loadFromBuilder() {
    if (!builtAlbum) return
    setAlbum(builtAlbum)
    setCurrentTrackIndex(0)
    setLoadError('')
    setEncodedInput(builtBase64Url)
  }

  function applyBuilderToQueryParam() {
    if (!builtBase64Url) return
    const nextUrl = `${window.location.pathname}?data=${builtBase64Url}`
    window.history.replaceState({}, '', nextUrl)
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const fromQuery = params.get('data') ?? params.get('payload')
    if (!fromQuery) return
    setEncodedInput(fromQuery)
    loadFromEncodedValue(fromQuery)
  }, [])

  useEffect(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack?.title,
        artist: album?.artist,
        album: album?.album_name,
        artwork: [
          { src: album?.album_art || "", sizes: '512x512', type: 'image/png' }
        ]
      });

      navigator.mediaSession.setActionHandler('previoustrack', () => {
        playPrevious();
      });

      navigator.mediaSession.setActionHandler('nexttrack', () => {
        playNext();
      });
    }

    // Cleanup listeners when component unmounts or track changes
    return () => {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.setActionHandler('play', null);
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('previoustrack', null);
        navigator.mediaSession.setActionHandler('nexttrack', null);
      }
    };

  useEffect(() => {
    if (!album) return

    let cancelled = false
    const pending = album.tracks
      .map((track) => track.url)
      .filter((url) => !(url in sampleRates))

    pending.forEach(async (url) => {
      const sampleRate = await fetchSampleRate(url)
      if (cancelled) return
      setSampleRates((previous) => ({ ...previous, [url]: sampleRate }))
    })

    return () => {
      cancelled = true
    }
  }, [album])
  }, [currentTrack, album, playNext, playPrevious]);

  return (
    <main className="app-shell">
      <section className="player-surface">
        {!album && <p className="muted">No album loaded yet.</p>}

        {album && (
          <>
            <div className="album-stage">
              {album.album_art ? (
                <img src={album.album_art} alt={`${album.album_name} cover`} className="album-cover" />
              ) : (
                <div className="album-cover placeholder">No Art</div>
              )}

              <div className="album-meta">
                <h2>{album.album_name}</h2>
                <p>{album.artist}</p>
              </div>
            </div>

            <section className="queue">
              <div className="queue-header">
                <h3>Tracks</h3>
                <p>
                  {currentTrackIndex + 1} / {album.tracks.length}
                </p>
              </div>
              <ol className="track-list">
                {album.tracks.map((track, index) => {
                  const active = index === currentTrackIndex
                  const format = parseFormat(track.url)
                  const sampleRate = sampleRates[track.url]
                  return (
                    <li key={`${track.title}-${index}`}>
                      <button
                        type="button"
                        className={`track-item ${active ? 'active' : ''}`}
                        onClick={() => setCurrentTrackIndex(index)}
                      >
                        <span>{index + 1}</span>
                        <strong>{track.title}</strong>
                        <span className="track-meta">
                          {format}
                          {sampleRate ? ` · ${formatSampleRate(sampleRate)}` : ''}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            </section>
          </>
        )}
      </section>

      <footer className="transport">
        <div className="transport-info">
          <p className="transport-label">Now Playing</p>
          <p className="transport-title">{currentTrack?.title ?? 'Nothing selected'}</p>
        </div>

        <div className="transport-actions">
          <button type="button" onClick={playPrevious} disabled={!album}>
            Prev
          </button>
          <button type="button" onClick={playNext} disabled={!album}>
            Next
          </button>
        </div>

        {currentTrack ? (
          <audio
            key={currentTrack.url}
            controls
            autoPlay
            src={currentTrack.url}
            onEnded={playNext}
          />
        ) : (
          <div className="audio-placeholder">Load an album to start playback</div>
        )}
      </footer>

      <details className="studio">
        <summary>Load/Create</summary>

        <div className="studio-content">
          <article className="card">
            <h3>Load from base64</h3>
            <form onSubmit={handleLoadSubmit} className="stack">
              <textarea
                value={encodedInput}
                onChange={(event) => setEncodedInput(event.target.value)}
                placeholder="Paste base64 payload here (?data=...)"
                rows={4}
              />
              <div className="row">
                <button type="submit">Load album</button>
              </div>
              {loadError && <p className="error">{loadError}</p>}
            </form>
          </article>

          <article className="card">
            <h3>Builder</h3>
            <div className="stack">
              <input
                value={builderAlbumName}
                onChange={(event) => setBuilderAlbumName(event.target.value)}
                placeholder="Album name"
              />
              <input
                value={builderArtist}
                onChange={(event) => setBuilderArtist(event.target.value)}
                placeholder="Artist"
              />
              <input
                value={builderAlbumArt}
                onChange={(event) => setBuilderAlbumArt(event.target.value)}
                placeholder="Album art URL (optional)"
              />

              <div className="builder-tracks">
                <p className="eyebrow">Tracks</p>
                {builderTracks.map((track, index) => (
                  <div className="track-builder-row" key={index}>
                    <input
                      value={track.title}
                      onChange={(event) => updateTrack(index, 'title', event.target.value)}
                      placeholder={`Track ${index + 1} title`}
                    />
                    <input
                      value={track.url}
                      onChange={(event) => updateTrack(index, 'url', event.target.value)}
                      placeholder="Media URL"
                    />
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => removeTrack(index)}
                      disabled={builderTracks.length <= 1}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button type="button" className="ghost" onClick={addTrack}>
                  + Add track
                </button>
              </div>

              {!builtAlbum && (
                <p className="muted">Fill album name, artist, and complete track rows.</p>
              )}

              {builtAlbum && (
                <>
                  <textarea value={builtJson} readOnly rows={8} />
                  <textarea value={builtBase64Url} readOnly rows={3} />
                  <div className="row wrap">
                    <button type="button" onClick={loadFromBuilder}>
                      Load into player
                    </button>
                    <button type="button" className="ghost" onClick={() => copyText(builtJson, 'JSON copied')}>
                      Copy JSON
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => copyText(builtBase64Url, 'Base64 copied')}
                    >
                      Copy base64
                    </button>
                    <button type="button" className="ghost" onClick={applyBuilderToQueryParam}>
                      Set ?data= query
                    </button>
                    <button type="button" className="ghost" onClick={() => copyText(shareUrl, 'Share URL copied')}>
                      Copy share URL
                    </button>
                  </div>
                </>
              )}

              {copyStatus && <p className="success">{copyStatus}</p>}
            </div>
          </article>
        </div>
      </details>
    </main>
  )
}

export default App
