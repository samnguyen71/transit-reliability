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

/** A trip to plan: stop_ids, the arrive-by time as the form's H:MM, and a service date
 * (none: today). Any of them can be missing while the form is filled in. */
export interface PlanQuery {
  from?: string;
  to?: string;
  by?: string;
  date?: string;
}
const PLAN_KEYS = ["from", "to", "by", "date"] as const;

export type View =
  | { name: "home" }
  | { name: "about" }
  | { name: "route"; id: string }
  | { name: "stop"; id: string }
  | ({ name: "plan" } & PlanQuery);

export function parse(hash: string): View {
  if (hash === "#/about") return { name: "about" };
  const plan = /^#\/plan(?:\?(.*))?$/.exec(hash);
  if (plan) {
    const params = new URLSearchParams(plan[1] ?? "");
    const view: { name: "plan" } & PlanQuery = { name: "plan" };
    for (const k of PLAN_KEYS) {
      const v = params.get(k);
      if (v) view[k] = v;
    }
    return view;
  }
  const m = /^#\/(route|stop)\/(.+)$/.exec(hash);
  if (!m) return { name: "home" };
  return { name: m[1] as "route" | "stop", id: decodeURIComponent(m[2]) };
}

export function href(view: View): string {
  if (view.name === "home") return "#/";
  if (view.name === "about") return "#/about";
  if (view.name === "plan") {
    const params = new URLSearchParams();
    for (const k of PLAN_KEYS) {
      const v = view[k];
      if (v) params.set(k, v);
    }
    // A colon needs no escaping in a fragment: by=9:00 reads better than by=9%3A00.
    const q = params.toString().replace(/%3A/gi, ":");
    return q ? `#/plan?${q}` : "#/plan";
  }
  return `#/${view.name}/${encodeURIComponent(view.id)}`;
}

/** The view in the URL's hash (#/route/917, #/stop/2134, #/plan?from=2576&to=698&by=9:00),
 * so a view can be shared and the back button works. */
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
