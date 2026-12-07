import {useRef,useState} from 'react';

export function usePost(runAction, path) {
  const inflight = useRef(false), request = useRef(null);
  const [busy,setBusy] = useState(false);
  async function post(body) {
    if (inflight.current) return null;
    const content = JSON.stringify(body);
    if (request.current?.content !== content) request.current = {content, id:crypto.randomUUID()};
    inflight.current = true;
    setBusy(true);
    try {
      const result = await runAction(path,{...body, requestId:request.current.id});
      if (result) request.current = null;
      return result;
    } finally { inflight.current = false; setBusy(false); }
  }
  return {busy,post};
}
