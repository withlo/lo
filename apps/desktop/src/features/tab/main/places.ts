// Where the reader is in each open pull request's tab, and was in each closed one that can be opened
// again, which `tab_places` keeps so a tab comes back there, after Lo restarts too: a row for each
// part of a view's place, by the tab and the layer the view is of. What a part holds is the
// feature's that keeps it, which reads it back through its own schema. Nothing here calls Electron.

import type { Database } from '../../../main/database.ts';
import {
  PLACE_LIMIT,
  placePart,
  pullNumber,
  viewId,
  type PlacePart,
  type ViewPlace,
} from '../contract.ts';

export interface TabPlaces {
  /** What's kept of each of `views`, those of the pull request's tabs `open`, by the view's id. */
  of(
    open: readonly { readonly id: string; readonly number: number }[],
    views: ReadonlySet<string>,
  ): Record<string, ViewPlace>;
  /** Part `part` of the place in tab `tab`'s view of `layer`, if it's kept. */
  get(tab: string, layer: number, part: PlacePart): string | undefined;
  /** Keeps `place` as part `part` of the place in tab `tab`'s view of `layer`, or forgets it. */
  keep(tab: string, layer: number, part: PlacePart, place: string | undefined): void;
  /**
   * Gives tab `to` the places kept in tab `from`, but for the layers it has places of its own in.
   * Throws, and changes nothing, where they can't be written.
   */
  move(from: string, to: string): void;
  /** Forgets the places in every tab but `tabs`, by their ids. */
  only(tabs: ReadonlySet<string>): void;
}

/** The places `tab_places` holds, read now, with each written back as it's kept. */
export function createTabPlaces(database: Database): TabPlaces {
  const kept = new Map<string, Map<number, ViewPlace>>();
  /** The tabs with a row in the table, whether or not this Lo reads it. */
  const stored = new Set<string>();
  const take = (tab: string, layer: number, part: PlacePart, place: string | undefined) => {
    const layers = kept.get(tab) ?? new Map<number, ViewPlace>();
    const { [part]: _was, ...rest }: ViewPlace = layers.get(layer) ?? {};
    const next: ViewPlace = rest;
    if (place !== undefined) next[part] = place;
    if (Object.keys(next).length > 0) layers.set(layer, next);
    else layers.delete(layer);
    if (layers.size > 0) kept.set(tab, layers);
    else kept.delete(tab);
  };
  for (const row of database.prepare('SELECT tab, layer, part, place FROM tab_places').all()) {
    const { tab, place } = row;
    if (typeof tab !== 'string') continue;
    stored.add(tab);
    const layer = pullNumber.safeParse(row.layer);
    // One a newer Lo keeps is left where it is.
    const part = placePart.safeParse(row.part);
    if (typeof place !== 'string' || place.length > PLACE_LIMIT) continue;
    if (layer.success && part.success) take(tab, layer.data, part.data, place);
  }

  return {
    of(open, views) {
      const places: Record<string, ViewPlace> = {};
      for (const tab of open) {
        for (const [layer, place] of kept.get(tab.id) ?? []) {
          const view = viewId(tab, layer);
          if (views.has(view)) places[view] = place;
        }
      }
      return places;
    },

    get: (tab, layer, part) => kept.get(tab)?.get(layer)?.[part],

    keep(tab, layer, part, place) {
      if (kept.get(tab)?.get(layer)?.[part] === place) return;
      if (place === undefined) {
        database
          .prepare('DELETE FROM tab_places WHERE tab = ? AND layer = ? AND part = ?')
          .run(tab, layer, part);
      } else {
        database
          .prepare(
            `INSERT INTO tab_places (tab, layer, part, place) VALUES (?, ?, ?, ?)
             ON CONFLICT (tab, layer, part) DO UPDATE SET place = excluded.place`,
          )
          .run(tab, layer, part, place);
        stored.add(tab);
      }
      take(tab, layer, part, place);
    },

    move(from, to) {
      const moving = [...(kept.get(from) ?? [])].filter(([layer]) => !kept.get(to)?.has(layer));
      if (moving.length === 0) return;
      database.transaction(() => {
        const move = database.prepare(
          'UPDATE OR IGNORE tab_places SET tab = ? WHERE tab = ? AND layer = ?',
        );
        for (const [layer] of moving) move.run(to, from, layer);
      });
      stored.add(to);
      kept.set(to, new Map([...(kept.get(to) ?? []), ...moving]));
      kept.delete(from);
    },

    only(tabs) {
      for (const tab of stored) {
        if (tabs.has(tab)) continue;
        database.prepare('DELETE FROM tab_places WHERE tab = ?').run(tab);
        stored.delete(tab);
        kept.delete(tab);
      }
    },
  };
}
