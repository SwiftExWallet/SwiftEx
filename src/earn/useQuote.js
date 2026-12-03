import {useEffect, useRef, useState} from 'react';

// Builds the transaction in the background while the user types, so no separate review screen is needed.
// `key` changes whenever the inputs change; pass null to skip (invalid amount).
export default function useQuote(key, build, delay = 500) {
  const [state, setState] = useState({quote: null, error: null, loading: false});
  const buildRef = useRef(build);
  buildRef.current = build;

  useEffect(() => {
    if (!key) {
      setState({quote: null, error: null, loading: false});
      return undefined;
    }
    let alive = true;
    setState({quote: null, error: null, loading: true});
    const t = setTimeout(() => {
      buildRef
        .current()
        .then(q => alive && setState({quote: q, error: null, loading: false}))
        .catch(e => alive && setState({quote: null, error: e, loading: false}));
    }, delay);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key, delay]);

  return state;
}
