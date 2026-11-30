import { useRef, useEffect } from "react";
import { useFetcher } from "react-router";
import { toast } from "sonner";
import { z } from "zod";
import type { Route } from "./+types/settings";
import { getCurrentUserId } from "~/lib/session";
import { parseFormData } from "~/lib/validation";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { UserRole, RefundStatus, users } from "~/db/schema";
import { AlertTriangle } from "lucide-react";
import { data, isRouteErrorResponse, Link } from "react-router";
import { db } from "~/db";
import { eq } from "drizzle-orm";
import { formatPrice } from "~/lib/utils";
import { listRefundRequestsForBuyer } from "~/lib/refunds.server";
import { NotificationCategory } from "~/lib/notifications";
import {
  CATEGORY_COPY,
  LOCKED_CATEGORY_EXPLANATION,
  PreferencesViewStatus,
} from "~/lib/notification-preferences";
import { HttpStatus } from "~/lib/http";
import {
  defaultPreferenceStore,
  loadNotificationPreferences,
  NotificationPreferencesUnavailableError,
  saveNotificationPreferences,
  type CategoryPreferences,
  type NotificationPreferencesView,
} from "~/lib/notification-preferences.server";

enum SettingsIntent {
  UpdateProfile = "update-profile",
  UpdateNotifications = "update-notifications",
}

/** Each switch posts `off` from a hidden input, overridden by `on` when checked. */
enum SwitchValue {
  On = "on",
  Off = "off",
}

const switchField = z.nativeEnum(SwitchValue).optional();

/** One optional switch field per Notification category. */
const switchFields = Object.fromEntries(
  Object.values(NotificationCategory).map((category) => [category, switchField])
) as Record<NotificationCategory, typeof switchField>;

/** What a failed Notifications save returns for its card to show. */
type NotificationsActionError = { errors: { notifications: string } };

const settingsSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal(SettingsIntent.UpdateProfile),
    name: z.string().trim().min(1, "Name cannot be empty."),
    bio: z.string().trim().optional(),
  }),
  z.object({
    intent: z.literal(SettingsIntent.UpdateNotifications),
    ...switchFields,
  }),
]);

export function meta() {
  return [
    { title: "Settings — Cadence" },
    { name: "description", content: "Edit your profile details" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to edit your details.", {
      status: HttpStatus.Unauthorized,
    });
  }

  const currentUser = db
    .select()
    .from(users)
    .where(eq(users.id, currentUserId))
    .get();

  if (!currentUser) {
    throw data("User not found.", { status: HttpStatus.NotFound });
  }

  const refundRequests = listRefundRequestsForBuyer(db, currentUserId);
  const notificationPreferences = await loadNotificationPreferences(
    db,
    defaultPreferenceStore(),
    currentUserId
  );

  return {
    user: {
      id: currentUser.id,
      name: currentUser.name,
      email: currentUser.email,
      bio: currentUser.bio,
      role: currentUser.role,
    },
    refundRequests,
    notificationPreferences,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data("You must be logged in.", { status: HttpStatus.Unauthorized });
  }

  const currentUser = db
    .select()
    .from(users)
    .where(eq(users.id, currentUserId))
    .get();
  if (!currentUser) {
    throw data("User not found.", { status: HttpStatus.NotFound });
  }

  const formData = await request.formData();
  const parsed = parseFormData(formData, settingsSchema);

  if (!parsed.success) {
    return data({ errors: parsed.errors }, { status: HttpStatus.BadRequest });
  }

  if (parsed.data.intent === SettingsIntent.UpdateNotifications) {
    const switches = parsed.data;
    const choices: CategoryPreferences = {};
    for (const category of Object.values(NotificationCategory)) {
      const value = switches[category];
      if (value !== undefined) choices[category] = value === SwitchValue.On;
    }

    try {
      await saveNotificationPreferences(
        db,
        defaultPreferenceStore(),
        currentUser.id,
        choices
      );
    } catch (error) {
      // Refusals are thrown responses and fail the request. Knock being down
      // is not the person's fault: the card reports it, the page stays usable.
      if (!(error instanceof NotificationPreferencesUnavailableError)) throw error;
      return data<NotificationsActionError>(
        { errors: { notifications: error.message } },
        { status: HttpStatus.ServiceUnavailable }
      );
    }
    return { success: true };
  }

  const { name, bio } = parsed.data;

  db
    .update(users)
    .set({ name, email: currentUser.email, bio: bio || null })
    .where(eq(users.id, currentUser.id))
    .returning()
    .get();
  return { success: true };
}

export default function Settings({ loaderData }: Route.ComponentProps) {
  const { user, refundRequests, notificationPreferences } = loaderData;
  const openCount = refundRequests.filter(
    (refundRequest) => refundRequest.status === RefundStatus.Open
  ).length;
  const fetcher = useFetcher();
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.success) {
      toast.success("Profile updated successfully.");
    }
    if (fetcher.state === "idle" && fetcher.data?.errors) {
      const firstError = Object.values(fetcher.data.errors)[0] as string | undefined;
      if (firstError) toast.error(firstError);
    }
  }, [fetcher.state, fetcher.data]);

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      {/* Breadcrumb */}
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Settings</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Settings</h1>
        <p className="mt-1 text-muted-foreground">
          Update your profile details
        </p>
      </div>

      <Card className="max-w-md">
        <CardHeader>
          <h2 className="text-lg font-semibold">Profile</h2>
        </CardHeader>
        <CardContent>
          <fetcher.Form method="post" className="space-y-4">
            <input
              type="hidden"
              name="intent"
              value={SettingsIntent.UpdateProfile}
            />
            <div className="space-y-2">
              <Label htmlFor="name">Name</Label>
              <Input
                ref={nameInputRef}
                id="name"
                name="name"
                type="text"
                defaultValue={user.name}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={user.email}
                disabled
                className="text-muted-foreground"
              />
              <p className="text-xs text-muted-foreground">
                Email cannot be changed.
              </p>
            </div>
            {user.role === UserRole.Instructor && (
              <div className="space-y-2">
                <Label htmlFor="bio">Bio</Label>
                <Textarea
                  id="bio"
                  name="bio"
                  rows={4}
                  defaultValue={user.bio ?? ""}
                  placeholder="Tell students about yourself..."
                />
                <p className="text-xs text-muted-foreground">
                  Your bio is shown on your course pages.
                </p>
              </div>
            )}
            <Button
              type="submit"
              disabled={fetcher.state !== "idle"}
            >
              {fetcher.state !== "idle" ? "Saving..." : "Save Changes"}
            </Button>
          </fetcher.Form>
        </CardContent>
      </Card>

      <NotificationsCard preferences={notificationPreferences} />

      {refundRequests.length > 0 && (
        <Card className="mt-8 max-w-md">
          <CardHeader>
            <h2 className="text-lg font-semibold">Refund Requests</h2>
            {openCount > 0 && (
              <p className="text-sm text-muted-foreground">
                {openCount === 1
                  ? "One refund request is waiting on us."
                  : `${openCount} refund requests are waiting on us.`}
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {refundRequests.map((refundRequest) => (
              <div key={refundRequest.id} className="rounded-md border p-3">
                <div className="flex items-start justify-between gap-3">
                  <Link
                    to={`/courses/${refundRequest.courseSlug}`}
                    className="font-medium hover:underline"
                  >
                    {refundRequest.courseTitle}
                  </Link>
                  <RefundStatusBadge status={refundRequest.status} />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {formatPrice(refundRequest.amountPaid)} · raised{" "}
                  {new Date(refundRequest.requestedAt).toLocaleDateString()}
                  {refundRequest.resolvedAt && (
                    <>
                      {" "}
                      · decided{" "}
                      {new Date(refundRequest.resolvedAt).toLocaleDateString()}
                    </>
                  )}
                </p>
                <p className="mt-2 text-sm">{refundRequest.reason}</p>
                {refundRequest.decisionNote && (
                  <p className="mt-2 rounded-md bg-muted p-2 text-sm">
                    <span className="font-medium">Our note: </span>
                    {refundRequest.decisionNote}
                  </p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function NotificationsCard({
  preferences,
}: {
  preferences: NotificationPreferencesView;
}) {
  const fetcher = useFetcher<typeof action>();

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if ("success" in fetcher.data) {
      toast.success("Notification settings saved.");
    }
    if ("errors" in fetcher.data) {
      const firstError = Object.values(fetcher.data.errors)[0];
      if (firstError) toast.error(firstError);
    }
  }, [fetcher.state, fetcher.data]);

  return (
    <Card className="mt-8 max-w-md">
      <CardHeader>
        <h2 className="text-lg font-semibold">Notifications</h2>
        <p className="text-sm text-muted-foreground">
          Choose what shows up in your Notification Feed.
        </p>
      </CardHeader>
      <CardContent>
        {preferences.status === PreferencesViewStatus.Unavailable ? (
          <p role="alert" className="text-sm text-destructive">
            We couldn't load your Notification settings. Try again later.
          </p>
        ) : (
          <fetcher.Form method="post" className="space-y-4">
            <input
              type="hidden"
              name="intent"
              value={SettingsIntent.UpdateNotifications}
            />
            {preferences.switches.map(({ category, enabled, locked }) => {
              const copy = CATEGORY_COPY[category];
              const id = `notification-${category}`;
              return (
                <div key={category} className="flex items-start gap-3">
                  {!locked && (
                    <input type="hidden" name={category} value={SwitchValue.Off} />
                  )}
                  <input
                    id={id}
                    type="checkbox"
                    role="switch"
                    className="mt-1 size-4 accent-primary"
                    name={locked ? undefined : category}
                    value={SwitchValue.On}
                    defaultChecked={enabled}
                    disabled={locked}
                  />
                  <div className="space-y-0.5">
                    <Label htmlFor={id}>{copy.label}</Label>
                    <p className="text-xs text-muted-foreground">
                      {locked ? LOCKED_CATEGORY_EXPLANATION : copy.description}
                    </p>
                  </div>
                </div>
              );
            })}
            <Button type="submit" disabled={fetcher.state !== "idle"}>
              {fetcher.state !== "idle" ? "Saving..." : "Save Notifications"}
            </Button>
          </fetcher.Form>
        )}
      </CardContent>
    </Card>
  );
}

const REFUND_STATUS_BADGES: Record<
  RefundStatus,
  { label: string; className: string }
> = {
  [RefundStatus.Open]: {
    label: "Open",
    className:
      "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  },
  [RefundStatus.Approved]: {
    label: "Approved",
    className:
      "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
  },
  [RefundStatus.Declined]: {
    label: "Declined",
    className: "bg-muted text-muted-foreground",
  },
};

function RefundStatusBadge({ status }: { status: RefundStatus }) {
  const badge = REFUND_STATUS_BADGES[status];
  return (
    <span
      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
    >
      {badge.label}
    </span>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    if (error.status === HttpStatus.Unauthorized) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === HttpStatus.NotFound) {
      title = "User not found";
      message =
        typeof error.data === "string" ? error.data : "User not found.";
    } else {
      title = `Error ${error.status}`;
      message =
        typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
