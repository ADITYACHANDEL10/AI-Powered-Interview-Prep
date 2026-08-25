import { useCallback, useEffect, useRef, useState } from 'react';
import { pitchLabel as labelForVariance } from '@shared/deliveryScoring.js';

/**
 * useAudioAnalyzer — real-time voice analysis in the browser.
 *
 * Everything here runs on the client, on purpose. The microphone stream never
 * leaves the tab: we tap it with a WebAudio AnalyserNode and derive two signals.
 *
 *   volume        RMS amplitude of the current frame, smoothed, 0..1.
 *   pitchVariance standard deviation (in semitones) of the fundamental
 *                 frequency over a rolling window. Semitones rather than Hz so
 *                 the number means the same thing for a bass and a soprano —
 *                 a 40 Hz wobble is dramatic at 100 Hz and inaudible at 400 Hz.
 *
 * Pitch is found by autocorrelation on the time-domain signal rather than by
 * picking the loudest FFT bin, because the loudest bin is frequently a harmonic
 * and would report a voice an octave too high.
 */

/* -------------------------------------------------------------------------- */
/* Tunables                                                                   */
/* -------------------------------------------------------------------------- */

const FFT_SIZE = 2048;
/** Below this RMS we treat the frame as silence and don't attempt pitch. */
const SILENCE_RMS = 0.012;
/** Frames of quiet before we flip isSpeaking off — stops flicker between words. */
const SILENCE_FRAMES_TO_STOP = 12;
/** Human speech range. Anything outside is a detection error, not a voice. */
const MIN_HZ = 70;
const MAX_HZ = 500;
/** Rolling window of pitch samples used for the variance figure (~6s at 20/s). */
const PITCH_WINDOW = 120;
/** How often React state updates. The audio loop runs far faster than this. */
const UI_INTERVAL_MS = 100;
/** Exponential smoothing factor for the volume meter. */
const VOLUME_SMOOTHING = 0.35;

/* -------------------------------------------------------------------------- */
/* DSP                                                                        */
/* -------------------------------------------------------------------------- */

/** Root mean square of a float frame — perceived loudness, not peak. */
export function computeRms(buffer) {
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 1) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}

/**
 * Autocorrelation pitch detection (the ACF2+ approach).
 *
 * 1. Trim leading/trailing samples that are near silence, so the correlation
 *    isn't diluted by dead air at the frame edges.
 * 2. Correlate the frame against itself at every lag.
 * 3. Walk past the initial descent, then take the first true local maximum —
 *    that lag is the period. Taking the global max instead tends to land on a
 *    multiple of the period and report an octave too low.
 * 4. Parabolic interpolation around the peak for sub-sample precision.
 *
 * Returns frequency in Hz, or null when the frame has no clear periodicity
 * (unvoiced consonants, noise, silence).
 */
export function detectPitch(buffer, sampleRate) {
  const size = buffer.length;

  const rms = computeRms(buffer);
  if (rms < SILENCE_RMS) return null;

  // 1. Trim
  const threshold = 0.2;
  let start = 0;
  let end = size - 1;
  while (start < size / 2 && Math.abs(buffer[start]) < threshold) start += 1;
  while (end > size / 2 && Math.abs(buffer[end]) < threshold) end -= 1;

  const trimmed = buffer.slice(start, end);
  const n = trimmed.length;
  if (n < 128) return null;

  // 2. Correlate
  const correlations = new Float32Array(n).fill(0);
  for (let lag = 0; lag < n; lag += 1) {
    let sum = 0;
    for (let i = 0; i < n - lag; i += 1) sum += trimmed[i] * trimmed[i + lag];
    correlations[lag] = sum;
  }

  // 3. Skip the descent from lag 0, then find the first local maximum.
  let lag = 0;
  while (lag < n - 1 && correlations[lag] > correlations[lag + 1]) lag += 1;

  let maxValue = -1;
  let maxLag = -1;
  for (let i = lag; i < n; i += 1) {
    if (correlations[i] > maxValue) {
      maxValue = correlations[i];
      maxLag = i;
    }
  }
  if (maxLag <= 0) return null;

  // Reject frames where the "peak" is barely above the zero-lag energy floor:
  // that means noise rather than a periodic voice.
  const clarity = correlations[0] > 0 ? maxValue / correlations[0] : 0;
  if (clarity < 0.35) return null;

  // 4. Parabolic interpolation using the neighbours of the peak.
  let refinedLag = maxLag;
  const prev = correlations[maxLag - 1];
  const curr = correlations[maxLag];
  const next = correlations[maxLag + 1];
  if (prev !== undefined && next !== undefined) {
    const a = (prev + next - 2 * curr) / 2;
    const b = (next - prev) / 2;
    if (a !== 0) refinedLag = maxLag - b / (2 * a);
  }

  const frequency = sampleRate / refinedLag;
  if (!Number.isFinite(frequency) || frequency < MIN_HZ || frequency > MAX_HZ) return null;
  return frequency;
}

/**
 * Spread of a pitch series, expressed in semitones.
 *
 * Each sample is converted to a semitone offset from the series median (median,
 * not mean, so one octave-error outlier can't drag the reference), then we take
 * the standard deviation of those offsets. Result: ~0-1 is monotone, 2-5 is a
 * naturally varied speaking voice.
 */
export function semitoneStdDev(frequencies) {
  if (frequencies.length < 8) return null;

  const sorted = [...frequencies].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  if (!median) return null;

  const semitones = frequencies.map((f) => 12 * Math.log2(f / median));
  const mean = semitones.reduce((a, b) => a + b, 0) / semitones.length;
  const variance =
    semitones.reduce((acc, s) => acc + (s - mean) ** 2, 0) / semitones.length;
  return Math.sqrt(variance);
}

/* -------------------------------------------------------------------------- */
/* Hook                                                                       */
/* -------------------------------------------------------------------------- */

export const AUDIO_SUPPORTED =
  typeof window !== 'undefined' &&
  typeof navigator !== 'undefined' &&
  Boolean(navigator.mediaDevices?.getUserMedia) &&
  Boolean(window.AudioContext || window.webkitAudioContext);

export function useAudioAnalyzer() {
  const [isActive, setIsActive] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [volume, setVolume] = useState(0);
  const [pitchVariance, setPitchVariance] = useState(null);
  const [currentPitch, setCurrentPitch] = useState(null);
  const [error, setError] = useState(null);
  /** Frequency-domain snapshot for the visualiser, 0..255 per bin. */
  const [spectrum, setSpectrum] = useState(null);

  const streamRef = useRef(null);
  const contextRef = useRef(null);
  const analyserRef = useRef(null);
  const sourceRef = useRef(null);
  const rafRef = useRef(null);
  const uiTimerRef = useRef(null);

  const timeBufferRef = useRef(null);
  const freqBufferRef = useRef(null);
  const pitchHistoryRef = useRef([]);
  const smoothedVolumeRef = useRef(0);
  const silentFramesRef = useRef(0);
  const speakingRef = useRef(false);
  const peakVolumeRef = useRef(0);
  /** Latest values, readable synchronously by callers that submit a turn. */
  const snapshotRef = useRef({ volume: 0, pitchVariance: null, isSpeaking: false });

  const teardown = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (uiTimerRef.current) clearInterval(uiTimerRef.current);
    rafRef.current = null;
    uiTimerRef.current = null;

    try {
      sourceRef.current?.disconnect();
    } catch {
      /* already disconnected */
    }
    sourceRef.current = null;
    analyserRef.current = null;

    // Releasing the tracks is what turns off the browser's recording indicator.
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;

    const ctx = contextRef.current;
    contextRef.current = null;
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {});
  }, []);

  const stop = useCallback(() => {
    teardown();
    setIsActive(false);
    setIsSpeaking(false);
    setVolume(0);
    setCurrentPitch(null);
    setSpectrum(null);
    speakingRef.current = false;
    silentFramesRef.current = 0;
    smoothedVolumeRef.current = 0;
    snapshotRef.current = { ...snapshotRef.current, volume: 0, isSpeaking: false };
  }, [teardown]);

  const start = useCallback(async () => {
    if (!AUDIO_SUPPORTED) {
      setError('This browser cannot capture audio. Chrome or Edge on desktop will work.');
      return false;
    }
    if (contextRef.current) return true;

    try {
      setError(null);

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          // Automatic gain would continuously renormalise loudness, which
          // destroys the volume signal we are trying to measure.
          autoGainControl: false,
        },
        video: false,
      });
      streamRef.current = stream;

      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      // Safari and any tab that autoplay-blocked starts suspended.
      if (ctx.state === 'suspended') await ctx.resume();
      contextRef.current = ctx;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      // Some smoothing on the frequency data keeps the visualiser from strobing;
      // the time-domain data we use for pitch is unaffected by this value.
      analyser.smoothingTimeConstant = 0.7;
      analyserRef.current = analyser;

      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      sourceRef.current = source;
      // Deliberately NOT connected to ctx.destination — that would play the
      // candidate's own microphone back at them through the speakers.

      timeBufferRef.current = new Float32Array(analyser.fftSize);
      freqBufferRef.current = new Uint8Array(analyser.frequencyBinCount);
      pitchHistoryRef.current = [];
      peakVolumeRef.current = 0;

      /* --- fast loop: runs every frame, touches refs only --------------- */
      const tick = () => {
        const a = analyserRef.current;
        if (!a) return;

        a.getFloatTimeDomainData(timeBufferRef.current);
        a.getByteFrequencyData(freqBufferRef.current);

        const rms = computeRms(timeBufferRef.current);
        smoothedVolumeRef.current =
          smoothedVolumeRef.current * (1 - VOLUME_SMOOTHING) + rms * VOLUME_SMOOTHING;

        if (rms > peakVolumeRef.current) peakVolumeRef.current = rms;

        if (rms >= SILENCE_RMS) {
          silentFramesRef.current = 0;
          speakingRef.current = true;

          const hz = detectPitch(timeBufferRef.current, contextRef.current.sampleRate);
          if (hz) {
            const history = pitchHistoryRef.current;
            history.push(hz);
            if (history.length > PITCH_WINDOW) history.shift();
          }
        } else {
          silentFramesRef.current += 1;
          if (silentFramesRef.current > SILENCE_FRAMES_TO_STOP) speakingRef.current = false;
        }

        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);

      /* --- slow loop: publishes to React at a human-visible rate -------- */
      uiTimerRef.current = setInterval(() => {
        // Normalise against the loudest frame seen so far, so the meter fills
        // usefully for a quiet mic instead of hugging the left edge. Floor the
        // reference so background hiss can't make silence look like shouting.
        const reference = Math.max(peakVolumeRef.current, 0.08);
        const displayVolume = Math.min(1, smoothedVolumeRef.current / reference);
        const variance = semitoneStdDev(pitchHistoryRef.current);
        const history = pitchHistoryRef.current;
        const latest = history.length ? history[history.length - 1] : null;

        setVolume(displayVolume);
        setIsSpeaking(speakingRef.current);
        setPitchVariance(variance);
        setCurrentPitch(latest ? Math.round(latest) : null);
        setSpectrum(freqBufferRef.current ? Array.from(freqBufferRef.current) : null);

        snapshotRef.current = {
          volume: displayVolume,
          pitchVariance: variance,
          isSpeaking: speakingRef.current,
        };
      }, UI_INTERVAL_MS);

      setIsActive(true);
      return true;
    } catch (err) {
      teardown();
      setIsActive(false);
      setError(describeMicError(err));
      return false;
    }
  }, [teardown]);

  /** Clear the rolling pitch window — call between answers. */
  const reset = useCallback(() => {
    pitchHistoryRef.current = [];
    peakVolumeRef.current = 0;
    setPitchVariance(null);
    setCurrentPitch(null);
  }, []);

  /** Synchronous read, for the moment a turn is submitted. */
  const getSnapshot = useCallback(
    () => ({
      ...snapshotRef.current,
      pitchVariance: semitoneStdDev(pitchHistoryRef.current),
      pitchLabel: labelForVariance(semitoneStdDev(pitchHistoryRef.current)),
      sampleCount: pitchHistoryRef.current.length,
    }),
    [],
  );

  useEffect(() => teardown, [teardown]);

  return {
    isSupported: AUDIO_SUPPORTED,
    isActive,
    isSpeaking,
    volume,
    pitchVariance,
    pitchLabel: labelForVariance(pitchVariance),
    currentPitch,
    spectrum,
    error,
    start,
    stop,
    reset,
    getSnapshot,
  };
}

/** getUserMedia rejections are cryptic; say what the user should actually do. */
function describeMicError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access was blocked. Allow it in your browser’s address-bar permissions, then try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone found. Connect one and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is in use by another app. Close it and try again.';
  }
  if (name === 'OverconstrainedError') {
    return 'Your microphone does not support the requested settings.';
  }
  return err?.message || 'Could not start the microphone.';
}

export default useAudioAnalyzer;
