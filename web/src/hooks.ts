import { useEffect, useState } from "react";
import { getJSON } from "./api";

export interface Loaded<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
}

/** Fetch path (null: nothing to fetch), again whenever it changes, and every refreshMs if
 * given. A new path drops the old answer, so a page never shows the previous stop's data
 * under the new stop's name. */
export function useApi<T>(path: string | null, refreshMs?: number): Loaded<T> {
  const [state, setState] = useState<Loaded<T> & { path: string | null }>({
    data: null,
    error: null,
    loading: path !== null,
    path,
  });

  useEffect(() => {
    if (path === null) {
      setState({ data: null, error: null, loading: false, path });
      return;
    }
    const ctl = new AbortController();
    let timer: number | undefined;
    const load = () => {
      getJSON<T>(path, ctl.signal)
        .then((data) => setState({ data, error: null, loading: false, path }))
        .catch((error: Error) => {
          if (ctl.signal.aborted) return;
          // A failed refresh keeps the last answer and shows the error beside it.
          setState((s) => ({ data: s.path === path ? s.data : null, error, loading: false, path }));
        })
        .finally(() => {
          if (refreshMs && !ctl.signal.aborted) timer = window.setTimeout(load, refreshMs);
        });
    };
    setState((s) => (s.path === path ? { ...s, loading: true } : { data: null, error: null, loading: true, path }));
    load();
    return () => {
      ctl.abort();
      window.clearTimeout(timer);
    };
  }, [path, refreshMs]);

  return state.path === path ? state : { data: null, error: null, loading: path !== null };
}

export type View =
  | { name: "home" }
  | { name: "about" }
  | { name: "route"; id: string }
  | { name: "stop"; id: string };

export function parse(hash: string): View {
  if (hash === "#/about") return { name: "about" };
  const m = /^#\/(route|stop)\/(.+)$/.exec(hash);
  if (!m) return { name: "home" };
  return { name: m[1] as "route" | "stop", id: decodeURIComponent(m[2]) };
}

export function href(view: View): string {
  if (view.name === "home") return "#/";
  if (view.name === "about") return "#/about";
  return `#/${view.name}/${encodeURIComponent(view.id)}`;
}

/** The view in the URL's hash (#/route/917, #/stop/2134), so a view can be shared and the
 * back button works. */
export function useView(): View {
  const [view, setView] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setView(parse(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return view;
}

export function go(view: View) {
  window.location.hash = href(view);
}

/** value, once it has stopped changing for ms (for the stop search box). */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}
