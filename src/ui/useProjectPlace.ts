import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../model/project';
import { CURRENT_PROJECT_KEY, projectJson } from '../model/projectLibrary';

function lastOpen(): string | undefined {
  try { return localStorage.getItem(CURRENT_PROJECT_KEY) ?? undefined; } catch { return undefined; }
}

/**
 * Which saved project the one on screen is, so that Save goes there. Opening, starting or copying a project begins a
 * new place. Undo can lead back into the project before: then its place comes back with it.
 */
export function useProjectPlace(project: Project) {
  const [place, setPlace] = useState(0);
  /** The saved project of each place; none until it is saved. */
  const [ids, setIds] = useState<Readonly<Record<number, string | undefined>>>(() => ({ 0: lastOpen() }));
  /** What each saved project holds. */
  const [stored, setStored] = useState<Readonly<Record<string, string | undefined>>>({});
  const newest = useRef(0);
  const places = useRef(new WeakMap<Project, number>());
  useEffect(() => { places.current.set(project, place); }, [project, place]);

  const id = ids[place];
  useEffect(() => {
    try { if (id) localStorage.setItem(CURRENT_PROJECT_KEY, id); else localStorage.removeItem(CURRENT_PROJECT_KEY); } catch { /* storage unavailable */ }
  }, [id]);
  const json = id === undefined ? undefined : stored[id];
  const dirty = useMemo(() => json === undefined || json !== projectJson(project), [project, json]);

  return {
    /** The saved project on screen, if it has been saved. */
    id,
    /** Something on screen is not in the saved project. */
    dirty,
    /** Another project comes on screen: a saved one, or one without a place in the library yet. */
    begin(savedId?: string) {
      const next = ++newest.current;
      setPlace(next);
      setIds((all) => ({ ...all, [next]: savedId }));
    },
    /** The project on screen is saved as `savedId`. */
    saved(savedId: string) { setIds((all) => ({ ...all, [place]: savedId })); },
    /** What the library holds for a saved project. */
    holds(savedId: string, projectText: string | undefined) { setStored((all) => ({ ...all, [savedId]: projectText })); },
    /** A saved project was deleted: what is on screen, or comes back with Undo, has to be saved anew. */
    forget(savedId: string) {
      setIds((all) => Object.fromEntries(Object.entries(all).map(([key, value]) => [key, value === savedId ? undefined : value])));
    },
    /** Undo or redo brings `before` back. True when that is another project than the one on screen. */
    returnTo(before: Project): boolean {
      const its = places.current.get(before) ?? place;
      setPlace(its);
      return its !== place;
    },
  };
}
