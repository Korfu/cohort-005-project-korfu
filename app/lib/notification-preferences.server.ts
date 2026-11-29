import { Knock, NotFoundError } from "@knocklabs/node";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { coupons, purchases, users } from "~/db/schema";
import {
  DEFAULT_CATEGORY_PREFERENCES,
  isLockedCategory,
  LOCKED_CATEGORY_EXPLANATION,
  visibleCategories,
} from "~/lib/notification-preferences";
import { knockUserId, NotificationCategory } from "~/lib/notifications";

// ─── Reading and writing Notification preferences ───
// Knock stores them (ADR 0013). The settings page reads and writes them on the
// server through a PreferenceStore, so the browser never writes preferences.
// Without KNOCK_API_KEY (local runs without keys, tests) an in-memory store
// stands in, the way the recording notifier does for sending.

type Db = BetterSQLite3Database<typeof schema>;

/** A stored on/off value per category. A missing category uses the default. */
export type CategoryPreferences = Partial<Record<NotificationCategory, boolean>>;

export interface PreferenceStore {
  read(userId: number): Promise<CategoryPreferences>;
  /** Merges the given categories into the stored preferences. */
  write(userId: number, changes: CategoryPreferences): Promise<void>;
}

/** Knock's preference set every Cadence user has. */
const PREFERENCE_SET_ID = "default";
/** Each category's switch maps to this Knock channel type. */
const IN_APP_FEED = "in_app_feed";
/** Knock merges the written categories into the stored set. */
const MERGE_STRATEGY = "merge";

type KnockPreferenceSet = Awaited<ReturnType<Knock["users"]["getPreferences"]>>;

const KNOWN_CATEGORIES: ReadonlySet<string> = new Set(
  Object.values(NotificationCategory)
);

function isNotificationCategory(key: string): key is NotificationCategory {
  return KNOWN_CATEGORIES.has(key);
}

/**
 * Reads the in-app feed switch of each Cadence category from a Knock
 * preference set. A category value is either a boolean or per-channel-type
 * settings; a conditional or missing in-app feed setting counts as on.
 */
export function categoryPreferencesFromKnock(
  preferenceSet: KnockPreferenceSet
): CategoryPreferences {
  const preferences: CategoryPreferences = {};
  for (const [key, value] of Object.entries(preferenceSet.categories ?? {})) {
    if (!isNotificationCategory(key)) continue;
    if (typeof value === "boolean") {
      preferences[key] = value;
      continue;
    }
    const inAppFeed = value.channel_types?.[IN_APP_FEED];
    preferences[key] = typeof inAppFeed === "boolean" ? inAppFeed : true;
  }
  return preferences;
}

export function knockPreferenceStore(knock: Knock): PreferenceStore {
  return {
    async read(userId) {
      try {
        const preferenceSet = await knock.users.getPreferences(
          knockUserId(userId),
          PREFERENCE_SET_ID
        );
        return categoryPreferencesFromKnock(preferenceSet);
      } catch (error) {
        // Knock hasn't met this user yet: everything is at its default.
        if (error instanceof NotFoundError) return {};
        throw error;
      }
    },
    async write(userId, changes) {
      const categories = Object.fromEntries(
        Object.entries(changes).map(([category, enabled]) => [
          category,
          { channel_types: { [IN_APP_FEED]: enabled } },
        ])
      );
      await knock.users.setPreferences(knockUserId(userId), PREFERENCE_SET_ID, {
        __persistence_strategy__: MERGE_STRATEGY,
        categories,
      });
    },
  };
}

export function memoryPreferenceStore(): PreferenceStore {
  const stored = new Map<number, CategoryPreferences>();
  return {
    async read(userId) {
      return { ...stored.get(userId) };
    },
    async write(userId, changes) {
      stored.set(userId, { ...stored.get(userId), ...changes });
    },
  };
}

let localStore: PreferenceStore | undefined;

export function defaultPreferenceStore(): PreferenceStore {
  const apiKey = process.env.KNOCK_API_KEY;
  if (apiKey) return knockPreferenceStore(new Knock({ apiKey }));
  localStore ??= memoryPreferenceStore();
  return localStore;
}

/** A Team Licence is a Purchase with Seats; owning one means buying it. */
export function ownsTeamLicence(db: Db, userId: number): boolean {
  const seat = db
    .select({ id: coupons.id })
    .from(coupons)
    .innerJoin(purchases, eq(coupons.purchaseId, purchases.id))
    .where(eq(purchases.userId, userId))
    .limit(1)
    .get();
  return seat !== undefined;
}

function categoriesFor(db: Db, userId: number): NotificationCategory[] {
  const user = db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user) return [];
  return visibleCategories(user.role, ownsTeamLicence(db, userId));
}

export type NotificationSwitch = {
  category: NotificationCategory;
  enabled: boolean;
  locked: boolean;
};

export type NotificationPreferencesView =
  | { status: "ok"; switches: NotificationSwitch[] }
  | { status: "unavailable" };

/**
 * The Notifications card for a person: one switch per category that can reach
 * them. Locked categories always show on. If Knock can't be reached the card
 * reports it, and the rest of the settings page still renders.
 */
export async function loadNotificationPreferences(
  db: Db,
  store: PreferenceStore,
  userId: number
): Promise<NotificationPreferencesView> {
  const categories = categoriesFor(db, userId);

  let stored: CategoryPreferences;
  try {
    stored = await store.read(userId);
  } catch (error) {
    console.error("Notification preferences unavailable", { userId, error });
    return { status: "unavailable" };
  }

  return {
    status: "ok",
    switches: categories.map((category) => {
      const locked = isLockedCategory(category);
      return {
        category,
        locked,
        enabled:
          locked || (stored[category] ?? DEFAULT_CATEGORY_PREFERENCES[category]),
      };
    }),
  };
}

export type SaveResult =
  | { ok: true }
  | { ok: false; status: 403 | 503; error: string };

/**
 * Saves the person's switches. Only categories that can reach them and aren't
 * locked can be written; anything else refuses the whole request.
 */
export async function saveNotificationPreferences(
  db: Db,
  store: PreferenceStore,
  userId: number,
  choices: CategoryPreferences
): Promise<SaveResult> {
  const visible = new Set(categoriesFor(db, userId));
  const submitted = Object.keys(choices).filter(isNotificationCategory);

  if (submitted.some(isLockedCategory)) {
    return { ok: false, status: 403, error: LOCKED_CATEGORY_EXPLANATION };
  }
  if (submitted.some((category) => !visible.has(category))) {
    return {
      ok: false,
      status: 403,
      error: "That kind of Notification can't reach you.",
    };
  }

  try {
    await store.write(userId, choices);
  } catch (error) {
    console.error("Saving notification preferences failed", { userId, error });
    return {
      ok: false,
      status: 503,
      error: "Couldn't save your Notification settings. Try again later.",
    };
  }
  return { ok: true };
}
