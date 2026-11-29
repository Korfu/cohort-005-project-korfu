import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  Bell,
  CheckCircle2,
  GraduationCap,
  MessageCircleQuestion,
  MessageSquareReply,
  Receipt,
  Ticket,
  XCircle,
} from "lucide-react";
import { cn } from "~/lib/utils";
import {
  FeedRowIcon,
  badgeText,
  type FeedRow,
} from "~/lib/notification-feed";
import {
  FeedStatus,
  useNotificationFeed,
  type KnockSessionProps,
} from "~/lib/use-notification-feed";

// ─── Notification Feed bell ───
// The bell in the sidebar header. The badge counts unseen Notifications;
// opening the popover marks them all seen, while unread rows keep their dot
// until clicked. No toasts, archive, filters or "See all" page (spec #30).

const ESCAPE_KEY = "Escape";

function RowIcon({ icon }: { icon: FeedRowIcon }) {
  const className = "mt-0.5 size-4 shrink-0";
  switch (icon) {
    case FeedRowIcon.RefundApproved:
      return <CheckCircle2 className={cn(className, "text-emerald-600")} />;
    case FeedRowIcon.RefundDeclined:
      return <XCircle className={cn(className, "text-rose-600")} />;
    case FeedRowIcon.OpenRefundRequest:
      return <Receipt className={cn(className, "text-amber-600")} />;
    case FeedRowIcon.SeatClaimed:
      return <Ticket className={cn(className, "text-sky-600")} />;
    case FeedRowIcon.NewEnrollment:
      return <GraduationCap className={cn(className, "text-violet-600")} />;
    case FeedRowIcon.DiscussionQuestion:
      return <MessageCircleQuestion className={cn(className, "text-blue-600")} />;
    case FeedRowIcon.DiscussionReply:
      return <MessageSquareReply className={cn(className, "text-blue-600")} />;
  }
}

function useDismiss(
  ref: React.RefObject<HTMLElement | null>,
  onDismiss: () => void,
  active: boolean
) {
  useEffect(() => {
    if (!active) return;
    const onPointerDown = (event: MouseEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) {
        onDismiss();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === ESCAPE_KEY) onDismiss();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [ref, onDismiss, active]);
}

function Row({ row, onOpen }: { row: FeedRow; onOpen: (row: FeedRow) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(row)}
        className={cn(
          "flex w-full gap-3 px-4 py-3 text-left text-sm hover:bg-muted",
          row.unread && "bg-primary/5"
        )}
      >
        <RowIcon icon={row.icon} />
        <div className="min-w-0 flex-1">
          <div className={cn(!row.unread && "text-muted-foreground")}>
            <b className="font-semibold">{row.actor}</b> {row.action}{" "}
            <b className="font-semibold">{row.subject}</b>
          </div>
          {row.detail && (
            <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
              {row.detail}
            </div>
          )}
          <div className="mt-0.5 text-xs text-muted-foreground">{row.time}</div>
        </div>
        {row.unread && (
          <span
            aria-label="Unread"
            className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
          />
        )}
      </button>
    </li>
  );
}

function FeedMessage({ children }: { children: React.ReactNode }) {
  return (
    <li className="p-8 text-center text-sm text-muted-foreground">{children}</li>
  );
}

export function NotificationBell({
  session,
}: {
  session: KnockSessionProps | null;
}) {
  const feed = useNotificationFeed(session);
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setIsOpen(false), []);
  useDismiss(ref, close, isOpen);

  function toggle() {
    const opening = !isOpen;
    setIsOpen(opening);
    // Opening clears the badge; unread rows keep their highlight.
    if (opening && feed.unseenCount > 0) feed.markAllSeen();
  }

  function open(row: FeedRow) {
    setIsOpen(false);
    if (row.unread) feed.markRead(row.id);
    navigate(row.url);
  }

  return (
    <div ref={ref} className="relative ml-auto">
      <button
        type="button"
        onClick={toggle}
        aria-label="Notifications"
        aria-expanded={isOpen}
        title="Notifications"
        className="relative rounded-md p-1.5 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <Bell className="size-5" />
        {feed.unseenCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
            {badgeText(feed.unseenCount)}
          </span>
        )}
      </button>
      {isOpen && (
        <div className="absolute left-full top-0 z-50 ml-3 w-96 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="font-semibold">Notifications</span>
            <button
              type="button"
              onClick={feed.markAllRead}
              disabled={feed.unreadCount === 0}
              className="text-xs text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
            >
              Mark all as read
            </button>
          </div>
          <ul className="max-h-[28rem] divide-y overflow-y-auto">
            {feed.status === FeedStatus.Unavailable ? (
              <FeedMessage>Notifications aren't available right now.</FeedMessage>
            ) : feed.status === FeedStatus.Loading ? (
              <FeedMessage>Loading…</FeedMessage>
            ) : feed.rows.length === 0 ? (
              <FeedMessage>You're all caught up.</FeedMessage>
            ) : (
              feed.rows.map((row) => <Row key={row.id} row={row} onOpen={open} />)
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
