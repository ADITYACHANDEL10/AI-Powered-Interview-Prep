import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * useSpeechToText — continuous transcription via the Web Speech API.
 *
 * The recogniser is `webkitSpeechRecognition` (Chrome/Edge). There is no
 * polyfill and no server fallback by design: the whole point of this project is
 * that recognition happens in the browser and audio never travels. When the API
 * is absent we surface `isSupported === false` and let the UI offer a typed
 * answer instead, rather than pretending to listen.
 *
 * What we compute on top of the raw transcript, live:
 *   fillerCount / fillerWordsMap  occurrences of hedges (um, uh, like, …)
 *   wordCount                     finalised words only
 *   wpm                           words per minute over the speaking span
 *
 * Filler and WPM are derived from FINAL results only. Interim results rewrite
 * themselves several times a second, so counting them would multiply-count the
 * same word as the recogniser changes its mind.
 */

/* -------------------------------------------------------------------------- */
/* Filler lexicon                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Each entry is a regexp matched against the lowercased final transcript.
 * Multi-word hedges ("you know", "sort of") are matched as phrases. \b guards
 * mean the hedge "like" is caught but "likely" and "unlike" are not.
 *
 * `exempt` subtracts legitimate uses of the same word. This matters more than
 * it looks: several of these words are only fillers *sometimes*. "Tools like
 * Kafka" is a comparison, "what kind of database" is a question, and counting
 * them would inflate the filler rate of a fluent, technical answer — exactly
 * the answer we should be rewarding. A metric that punishes good speech is
 * worse than no metric, so ambiguous words are guarded, and the two words too
 * ambiguous to guard reliably ("so" and "right") are left out altogether.
 */
export const FILLER_PATTERNS = [
  { label: 'um', re: /\b(um|umm|ummm|hmm|mmm)\b/g },
  { label: 'uh', re: /\b(uh|uhh|uhhh|er|erm|eh)\b/g },
  { label: 'ah', re: /\b(ah|ahh)\b/g },
  {
    label: 'like',
    re: /\blike\b/g,
    // Comparisons and similes: "sounds like", "databases like Redis",
    // "like this". The lookahead keeps the quotative "was like" a filler.
    exempt: /\b((?!was\b)(?:\w{3,}s)|just|much|look|looked|looking|sound|sounded|feel|felt|seem|seemed|something|anything|nothing|somewhat) like\b|\blike (this|that|these|those|so)\b/g,
  },
  {
    label: 'you know',
    re: /\byou know\b/g,
    exempt: /\byou know (what|how|why|when|where|which|if|that)\b/g,
  },
  { label: 'i mean', re: /\bi mean\b/g },
  {
    label: 'sort of',
    re: /\bsort of\b/g,
    exempt: /\b(what|which|any|some|this|that|the|another|each|every|different|same|other) sort of\b/g,
  },
  {
    label: 'kind of',
    re: /\bkind of\b/g,
    exempt: /\b(what|which|any|some|this|that|the|another|each|every|different|same|other) kind of\b/g,
  },
  { label: 'basically', re: /\bbasically\b/g },
  { label: 'actually', re: /\bactually\b/g },
  { label: 'literally', re: /\bliterally\b/g },
];

function matchCount(haystack, re) {
  if (!re) return 0;
  re.lastIndex = 0;
  const matches = haystack.match(re);
  return matches ? matches.length : 0;
}

export function countFillers(text) {
  const map = {};
  let total = 0;
  const haystack = ` ${text.toLowerCase()} `;
  for (const { label, re, exempt } of FILLER_PATTERNS) {
    // Never let the exemptions drive a count below zero — overlapping matches
    // could otherwise produce a negative contribution.
    const count = Math.max(0, matchCount(haystack, re) - matchCount(haystack, exempt));
    if (count > 0) {
      map[label] = (map[label] || 0) + count;
      total += count;
    }
  }
  return { map, total };
}

export function countWords(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export const SPEECH_SUPPORTED =
  typeof window !== 'undefined' &&
  Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

/* -------------------------------------------------------------------------- */
/* Hook                                                                       */
/* -------------------------------------------------------------------------- */

export function useSpeechToText({ lang = 'en-US' } = {}) {
  const [isSupported] = useState(SPEECH_SUPPORTED);
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [fillerCount, setFillerCount] = useState(0);
  const [fillerWordsMap, setFillerWordsMap] = useState({});
  const [wordCount, setWordCount] = useState(0);
  const [wpm, setWpm] = useState(0);
  const [error, setError] = useState(null);

  const recognitionRef = useRef(null);
  /** Accumulated FINAL transcript. Interim text is never written here. */
  const finalTranscriptRef = useRef('');
  const startedAtRef = useRef(null);
  /** We want to keep the session alive across the recogniser's auto-stops. */
  const wantListeningRef = useRef(false);
  /** Guards WPM math and the restart handler after teardown. */
  const mountedRef = useRef(true);

  const recomputeDerived = useCallback((finalText) => {
    const { map, total } = countFillers(finalText);
    const words = countWords(finalText);
    setFillerCount(total);
    setFillerWordsMap(map);
    setWordCount(words);

    const startedAt = startedAtRef.current;
    if (startedAt && words > 0) {
      const minutes = (Date.now() - startedAt) / 60000;
      // Ignore the first couple of seconds: dividing a handful of words by a
      // tiny elapsed time yields a nonsense WPM in the hundreds.
      if (minutes > 0.05) setWpm(Math.round(words / minutes));
    }
  }, []);

  const buildRecognition = useCallback(() => {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      let interim = '';
      let newlyFinal = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const chunk = result[0]?.transcript || '';
        if (result.isFinal) newlyFinal += chunk;
        else interim += chunk;
      }

      if (newlyFinal) {
        // Space-join so word and filler counts don't fuse across chunks.
        const prev = finalTranscriptRef.current;
        finalTranscriptRef.current = (prev ? `${prev} ` : '') + newlyFinal.trim();
        setTranscript(finalTranscriptRef.current);
        recomputeDerived(finalTranscriptRef.current);
      }
      setInterimTranscript(interim);
    };

    recognition.onerror = (event) => {
      // 'no-speech' and 'aborted' are routine and self-heal via onend; only
      // surface the ones the user can actually act on.
      const code = event.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        wantListeningRef.current = false;
        setError('Microphone permission is required for speech recognition.');
        setIsListening(false);
      } else if (code === 'audio-capture') {
        wantListeningRef.current = false;
        setError('No microphone was found for speech recognition.');
        setIsListening(false);
      } else if (code === 'network') {
        setError('Speech recognition lost its network connection. Retrying…');
      }
    };

    // The engine stops itself periodically (and after silence). While we still
    // want to be listening, transparently restart so it feels continuous.
    recognition.onend = () => {
      if (wantListeningRef.current && mountedRef.current) {
        try {
          recognition.start();
        } catch {
          // start() throws if called too soon after end(); a short retry clears it.
          setTimeout(() => {
            if (wantListeningRef.current && mountedRef.current) {
              try {
                recognition.start();
              } catch {
                /* give up quietly; user can toggle listening again */
              }
            }
          }, 250);
        }
      } else {
        setIsListening(false);
      }
    };

    return recognition;
  }, [lang, recomputeDerived]);

  const startListening = useCallback(() => {
    if (!isSupported) {
      setError('This browser does not support speech recognition. Chrome or Edge on desktop will work.');
      return false;
    }
    if (wantListeningRef.current) return true;

    setError(null);
    if (!recognitionRef.current) recognitionRef.current = buildRecognition();

    wantListeningRef.current = true;
    if (!startedAtRef.current) startedAtRef.current = Date.now();

    try {
      recognitionRef.current.start();
      setIsListening(true);
      return true;
    } catch (err) {
      // Most commonly "already started" — treat as success.
      if (String(err?.message || '').includes('already started')) {
        setIsListening(true);
        return true;
      }
      setError('Could not start speech recognition. Try again.');
      wantListeningRef.current = false;
      return false;
    }
  }, [isSupported, buildRecognition]);

  const stopListening = useCallback(() => {
    wantListeningRef.current = false;
    setIsListening(false);
    setInterimTranscript('');
    try {
      recognitionRef.current?.stop();
    } catch {
      /* nothing to stop */
    }
  }, []);

  /** Clear everything for a fresh answer without tearing down the recogniser. */
  const reset = useCallback(() => {
    finalTranscriptRef.current = '';
    startedAtRef.current = wantListeningRef.current ? Date.now() : null;
    setTranscript('');
    setInterimTranscript('');
    setFillerCount(0);
    setFillerWordsMap({});
    setWordCount(0);
    setWpm(0);
  }, []);

  /** Synchronous read of the full metric set at submit time. */
  const getSnapshot = useCallback(() => {
    const finalText = finalTranscriptRef.current;
    const { map, total } = countFillers(finalText);
    const words = countWords(finalText);
    let computedWpm = wpm;
    if (startedAtRef.current && words > 0) {
      const minutes = (Date.now() - startedAtRef.current) / 60000;
      if (minutes > 0.05) computedWpm = Math.round(words / minutes);
    }
    return {
      transcript: finalText,
      fillerCount: total,
      fillerWordsMap: map,
      wordCount: words,
      wpm: computedWpm,
    };
  }, [wpm]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      wantListeningRef.current = false;
      try {
        recognitionRef.current?.abort();
      } catch {
        /* already gone */
      }
      recognitionRef.current = null;
    };
  }, []);

  return {
    isSupported,
    isListening,
    transcript,
    interimTranscript,
    fillerCount,
    fillerWordsMap,
    wordCount,
    wpm,
    error,
    startListening,
    stopListening,
    reset,
    getSnapshot,
  };
}

export default useSpeechToText;
