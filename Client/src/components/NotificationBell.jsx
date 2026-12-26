import { readStoredStringSet, writeStoredStringSet } from '../utils/browserStorage.js';
import useDeploymentFeature from '../hooks/useDeploymentFeature';
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiBell, FiCalendar, FiCheck, FiRotateCcw, FiAlertCircle } from "react-icons/fi";
import api from "../api/client";
import { getAutoImports } from "../api/statements";
import { useAccount } from "../context/useAccount";
import { currencyFormatter, maskName } from "../utils/format";
import { Drawer, EmptyState } from "@common/client";
import { ALL_ACCOUNTS } from "./AccountFilter";

const READ_KEY = "bills.readReminders";

const fmtDate = (d) =>
  new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

const fmtDateTime = (d) =>
  new Date(d).toLocaleString("en-IN",
    { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const dueLabel = (days) => {
  if (days < 0) return `Overdue by ${-days} day${days === -1 ? "" : "s"}`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days} days`;
};

// A reminder is identified per bill + due-cycle so a new month's bill is "unread" again.
const reminderKey = (b) => {
  const c = new Date(b.nextDueDate);
  return `${b.id}.${c.getFullYear()}-${c.getMonth() + 1}`;
};

// Failed imports use their attempt timestamp, which the retry endpoint refreshes,
// so a retry that fails again surfaces as unread rather than staying dismissed.
const notificationKey = (n) =>
  n.kind === "import"
    ? `import.${n.id}.${n.createdAt}`
    : n.kind === "anomaly"
    ? `anomaly.${n.id}`
    : reminderKey(n);

const loadReadSet = () => readStoredStringSet(READ_KEY);
const saveReadSet = set => writeStoredStringSet(READ_KEY, set);

/**
 * Header bell: opens a right-hand-side panel listing bills due soon and statement
 * imports that failed. Each notification can be marked read/unread (persisted in
 * localStorage); the badge counts only unread ones. The panel is docked (non-modal)
 * like the other RHS drawers — onDockChange reports the occupied width so the layout
 * can shift the page content beside it.
 */
export default function NotificationBell({ onDockChange, accounts = [] }) {
  const importHistoryEnabled = useDeploymentFeature('importHistory');
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState(420);
  const [readSet, setReadSet] = useState(loadReadSet);
  const navigate = useNavigate();
  const { setSelectedAccountId } = useAccount();

  useEffect(() => {
    onDockChange?.(open ? width : 0);
  }, [open, width, onDockChange]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Two kinds of notification, tagged by `kind`: due-date reminders (recurring
  // bills plus unpaid credit-card statements, ids prefixed "cc-") and statement
  // imports that failed. Failed imports need the user to act, so they lead.
  const load = useCallback(() =>
    Promise.all([
      api.get("/bills/upcoming").then((res) => res.data || []).catch(() => []),
      api.get("/cards/upcoming").then((res) => res.data || []).catch(() => []),
      importHistoryEnabled ? getAutoImports()
        .then((res) => (res.data || []).filter((h) => h.status === "Failed"))
        .catch(() => []) : [],
      api.get("/anomalies").then((res) => res.data || []).catch(() => []),
    ]).then(([bills, cards, fails, anoms]) => {
      const due = [...bills, ...cards]
        .map((b) => ({ ...b, kind: "bill" }))
        .sort((a, b) => a.daysUntilDue - b.daysUntilDue);
      const failed = fails
        .map((f) => ({ ...f, kind: "import" }))
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      const anomalies = (anoms || []).map((a) => ({ ...a, kind: "anomaly" }));
      setItems([...failed, ...anomalies, ...due]);
    }), [importHistoryEnabled]);

  useEffect(() => {
    load();
  }, [load]);

  const openPanel = () => {
    load(); // refresh on open
    setOpen(true);
  };

  const goToBills = () => {
    setOpen(false);
    navigate("/bills");
  };

  // Failed imports open the Transactions upload history (where "Try again" lives)
  // on their own account; card-bill reminders live on the Overview page's credit
  // card panel, not in Bills.
  const goToItem = (n) => {
    setOpen(false);
    if (n.kind === "import") {
      // Transactions shows one account at a time — switch to the failed file's
      // account first, or its history drawer would open on a different one.
      if (n.accountId != null) setSelectedAccountId(n.accountId);
      navigate("/transactions?uploads=1");
      return;
    }
    if (n.kind === "anomaly") {
      setSelectedAccountId(n.accountId ?? ALL_ACCOUNTS);
      const params = new URLSearchParams({ search: n.merchant || n.category || "" });
      navigate(`/transactions?${params}`, { state: { fromAnomaly: true } });
      return;
    }
    navigate(String(n.id).startsWith("cc-") ? "/" : "/bills");
  };

  const accountLabel = (accountId) => {
    const acc = accounts.find((a) => a.id === accountId);
    return acc ? (acc.accountHolderName || acc.bankName) : null;
  };

  const isRead = (n) => readSet.has(notificationKey(n));

  const setRead = (n, read) => {
    setReadSet((prev) => {
      const next = new Set(prev);
      if (read) next.add(notificationKey(n));
      else next.delete(notificationKey(n));
      saveReadSet(next);
      return next;
    });
  };

  const markAllRead = () => {
    setReadSet((prev) => {
      const next = new Set(prev);
      items.forEach((n) => next.add(notificationKey(n)));
      saveReadSet(next);
      return next;
    });
  };

  const unreadCount = items.filter((n) => !isRead(n)).length;

  return (
    <>
      <button
        onClick={openPanel}
        title="Reminders"
        className="btn icon"
        style={{
          position: "relative",
          borderRadius: "10px",
          width: "36px",
          padding: 0,
          color: "var(--text-muted)",
          flexShrink: 0,
        }}
      >
        <FiBell size={17} />
        {unreadCount > 0 && (
          <span
            style={{
              position: "absolute",
              top: "-4px",
              right: "-4px",
              background: "var(--danger)",
              color: "#fff",
              borderRadius: "999px",
              fontSize: "10px",
              fontWeight: 700,
              minWidth: "16px",
              height: "16px",
              padding: "0 4px",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              border: "2px solid var(--surface)",
            }}
          >
            {unreadCount}
          </span>
        )}
      </button>

      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Reminders"
        width={typeof window !== 'undefined' && window.innerWidth <= 640 ? '100vw' : Math.min(width, typeof window !== 'undefined' ? window.innerWidth : 420)}
        minWidth={typeof window !== 'undefined' && window.innerWidth <= 640 ? '100vw' : 320}
        onWidthChange={setWidth}
        modal={typeof window !== 'undefined' ? window.innerWidth <= 1024 : false}
      >
        {items.length === 0 ? (
          <EmptyState message="You're all caught up — no bills due soon and no import problems." />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <span style={{ fontSize: "12px", color: "var(--text-muted)", fontWeight: 600 }}>
                {unreadCount} unread · {items.length} total
              </span>
              {unreadCount > 0 && (
                <button
                  onClick={markAllRead}
                  style={{ background: "none", border: "none", color: "var(--primary)", fontWeight: 700, fontSize: "12px", cursor: "pointer" }}
                >
                  Mark all as read
                </button>
              )}
            </div>

            {items.map((n) => {
              const read = isRead(n);
              const isImport = n.kind === "import";
              const isAnomaly = n.kind === "anomaly";
              const accent = read
                ? "var(--border-color)"
                : isImport || (isAnomaly && n.severity === "critical")
                ? "var(--danger)"
                : isAnomaly
                ? "var(--warning)"
                : n.daysUntilDue <= 2
                ? "var(--danger)"
                : "var(--warning)";
              return (
                <div
                  key={notificationKey(n)}
                  style={{
                    display: "flex",
                    gap: "12px",
                    padding: "14px",
                    borderRadius: "12px",
                    border: "1px solid var(--border-color)",
                    borderLeft: `4px solid ${accent}`,
                    background: read ? "var(--surface-2)" : "var(--surface)",
                    boxShadow: read ? "none" : "var(--shadow-sm)",
                    opacity: read ? 0.72 : 1,
                    transition: "border-color 0.15s ease, opacity 0.15s ease",
                  }}
                >
                  {/* Unread dot */}
                  <span
                    style={{
                      width: "8px",
                      height: "8px",
                      borderRadius: "50%",
                      marginTop: "6px",
                      flexShrink: 0,
                      background: read ? "transparent" : "var(--primary)",
                    }}
                  />

                  {/* Clickable body */}
                  <button
                    onClick={() => goToItem(n)}
                    title={isImport ? "Open upload history to retry" : isAnomaly ? "Inspect transaction" : "View bill"}
                    style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer" }}
                  >
                    {isImport ? (
                      <>
                        <div style={{ fontWeight: read ? 500 : 700, fontSize: "14px", color: "var(--text-main)", wordBreak: "break-all" }}>
                          {n.fileName}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "5px", fontSize: "12px", marginTop: "4px", color: read ? "var(--text-muted)" : "var(--danger)", fontWeight: 600 }}>
                          <FiAlertCircle size={12} /> Import failed
                          {accountLabel(n.accountId) && <> · {maskName(accountLabel(n.accountId))}</>}
                        </div>
                        {n.error && (
                          <div style={{ fontSize: "12px", marginTop: "6px", color: "var(--text-muted)" }}>
                            {n.error}
                          </div>
                        )}
                        <div style={{ fontSize: "11px", marginTop: "6px", color: "var(--text-faint)" }}>
                          {fmtDateTime(n.createdAt)}
                        </div>
                      </>
                    ) : isAnomaly ? (
                      <>
                        <div style={{ fontWeight: read ? 500 : 700, fontSize: "14px", color: "var(--text-main)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {n.title}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "5px", fontSize: "12px", marginTop: "4px", color: n.severity === "critical" ? "var(--danger)" : "var(--warning)", fontWeight: 600 }}>
                          <FiAlertCircle size={12} /> {n.severity === "critical" ? "Critical Anomaly" : "Spend Alert"}
                        </div>
                        <div style={{ fontSize: "11px", marginTop: "4px", color: "var(--text-muted)" }}>
                          {n.description}
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ fontWeight: read ? 500 : 700, fontSize: "14px", color: "var(--text-main)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {maskName(n.name)}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "5px", fontSize: "12px", marginTop: "4px", color: n.daysUntilDue <= 2 && !read ? "var(--danger)" : "var(--warning)", fontWeight: 600 }}>
                          <FiCalendar size={12} /> {dueLabel(n.daysUntilDue)} · {fmtDate(n.nextDueDate)}
                        </div>
                      </>
                    )}
                  </button>

                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "8px" }}>
                    {!isImport && (
                      <div style={{ fontWeight: 800, fontSize: "15px", color: isAnomaly ? "var(--danger)" : "var(--text-main)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                        {currencyFormatter.format(isAnomaly ? n.amount : n.expectedAmount)}
                      </div>
                    )}
                    <button
                      onClick={() => setRead(n, !read)}
                      title={read ? "Mark as unread" : "Mark as read"}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "4px",
                        background: "none",
                        border: "1px solid var(--border-color)",
                        borderRadius: "6px",
                        padding: "3px 8px",
                        fontSize: "11px",
                        fontWeight: 600,
                        color: "var(--text-muted)",
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {read ? <><FiRotateCcw size={11} /> Unread</> : <><FiCheck size={11} /> Read</>}
                    </button>
                  </div>
                </div>
              );
            })}

            {items.some((n) => n.kind === "bill") && (
            <button
              onClick={goToBills}
              style={{
                marginTop: "4px",
                padding: "10px",
                background: "none",
                border: "none",
                color: "var(--primary)",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                textAlign: "center",
              }}
            >
              View all bills
            </button>
            )}
          </div>
        )}
      </Drawer>
    </>
  );
}
